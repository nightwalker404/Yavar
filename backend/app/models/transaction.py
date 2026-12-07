from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, utcnow

if TYPE_CHECKING:
    from app.models.debt import Debt
    from app.models.tag import Tag

MAX_AMOUNT_RIAL = 1_000_000_000_000


class TransactionTag(Base):
    __tablename__ = "transaction_tags"

    transaction_id: Mapped[int] = mapped_column(
        ForeignKey("transactions.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[int] = mapped_column(
        ForeignKey("tags.id", ondelete="RESTRICT"), primary_key=True, index=True
    )


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint("type IN ('income', 'expense')", name="ck_transactions_type"),
        CheckConstraint(
            "amount_rial > 0 AND amount_rial <= 1000000000000",
            name="ck_transactions_amount_rial",
        ),
        Index(
            "ix_transactions_user_deleted_occurred",
            "user_id",
            "deleted_at",
            "occurred_at",
        ),
        Index(
            "ix_transactions_user_deleted_local_date",
            "user_id",
            "deleted_at",
            "local_date",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    type: Mapped[str] = mapped_column(String(16), nullable=False)
    amount_rial: Mapped[int] = mapped_column(BigInteger, nullable=False)
    primary_tag_id: Mapped[int] = mapped_column(
        ForeignKey("tags.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    local_date: Mapped[str] = mapped_column(String(10), nullable=False, index=True)
    note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    debt_id: Mapped[int | None] = mapped_column(
        ForeignKey("debts.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )

    primary_tag: Mapped["Tag"] = relationship(foreign_keys=[primary_tag_id])
    extra_tags: Mapped[list["Tag"]] = relationship(secondary="transaction_tags")
    debt: Mapped["Debt | None"] = relationship(foreign_keys=[debt_id])
