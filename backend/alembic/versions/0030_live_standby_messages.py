"""Allow live-room messages while the stream is offline."""
from alembic import op
import sqlalchemy as sa

revision = "0030_live_standby_messages"
down_revision = "0029_video_queue_origin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("live_messages") as batch:
        batch.alter_column("live_session_id", existing_type=sa.Integer(), nullable=True)
        batch.add_column(sa.Column("author_key", sa.String(72), nullable=True))
        batch.create_index("ix_live_messages_author_created", ["author_key", "created_at"])


def downgrade() -> None:
    # An older release cannot represent standby messages. Keep them intact.
    messages = sa.table("live_messages", sa.column("live_session_id"))
    if op.get_bind().execute(
        sa.select(sa.literal(1)).select_from(messages).where(messages.c.live_session_id.is_(None)).limit(1)
    ).first():
        raise RuntimeError("数据库含有未开播留言，无法回退到旧留言结构")
    with op.batch_alter_table("live_messages") as batch:
        batch.drop_index("ix_live_messages_author_created")
        batch.drop_column("author_key")
        batch.alter_column("live_session_id", existing_type=sa.Integer(), nullable=False)
