"""Public endpoints for anonymous site traffic totals."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

import schemas
import site_traffic_service
from database import get_db


router = APIRouter(tags=["site-traffic"])


@router.get("/api/site-traffic", response_model=schemas.SiteTrafficStats)
def get_site_traffic(response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return site_traffic_service.read_stats(db)


@router.post(
    "/api/site-traffic",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def record_site_traffic(event: schemas.SiteTrafficEvent, db: Session = Depends(get_db)):
    site_traffic_service.record_event(db, event)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
