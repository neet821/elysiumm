"""Public endpoints for anonymous site traffic totals."""

from fastapi import APIRouter, Depends, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

import schemas
import site_traffic_service
from database import get_db
from dependencies import get_current_user


router = APIRouter(tags=["site-traffic"])
optional_bearer = HTTPBearer(auto_error=False)
EXCLUDED_USERNAMES = {"neet821", "neet"}


@router.get("/api/site-traffic", response_model=schemas.SiteTrafficStats)
def get_site_traffic(response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return site_traffic_service.read_stats(db)


@router.post(
    "/api/site-traffic",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def record_site_traffic(
    event: schemas.SiteTrafficEvent,
    credentials: HTTPAuthorizationCredentials | None = Depends(optional_bearer),
    db: Session = Depends(get_db),
):
    if credentials is not None:
        user = get_current_user(credentials.credentials, db)
        if user.username.casefold() in EXCLUDED_USERNAMES:
            return Response(status_code=status.HTTP_204_NO_CONTENT)

    site_traffic_service.record_event(db, event)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
