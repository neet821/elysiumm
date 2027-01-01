import hmac
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, Cookie, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func
from sqlalchemy.orm import Session

import live_stream_service
import models
import schemas
import security
from config import config as config
from database import get_db
from live_viewer_service import (
    LIVE_COOKIE_NAME as LIVE_COOKIE_NAME,
    MEDIA_URL as MEDIA_URL,
    _active_live_session as _active_live_session,
    _authorize_existing_viewer as _authorize_existing_viewer,
    _client_ip as _client_ip,
    _set_live_cookie as _set_live_cookie,
    _signed_live_cookie as _signed_live_cookie,
    _viewer_from_cookie as _viewer_from_cookie,
    optional_current_user as optional_current_user,
)
from routers.live_internal import (
    mediamtx_auth as mediamtx_auth,
    recording_complete as recording_complete,
    require_loopback as require_loopback,
    router as internal_router,
)
from routers import live_viewer_routes


router = APIRouter(tags=["live"])
MESSAGE_RATE_LIMIT_WINDOW_SECONDS = 5
MESSAGE_RATE_LIMIT_COUNT = 3


@router.get("/api/live/status", response_model=schemas.LiveStatusResponse)
def live_status(db: Session = Depends(get_db)):
    setting = live_stream_service.get_or_create_setting(db)
    session = _active_live_session(db)
    latest_completed = None
    if session is None:
        latest_completed = (
            db.query(models.LiveSession)
            .filter(models.LiveSession.status == "ended")
            .order_by(
                models.LiveSession.ended_at.desc(),
                models.LiveSession.id.desc(),
            )
            .first()
        )
    return {
        "status": (
            "live"
            if session is not None
            else "ended"
            if latest_completed is not None
            else "waiting"
        ),
        "title": setting.title,
        "description": setting.description,
        "announcement": setting.announcement,
        "next_broadcast": setting.next_broadcast,
        "cover_url": setting.cover_url,
        "access_mode": setting.access_mode,
        "stream_quality": setting.stream_quality,
        "target_bitrate_kbps": setting.target_bitrate_kbps,
        "latency_mode": setting.latency_mode,
        "started_at": (
            session.started_at
            if session is not None
            else latest_completed.started_at
            if latest_completed is not None
            else None
        ),
    }


def _message_payload(message: models.LiveMessage) -> dict:
    return {
        "id": message.id,
        "live_session_id": message.live_session_id,
        "viewer_session_id": message.viewer_session_id,
        "nickname": message.nickname,
        "content": message.content,
        "created_at": message.created_at,
    }


def _message_context(
    db: Session,
    user: models.User | None,
    cookie: str | None,
    now: datetime,
) -> tuple[int | None, str | None]:
    session = _active_live_session(db)
    if user is not None and user.role == "admin":
        return (session.id if session else None), None
    if session is not None:
        viewer = _viewer_from_cookie(db, cookie)
        _authorize_existing_viewer(db, viewer, now=now)
        return viewer.live_session_id, viewer.id

    decision = live_stream_service.authorize_viewer(
        db, user=user, invite_token=None, now=now,
    )
    if not decision.allowed:
        raise HTTPException(403, "没有直播间留言权限")
    return None, None


@router.get("/api/live/messages")
def list_live_messages(
    limit: int = Query(80, ge=1, le=200),
    blue_live_session: str | None = Cookie(default=None),
    user: models.User | None = Depends(optional_current_user),
    db: Session = Depends(get_db),
):
    session_id, _ = _message_context(db, user, blue_live_session, datetime.utcnow())
    rows = (
        db.query(models.LiveMessage)
        .filter(models.LiveMessage.live_session_id == session_id)
        .order_by(models.LiveMessage.id.desc())
        .limit(limit)
        .all()
    )
    return [_message_payload(row) for row in reversed(rows)]


def _guest_nickname(cookie: str | None, response: Response) -> str:
    if cookie:
        try:
            payload = security.decode_token_payload(cookie)
            number = payload.get("sub")
            if (payload.get("type") == "live_guest" and isinstance(number, str)
                    and len(number) == 8 and number.isascii() and number.isdigit()):
                return f"访客{number}"
        except HTTPException:
            pass

    number = str(10_000_000 + secrets.randbelow(90_000_000))
    lifetime = timedelta(days=365)
    response.set_cookie(
        "blue_live_guest",
        security.create_token({"sub": number}, lifetime, token_type="live_guest"),
        max_age=int(lifetime.total_seconds()),
        httponly=True,
        secure=config.LIVE_COOKIE_SECURE,
        samesite="lax",
        path="/api/live/messages",
    )
    return f"访客{number}"


@router.post("/api/live/messages", status_code=status.HTTP_201_CREATED)
def create_live_message(
    payload: schemas.LiveMessageCreateRequest,
    request: Request,
    response: Response,
    blue_live_guest: str | None = Cookie(default=None),
    blue_live_session: str | None = Cookie(default=None),
    user: models.User | None = Depends(optional_current_user),
    db: Session = Depends(get_db),
):
    now = datetime.utcnow()
    session_id, viewer_id = _message_context(db, user, blue_live_session, now)
    author_key = None
    if viewer_id is not None:
        author_filter = models.LiveMessage.viewer_session_id == viewer_id
    else:
        if user is not None:
            author_key = f"user:{user.id}"
        else:
            digest = hmac.digest(
                config.SECRET_KEY.encode(), _client_ip(request).encode(), "sha256",
            ).hex()
            author_key = f"guest:{digest}"
        author_filter = models.LiveMessage.author_key == author_key
    recent_count = (
        db.query(func.count(models.LiveMessage.id))
        .filter(
            author_filter,
            models.LiveMessage.created_at
            >= now - timedelta(seconds=MESSAGE_RATE_LIMIT_WINDOW_SECONDS),
        )
        .scalar()
        or 0
    )
    if recent_count >= MESSAGE_RATE_LIMIT_COUNT:
        raise HTTPException(429, "发送过快，请稍后再试")
    message = models.LiveMessage(
        live_session_id=session_id,
        viewer_session_id=viewer_id,
        author_key=author_key,
        nickname=user.username[:40] if user is not None else _guest_nickname(blue_live_guest, response),
        content=payload.content,
        created_at=now,
    )
    db.add(message)
    db.commit()
    db.refresh(message)
    return _message_payload(message)


create_live_viewer_session = live_viewer_routes.create_live_viewer_session
live_viewer_heartbeat = live_viewer_routes.live_viewer_heartbeat
end_live_viewer_session = live_viewer_routes.end_live_viewer_session
authorize_live_media = live_viewer_routes.authorize_live_media

router.include_router(live_viewer_routes.router)
router.include_router(internal_router)
