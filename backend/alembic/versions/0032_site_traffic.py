"""Store anonymous visitor and page-view identities."""

from alembic import op
import sqlalchemy as sa


revision = "0032_site_traffic"
down_revision = "0031_live_announcements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "site_traffic_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("view_id", sa.String(length=36), nullable=False),
        sa.Column("visitor_id", sa.String(length=36), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_site_traffic_events_view_id", "site_traffic_events", ["view_id"], unique=True)
    op.create_index("ix_site_traffic_events_visitor_id", "site_traffic_events", ["visitor_id"])


def downgrade() -> None:
    op.drop_index("ix_site_traffic_events_visitor_id", table_name="site_traffic_events")
    op.drop_index("ix_site_traffic_events_view_id", table_name="site_traffic_events")
    op.drop_table("site_traffic_events")
