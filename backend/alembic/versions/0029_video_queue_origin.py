"""Remember how an external video entered the queue."""
from alembic import op
import sqlalchemy as sa

revision = "0029_video_queue_origin"
down_revision = "0028_video_room_source"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("video_playlist_items", sa.Column("from_search", sa.Boolean(), nullable=True))


def downgrade() -> None:
    op.drop_column("video_playlist_items", "from_search")
