from uuid import UUID

from schema_domains._base import BaseModel, Field


class SiteTrafficEvent(BaseModel):
    visitor_id: UUID
    view_id: UUID


class SiteTrafficStats(BaseModel):
    visitors: int = Field(ge=0)
    views: int = Field(ge=0)
