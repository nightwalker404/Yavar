"""create debts table and add debt_id to transactions

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-07 03:58:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "debts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("total_rial", sa.BigInteger(), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=True),
        sa.Column("due_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "total_rial > 0 AND total_rial <= 1000000000000",
            name="ck_debts_total_rial",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_debts_user_id", "debts", ["user_id"], unique=False)

    with op.batch_alter_table("transactions") as batch_op:
        batch_op.add_column(sa.Column("debt_id", sa.Integer(), nullable=True))
        batch_op.create_index("ix_transactions_debt_id", ["debt_id"], unique=False)
        batch_op.create_foreign_key(
            "fk_transactions_debt_id_debts",
            "debts",
            ["debt_id"],
            ["id"],
            ondelete="RESTRICT",
        )


def downgrade() -> None:
    with op.batch_alter_table("transactions") as batch_op:
        batch_op.drop_constraint("fk_transactions_debt_id_debts", type_="foreignkey")
        batch_op.drop_index("ix_transactions_debt_id")
        batch_op.drop_column("debt_id")

    op.drop_index("ix_debts_user_id", table_name="debts")
    op.drop_table("debts")
