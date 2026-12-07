from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.debt import Debt
from app.models.transaction import Transaction


async def get_debt_paid_summary(
    db: AsyncSession,
    debt_id: int,
    *,
    exclude_tx_id: int | None = None,
) -> tuple[int, int]:
    """Return (paid_rial, payment_count) from active expense transactions linked to a debt."""
    filters = [
        Transaction.debt_id == debt_id,
        Transaction.deleted_at.is_(None),
        Transaction.type == "expense",
    ]
    if exclude_tx_id is not None:
        filters.append(Transaction.id != exclude_tx_id)

    row = (
        await db.execute(
            select(
                func.coalesce(func.sum(Transaction.amount_rial), 0),
                func.count(Transaction.id),
            ).where(*filters)
        )
    ).one()
    return int(row[0] or 0), int(row[1] or 0)


async def validate_debt_payment(
    db: AsyncSession,
    user_id: int,
    debt_id: int,
    tx_type: str,
    amount_rial: int,
    *,
    exclude_tx_id: int | None = None,
    conflict_on_overpay: bool = False,
) -> Debt:
    """Validate debt ownership, expense type, and no overpayment."""
    debt = await db.scalar(select(Debt).where(Debt.id == debt_id, Debt.user_id == user_id))
    if debt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Debt not found")

    if tx_type != "expense":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debt payments must be expense transactions",
        )

    paid_rial, _ = await get_debt_paid_summary(db, debt.id, exclude_tx_id=exclude_tx_id)
    remaining_rial = debt.total_rial - paid_rial
    if amount_rial > remaining_rial:
        raise HTTPException(
            status_code=(
                status.HTTP_409_CONFLICT
                if conflict_on_overpay
                else status.HTTP_422_UNPROCESSABLE_CONTENT
            ),
            detail=f"Payment exceeds remaining debt balance ({remaining_rial} Rial remaining)",
        )
    return debt
