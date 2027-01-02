"""Persistence helpers for anonymous site traffic."""

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

import models
import schemas


def record_event(db: Session, event: schemas.SiteTrafficEvent) -> None:
    """Record a unique view and its browser identity atomically."""
    visitor_id = str(event.visitor_id)
    view_id = str(event.view_id)
    db.add(models.SiteTrafficEventRecord(view_id=view_id, visitor_id=visitor_id))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        # A repeated view ID counts once, even across concurrent requests.
        if not db.query(models.SiteTrafficEventRecord.id).filter_by(view_id=view_id).first():
            raise


def read_stats(db: Session) -> schemas.SiteTrafficStats:
    events = models.SiteTrafficEventRecord
    visitors, views = db.query(func.count(func.distinct(events.visitor_id)), func.count(events.id)).one()
    return schemas.SiteTrafficStats(visitors=visitors, views=views)
