from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, StrictInt
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db import ensure_utc, get_db, utcnow
from app.models.debt import Debt
from app.models.transaction import MAX_AMOUNT_RIAL, Transaction
from app.models.user import User
from app.services.dates import jalali_period_from_utc
from app.services.debts import get_debt_paid_summary
from app.services.jobs import enqueue_recompute_insights
from app.services.normalize import normalize_text

router = APIRouter(prefix="/debts", tags=["debts"])

DebtPayoffOrder = Literal["highest_balance", "smallest_balance", "created_desc"]
DebtAmountRial = Annotated[StrictInt, Field(gt=0, le=MAX_AMOUNT_RIAL)]


class DebtCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    total_rial: DebtAmountRial
    note: str | None = Field(default=None, max_length=500)
    due_date: datetime | None = None


class DebtUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    total_rial: DebtAmountRial | None = None
    note: str | None = Field(default=None, max_length=500)
    due_date: datetime | None = None


class DebtOut(BaseModel):
    id: int
    name: str
    total_rial: int
    paid_rial: int
    remaining_rial: int
    is_paid_off: bool
    payment_count: int
    note: str | None
    due_date: datetime | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def from_debt(cls, debt: Debt, paid_rial: int, payment_count: int) -> "DebtOut":
        remaining = max(0, debt.total_rial - paid_rial)
        return cls(
            id=debt.id,
            name=debt.name,
            total_rial=debt.total_rial,
            paid_rial=paid_rial,
            remaining_rial=remaining,
            is_paid_off=remaining == 0,
            payment_count=payment_count,
            note=debt.note,
            due_date=ensure_utc(debt.due_date) if debt.due_date is not None else None,
            created_at=ensure_utc(debt.created_at),
            updated_at=ensure_utc(debt.updated_at),
        )


class DebtListResponse(BaseModel):
    items: list[DebtOut]
    total_debt_rial: int
    total_paid_rial: int
    total_remaining_rial: int
    active_count: int
    paid_off_count: int


class DebtDeleteResponse(BaseModel):
    status: str
    id: int


def _normalize_debt_name(raw_name: str) -> str:
    clean = normalize_text(raw_name)
    if not clean:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debt name cannot be empty",
        )
    if len(clean) > 100:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Debt name must be at most 100 characters",
        )
    return clean


def _normalize_debt_note(note: str | None) -> str | None:
    if note is None:
        return None
    clean = normalize_text(note)
    if not clean:
        return None
    if len(clean) > 500:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Note must be at most 500 characters",
        )
    return clean


async def _get_user_debt(db: AsyncSession, user_id: int, debt_id: int) -> Debt:
    debt = await db.scalar(select(Debt).where(Debt.id == debt_id, Debt.user_id == user_id))
    if debt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Debt not found")
    return debt


@router.get("", response_model=DebtListResponse)
async def list_debts(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    order: Annotated[DebtPayoffOrder, Query()] = "highest_balance",
) -> DebtListResponse:
    """List user debts with calculated remaining balances and payoff ordering."""
    debts = (
        await db.scalars(
            select(Debt).where(Debt.user_id == current_user.id).order_by(Debt.id.asc())
        )
    ).all()

    payment_rows = (
        await db.execute(
            select(
                Transaction.debt_id,
                func.coalesce(func.sum(Transaction.amount_rial), 0),
                func.count(Transaction.id),
            )
            .where(
                Transaction.user_id == current_user.id,
                Transaction.debt_id.is_not(None),
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
            )
            .group_by(Transaction.debt_id)
        )
    ).all()
    payments_by_debt: dict[int, tuple[int, int]] = {
        int(row[0]): (int(row[1] or 0), int(row[2] or 0)) for row in payment_rows
    }

    items = [DebtOut.from_debt(debt, *payments_by_debt.get(debt.id, (0, 0))) for debt in debts]

    if order == "highest_balance":
        items.sort(key=lambda d: (d.is_paid_off, -d.remaining_rial, d.id))
    elif order == "smallest_balance":
        items.sort(key=lambda d: (d.is_paid_off, d.remaining_rial, d.id))
    else:
        items.sort(key=lambda d: (-d.created_at.timestamp(), -d.id))

    total_debt_rial = sum(item.total_rial for item in items)
    total_paid_rial = sum(item.paid_rial for item in items)
    total_remaining_rial = sum(item.remaining_rial for item in items)
    paid_off_count = sum(1 for item in items if item.is_paid_off)

    return DebtListResponse(
        items=items,
        total_debt_rial=total_debt_rial,
        total_paid_rial=total_paid_rial,
        total_remaining_rial=total_remaining_rial,
        active_count=len(items) - paid_off_count,
        paid_off_count=paid_off_count,
    )


@router.post("", response_model=DebtOut, status_code=status.HTTP_201_CREATED)
async def create_debt(
    payload: DebtCreateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> DebtOut:
    """Create a new debt for the current user."""
    now = utcnow()
    debt = Debt(
        user_id=current_user.id,
        name=_normalize_debt_name(payload.name),
        total_rial=payload.total_rial,
        note=_normalize_debt_note(payload.note),
        due_date=ensure_utc(payload.due_date) if payload.due_date is not None else None,
        created_at=now,
        updated_at=now,
    )
    db.add(debt)
    await enqueue_recompute_insights(
        db,
        user_id=current_user.id,
        period=jalali_period_from_utc(now),
        trigger="transaction",
        force=False,
        now=now,
    )
    await db.commit()
    await db.refresh(debt)
    return DebtOut.from_debt(debt, paid_rial=0, payment_count=0)


@router.patch("/{debt_id}", response_model=DebtOut)
async def update_debt(
    debt_id: int,
    payload: DebtUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> DebtOut:
    """Update a debt while ensuring total_rial never drops below already paid amount."""
    debt = await _get_user_debt(db, current_user.id, debt_id)
    paid_rial, payment_count = await get_debt_paid_summary(db, debt.id)

    if payload.name is not None:
        debt.name = _normalize_debt_name(payload.name)

    if payload.total_rial is not None:
        if payload.total_rial < paid_rial:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Total cannot be less than already paid amount",
            )
        debt.total_rial = payload.total_rial

    if "note" in payload.model_fields_set:
        debt.note = _normalize_debt_note(payload.note)

    if "due_date" in payload.model_fields_set:
        debt.due_date = ensure_utc(payload.due_date) if payload.due_date is not None else None

    now = utcnow()
    debt.updated_at = now
    await enqueue_recompute_insights(
        db,
        user_id=current_user.id,
        period=jalali_period_from_utc(now),
        trigger="transaction",
        force=False,
        now=now,
    )
    await db.commit()
    await db.refresh(debt)
    return DebtOut.from_debt(debt, paid_rial=paid_rial, payment_count=payment_count)


@router.delete("/{debt_id}", response_model=DebtDeleteResponse)
async def delete_debt(
    debt_id: int,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> DebtDeleteResponse:
    """Delete a debt that has no linked transactions."""
    debt = await _get_user_debt(db, current_user.id, debt_id)

    linked_tx = await db.scalar(
        select(Transaction.id).where(Transaction.debt_id == debt.id).limit(1)
    )
    if linked_tx is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot delete a debt that has linked payments",
        )

    now = utcnow()
    await db.delete(debt)
    await enqueue_recompute_insights(
        db,
        user_id=current_user.id,
        period=jalali_period_from_utc(now),
        trigger="transaction",
        force=False,
        now=now,
    )
    await db.commit()
    return DebtDeleteResponse(status="ok", id=debt_id)
