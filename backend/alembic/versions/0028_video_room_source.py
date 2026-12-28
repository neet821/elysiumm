"""Persist the host's chosen catalog route for each playlist item."""

from alembic import op
import sqlalchemy as sa

revision = "0028_video_room_source"
down_revision = "0027_tus_upload_reservations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("video_playlist_items", sa.Column("locked_source_name", sa.String(160), nullable=True))


def downgrade() -> None:
    op.drop_column("video_playlist_items", "locked_source_name")
