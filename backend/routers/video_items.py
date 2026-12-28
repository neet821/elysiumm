from pathlib import Path
import uuid
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

import kazumi_source
import video_catalog
import room_core
import video_runtime as runtime
import video_service
from video_service_common import _project_legacy_video_fields, _touch_room
from database import get_db
from dependencies import get_current_user
from external_media import ExternalMediaError, ExternalVideoProbe, probe_external_video

router = APIRouter()
inspect_external_video = probe_external_video


@router.get("/rooms/{room_id}/sources/kazumi/search")
async def search_kazumi(
    room_id: int,
    q: str = Query(min_length=1, max_length=100, pattern=r"\S"),
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    runtime._video_room(db, room_id, current_user, controller=True)
    try:
        return await video_catalog.search(q.strip())
    except kazumi_source.KazumiSourceError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.get("/rooms/{room_id}/sources/kazumi/episodes")
async def get_kazumi_episodes(
    room_id: int,
    source_id: str = Query(pattern=r"^(?:(?:modu|sina):)?[0-9]{1,16}$"),
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    runtime._video_room(db, room_id, current_user, controller=True)
    try:
        return await video_catalog.episodes(source_id)
    except kazumi_source.KazumiSourceError as exc:
        raise HTTPException(502, str(exc)) from exc


@router.get("/rooms/{room_id}/items/{item_id}/sources")
async def get_video_sources(
    room_id: int, item_id: int, current_user=Depends(get_current_user), db: Session = Depends(get_db)
):
    room = runtime._video_room(db, room_id, current_user)
    item = video_service.get_video_item(db, room.id, item_id)
    if not item or item.source_type != "external":
        raise HTTPException(404, "视频不存在")
    return await video_catalog.alternatives(item.title, item.source_url)


@router.put("/rooms/{room_id}/items/{item_id}/sources")
async def set_video_source(
    room_id: int, item_id: int, payload: runtime.RoomSourceChoice,
    current_user=Depends(get_current_user), db: Session = Depends(get_db),
):
    room, item = runtime._controller_item(db, room_id, item_id, current_user)
    if room.host_user_id != current_user.id:
        raise HTTPException(403, "只有房主能指定房间片源")
    original = item.source_url
    if item.source_type != "external" or not kazumi_source.direct_playback_url(original):
        raise HTTPException(400, "当前视频不支持选择片源")
    selected = None
    if payload.source_url is not None:
        # Do not accept an arbitrary URL, label or provider from the client.
        options = await video_catalog.alternatives(item.title, original)
        selected = next((opt for opt in options if opt["url"] == payload.source_url), None)
        if not selected:
            raise HTTPException(400, "未找到这条线路，请刷新后重试")

    # Recheck the host, current item and version after the catalog round trip.
    db.refresh(room, with_for_update=True)
    if room.host_user_id != current_user.id or room.is_deleted:
        raise HTTPException(403, "房主已变更，请刷新房间")
    session = db.get(runtime.models.VideoSession, room_id, populate_existing=True, with_for_update=True)
    if not session or session.current_item_id != item_id or room.playback_version != payload.expected_version:
        raise HTTPException(409, "房间已更新，请重新选择片源")
    db.refresh(item, with_for_update=True)
    if item.source_url != original or item.availability != "available":
        raise HTTPException(409, "当前视频已变更，请刷新房间")
    item.locked_source_name = selected["name"] if selected else None
    if selected and selected["url"] != original:
        item.source_url = selected["url"]
        item.title = item.title.rpartition(" · ")[0] + " · " + selected["label"]
        item.content_type = ("application/vnd.apple.mpegurl"
                             if urlsplit(item.source_url).path.lower().endswith(".m3u8") else "video/mp4")
        item.file_size = item.width = item.height = None
        if payload.restart:
            item.duration_seconds = None
            session.selected_subtitle_id = None
            room.current_time = 0
            room.is_playing = False
            room.playback_started_at_server_ms = 0
        _project_legacy_video_fields(room, item)
    room.playback_version += 1
    _touch_room(room)
    db.commit()
    snapshot = video_service.current_video_snapshot(db, room)
    await runtime.broadcast_video_state(db, room, snapshot=snapshot)
    return runtime._snapshot_result(db, room, current_user, snapshot)


def _remove_paths(paths):
    for kind, path, owned in paths:
        if owned:
            runtime._unlink_managed(
                path,
                runtime.VIDEO_UPLOAD_ROOT
                if kind == "video"
                else runtime.VIDEO_SUBTITLE_ROOT,
            )


def _add_item(db, room, append_to_queue, **values):
    if not append_to_queue:
        return video_service.replace_current_video_item(
            db, room, expected_version=int(room.playback_version or 0), **values
        )
    # Serialize position allocation and first selection. A queue-only update
    # must not clear buffering/local readiness or reset the playback clock.
    session = video_service.ensure_video_session(db, room)
    db.refresh(room, with_for_update=True)
    db.refresh(session, with_for_update=True)
    item = video_service.create_playlist_item(db, room, commit=False, **values)
    if session.current_item_id is not None:
        _touch_room(room)
        db.commit()
        return item, None, []
    if room.playback_version:
        snapshot = video_service.select_item(
            db, room, item, expected_version=room.playback_version, autoplay=False
        )
    else:
        snapshot = video_service.initialize_current_item_if_empty(db, room)
    return item, snapshot, []


@router.post("/rooms/{room_id}/items/url", status_code=201)
async def add_external_video(
    room_id: int,
    payload: runtime.ExternalVideoCreate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room = runtime._video_room(db, room_id, current_user, controller=True)
    try:
        if payload.catalog_id and ":" in payload.catalog_id:
            # Only an exact entry returned by a fixed catalog can use browser-only delivery.
            try:
                roads = await video_catalog.episodes(payload.catalog_id)
            except kazumi_source.KazumiSourceError as exc:
                raise HTTPException(502, str(exc)) from exc
            if not any(ep["url"] == payload.source_url for road in roads for ep in road["episodes"]):
                raise HTTPException(400, "所选线路已失效，请重新选集")
            probe = ExternalVideoProbe(payload.source_url, "application/vnd.apple.mpegurl", "hls")
        else:
            probe = await inspect_external_video(payload.source_url)
        item, snapshot, paths = _add_item(
            db, room, payload.append_to_queue,
            from_search=bool(payload.catalog_id),
            created_by=current_user.id,
            source_type="external",
            title=payload.title,
            source_url=probe.resolved_url,
            content_type="application/vnd.apple.mpegurl" if probe.playback_kind == "hls" else probe.content_type,
            file_size=probe.file_size,
        )
    except (ExternalMediaError, ValueError) as exc:
        runtime._raise_domain_error(exc)
    _remove_paths(paths)
    await runtime.broadcast_video_state(db, room, snapshot=snapshot)
    session = runtime._member_session_payload(db, room, current_user)
    return {"item": runtime._item_from_payload(session, item.id), "session": session}


@router.post("/rooms/{room_id}/items/upload", status_code=201)
async def upload_video_item(
    room_id: int,
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    append_to_queue: bool = Form(default=True),
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room = runtime._video_room(db, room_id, current_user, controller=True)
    original_name = Path(file.filename or "video").name[:255]
    suffix = Path(original_name).suffix.lower()
    allowed_content = runtime.VIDEO_TYPES.get(suffix)
    if allowed_content is None or (file.content_type or "") not in allowed_content:
        raise HTTPException(415, "不支持的视频格式或文件类型不匹配")
    maximum = (
        runtime.MAX_VIDEO_SIZE_ADMIN
        if current_user.role == "admin"
        else runtime.MAX_VIDEO_SIZE_USER
    )
    runtime.VIDEO_UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
    destination = runtime.VIDEO_UPLOAD_ROOT / f"{uuid.uuid4().hex}{suffix}"
    size = 0
    try:
        with destination.open("wb") as output:
            while chunk := await file.read(runtime.VIDEO_CHUNK_SIZE):
                size += len(chunk)
                if size > maximum:
                    raise HTTPException(413, "视频文件超过大小限制")
                output.write(chunk)
        if size == 0:
            raise HTTPException(400, "视频文件为空")
        kwargs = {
            "created_by": current_user.id,
            "source_type": "upload",
            "title": title or original_name,
            "storage_path": str(destination.resolve()),
            "original_filename": original_name,
            "content_type": file.content_type,
            "file_size": size,
            "owned_file": True,
        }
        item, snapshot, paths = _add_item(db, room, append_to_queue, **kwargs)
    except Exception:
        if destination.exists():
            destination.unlink()
        raise
    _remove_paths(paths)
    await runtime.broadcast_video_state(db, room, snapshot=snapshot)
    session = runtime._member_session_payload(db, room, current_user)
    return {"item": runtime._item_from_payload(session, item.id), "session": session}


@router.post("/rooms/{room_id}/items/local", status_code=201)
async def add_local_video(
    room_id: int,
    payload: runtime.LocalVideoCreate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room = runtime._video_room(db, room_id, current_user, controller=True)
    item, snapshot, paths = _add_item(
        db, room, payload.append_to_queue,
        created_by=current_user.id,
        source_type="legacy_local",
        title=payload.title,
        original_filename=Path(payload.filename).name,
        file_size=payload.file_size,
        local_fingerprint=payload.fingerprint,
        owned_file=False,
    )
    _remove_paths(paths)
    await runtime.broadcast_video_state(db, room, snapshot=snapshot)
    session = runtime._member_session_payload(db, room, current_user)
    return {"item": runtime._item_from_payload(session, item.id), "session": session}


@router.put("/rooms/{room_id}/playlist")
async def reorder_video_playlist(
    room_id: int,
    payload: runtime.PlaylistOrder,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room = runtime._video_room(db, room_id, current_user, controller=True)
    try:
        video_service.reorder_playlist(db, room, payload.item_ids)
    except ValueError as exc:
        runtime._raise_domain_error(exc)
    await runtime.broadcast_video_state(db, room)
    return runtime._member_session_payload(db, room, current_user)


@router.post("/rooms/{room_id}/items/{item_id}/select")
async def select_video_item(
    room_id: int,
    item_id: int,
    payload: runtime.VideoSelection,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room, item = runtime._controller_item(db, room_id, item_id, current_user)
    try:
        snapshot = video_service.select_item(
            db,
            room,
            item,
            expected_version=payload.expected_version,
            autoplay=payload.autoplay,
        )
    except (
        ValueError,
        room_core.InvalidRoomTransition,
        room_core.RoomPlaybackConflict,
    ) as exc:
        runtime._raise_domain_error(exc)
    await runtime.broadcast_video_state(db, room, snapshot=snapshot)
    return runtime._snapshot_result(db, room, current_user, snapshot)


@router.post("/rooms/{room_id}/advance")
async def advance_video_playlist(
    room_id: int,
    payload: runtime.VideoSelection,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room = runtime._video_room(db, room_id, current_user, controller=True)
    try:
        snapshot = video_service.advance_playlist(
            db,
            room,
            expected_version=payload.expected_version,
            autoplay=payload.autoplay,
        )
    except (
        ValueError,
        room_core.InvalidRoomTransition,
        room_core.RoomPlaybackConflict,
    ) as exc:
        runtime._raise_domain_error(exc)
    await runtime.broadcast_video_state(db, room, snapshot=snapshot)
    return runtime._snapshot_result(db, room, current_user, snapshot)


@router.delete("/rooms/{room_id}/items/{item_id}")
async def delete_video_item(
    room_id: int,
    item_id: int,
    expected_version: int | None = Query(default=None, ge=0),
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room, item = runtime._controller_item(db, room_id, item_id, current_user)
    was_current = (
        video_service.ensure_video_session(db, room).current_item_id == item.id
    )
    try:
        snapshot, paths = video_service.delete_playlist_item(
            db, room, item, expected_version=expected_version
        )
    except (
        ValueError,
        room_core.InvalidRoomTransition,
        room_core.RoomPlaybackConflict,
    ) as exc:
        runtime._raise_domain_error(exc)
    _remove_paths(paths)
    await runtime.broadcast_video_state(
        db, room, snapshot=snapshot if was_current else None
    )
    return runtime._snapshot_result(db, room, current_user, snapshot)


@router.put("/rooms/{room_id}/items/{item_id}/metadata")
async def update_video_metadata(
    room_id: int,
    item_id: int,
    payload: runtime.VideoMetadata,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    room, item = runtime._controller_item(db, room_id, item_id, current_user)
    try:
        video_service.update_item_metadata(
            db,
            room,
            item,
            duration_seconds=payload.duration_seconds,
            width=payload.width,
            height=payload.height,
        )
    except ValueError as exc:
        runtime._raise_domain_error(exc)
    await runtime.broadcast_video_state(db, room)
    return runtime._item_from_payload(
        runtime._member_session_payload(db, room, current_user), item.id
    )
