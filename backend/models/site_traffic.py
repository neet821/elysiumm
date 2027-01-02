"""Anonymous site page-view model."""

from .base import Base, Column, DateTime, Integer, String, datetime


class SiteTrafficEventRecord(Base):
    __tablename__ = "site_traffic_events"

    id = Column(Integer, primary_key=True)
    view_id = Column(String(36), nullable=False, unique=True, index=True)
    visitor_id = Column(String(36), nullable=False, index=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
