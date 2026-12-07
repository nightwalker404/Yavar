"""add ai settings columns and ai_advices table

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-07 05:45:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0006"
down_revision: str | Sequence[str] | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _json_type() -> sa.JSON:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.add_column("settings", sa.Column("ai_base_url", sa.String(length=500), nullable=True))
    op.add_column("settings", sa.Column("ai_api_key", sa.Text(), nullable=True))
    op.add_column("settings", sa.Column("ai_model", sa.String(length=120), nullable=True))

    op.create_table(
        "ai_advices",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("period", sa.String(length=16), nullable=False),
        sa.Column("model", sa.String(length=120), nullable=False),
        sa.Column("context_json", _json_type(), nullable=False),
        sa.Column("advice_text", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "period", name="uq_ai_advices_user_period"),
    )
    op.create_index("ix_ai_advices_user_id", "ai_advices", ["user_id"], unique=False)
    op.create_index("ix_ai_advices_period", "ai_advices", ["period"], unique=False)
    op.create_index("ix_ai_advices_user_period", "ai_advices", ["user_id", "period"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_ai_advices_user_period", table_name="ai_advices")
    op.drop_index("ix_ai_advices_period", table_name="ai_advices")
    op.drop_index("ix_ai_advices_user_id", table_name="ai_advices")
    op.drop_table("ai_advices")
    op.drop_column("settings", "ai_model")
    op.drop_column("settings", "ai_api_key")
    op.drop_column("settings", "ai_base_url")
