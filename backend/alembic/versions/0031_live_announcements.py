"""Store optional announcement and next-broadcast text."""
from alembic import op
import sqlalchemy as sa

revision = "0031_live_announcements"
down_revision = "0030_live_standby_messages"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("live_settings", sa.Column("announcement", sa.Text(), nullable=True))
    op.add_column("live_settings", sa.Column("next_broadcast", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("live_settings", "next_broadcast")
    op.drop_column("live_settings", "announcement")
