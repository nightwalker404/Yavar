from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth.dependencies import get_current_user
from app.db import ensure_utc, get_db, utcnow
from app.models.tag import Tag
from app.models.transaction import Transaction
from app.models.user import User
from app.routes.transactions import TransactionOut
from app.services.ai_context import build_ai_report_context
from app.services.dates import format_jalali_period, jalali_period_from_utc, parse_jalali_period

router = APIRouter(prefix="/reports", tags=["reports"])


class DailySpendItem(BaseModel):
    local_date: str
    amount_rial: int


class TagBreakdownItem(BaseModel):
    tag_id: int
    name: str
    color: str
    amount_rial: int
    count: int
    percent: float


class PreviousPeriodComparison(BaseModel):
    total_income_rial: int
    total_expense_rial: int
    net_rial: int
    expense_change_rial: int
    expense_change_percent: float | None


class MonthlyBarItem(BaseModel):
    label: str
    from_utc: datetime
    to_utc: datetime
    income_rial: int
    expense_rial: int


class ReportSummaryResponse(BaseModel):
    from_utc: datetime
    to_utc: datetime
    period_days: int
    total_income_rial: int
    total_expense_rial: int
    net_rial: int
    income_count: int
    expense_count: int
    transaction_count: int
    daily_average_rial: int
    income_spent_percent: float | None
    daily_spend: list[DailySpendItem]
    tag_breakdown: list[TagBreakdownItem]
    top_tags: list[TagBreakdownItem]
    biggest_expenses: list[TransactionOut]
    previous_period: PreviousPeriodComparison | None
    monthly_bars: list[MonthlyBarItem]
    ai_digest: dict[str, Any] | None = None


@dataclass(frozen=True)
class _ParsedBucket:
    label: str
    from_dt: datetime
    to_dt: datetime


def _parse_buckets(raw_buckets: list[str] | None) -> list[_ParsedBucket]:
    if not raw_buckets:
        return []
    if len(raw_buckets) > 12:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="At most 12 month buckets can be requested",
        )
    parsed: list[_ParsedBucket] = []
    for raw in raw_buckets:
        parts = raw.split("|")
        if len(parts) != 3 or not parts[0].strip():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Each bucket must use format '<label>|<from_utc>|<to_utc>'",
            )
        label, from_raw, to_raw = parts[0].strip(), parts[1].strip(), parts[2].strip()
        try:
            b_from = ensure_utc(datetime.fromisoformat(from_raw))
            b_to = ensure_utc(datetime.fromisoformat(to_raw))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Invalid ISO datetime in bucket",
            ) from exc
        if b_from >= b_to:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Bucket from_utc must be before to_utc",
            )
        parsed.append(_ParsedBucket(label=label, from_dt=b_from, to_dt=b_to))
    return parsed


async def _period_totals(
    db: AsyncSession,
    user_id: int,
    from_dt: datetime,
    to_dt: datetime,
) -> tuple[int, int, int, int, int]:
    income_case = case((Transaction.type == "income", Transaction.amount_rial), else_=0)
    expense_case = case((Transaction.type == "expense", Transaction.amount_rial), else_=0)
    row = (
        await db.execute(
            select(
                func.coalesce(func.sum(income_case), 0),
                func.coalesce(func.sum(expense_case), 0),
                func.coalesce(func.sum(case((Transaction.type == "income", 1), else_=0)), 0),
                func.coalesce(func.sum(case((Transaction.type == "expense", 1), else_=0)), 0),
                func.count(Transaction.id),
            ).where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.occurred_at >= from_dt,
                Transaction.occurred_at < to_dt,
            )
        )
    ).one()
    return (
        int(row[0] or 0),
        int(row[1] or 0),
        int(row[2] or 0),
        int(row[3] or 0),
        int(row[4] or 0),
    )


@router.get("/summary", response_model=ReportSummaryResponse)
async def get_report_summary(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    from_utc: Annotated[datetime, Query()],
    to_utc: Annotated[datetime, Query()],
    prev_from_utc: Annotated[datetime | None, Query()] = None,
    prev_to_utc: Annotated[datetime | None, Query()] = None,
    days: Annotated[int | None, Query(ge=1, le=366)] = None,
    bucket: Annotated[list[str] | None, Query()] = None,
) -> ReportSummaryResponse:
    """Return calendar-agnostic report metrics for a UTC period."""
    from_dt = ensure_utc(from_utc)
    to_dt = ensure_utc(to_utc)
    if from_dt >= to_dt:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="from_utc must be before to_utc",
        )

    if (prev_from_utc is None) != (prev_to_utc is None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="prev_from_utc and prev_to_utc must be provided together",
        )

    prev_from_dt = ensure_utc(prev_from_utc) if prev_from_utc is not None else None
    prev_to_dt = ensure_utc(prev_to_utc) if prev_to_utc is not None else None
    if prev_from_dt is not None and prev_to_dt is not None and prev_from_dt >= prev_to_dt:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="prev_from_utc must be before prev_to_utc",
        )

    parsed_buckets = _parse_buckets(bucket)

    period_days = (
        days if days is not None else max(1, round((to_dt - from_dt).total_seconds() / 86400))
    )

    (
        total_income_rial,
        total_expense_rial,
        income_count,
        expense_count,
        tx_count,
    ) = await _period_totals(db, current_user.id, from_dt, to_dt)
    net_rial = total_income_rial - total_expense_rial
    daily_average_rial = round(total_expense_rial / period_days)
    income_spent_percent = (
        round((total_expense_rial / total_income_rial) * 100, 1) if total_income_rial > 0 else None
    )

    daily_rows = (
        await db.execute(
            select(
                Transaction.local_date,
                func.coalesce(func.sum(Transaction.amount_rial), 0),
            )
            .where(
                Transaction.user_id == current_user.id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.occurred_at >= from_dt,
                Transaction.occurred_at < to_dt,
            )
            .group_by(Transaction.local_date)
            .order_by(Transaction.local_date.asc())
        )
    ).all()
    daily_spend = [
        DailySpendItem(local_date=str(row[0]), amount_rial=int(row[1] or 0)) for row in daily_rows
    ]

    tag_rows = (
        await db.execute(
            select(
                Tag.id,
                Tag.name,
                Tag.color,
                func.coalesce(func.sum(Transaction.amount_rial), 0).label("amount_sum"),
                func.count(Transaction.id).label("tx_count"),
            )
            .join(Transaction, Transaction.primary_tag_id == Tag.id)
            .where(
                Transaction.user_id == current_user.id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.occurred_at >= from_dt,
                Transaction.occurred_at < to_dt,
            )
            .group_by(Tag.id, Tag.name, Tag.color)
            .order_by(func.sum(Transaction.amount_rial).desc(), Tag.name.asc())
        )
    ).all()

    tag_breakdown = [
        TagBreakdownItem(
            tag_id=int(row[0]),
            name=str(row[1]),
            color=str(row[2]),
            amount_rial=int(row[3] or 0),
            count=int(row[4] or 0),
            percent=(
                round((int(row[3] or 0) / total_expense_rial) * 100, 1)
                if total_expense_rial > 0
                else 0.0
            ),
        )
        for row in tag_rows
    ]

    biggest_rows = (
        await db.scalars(
            select(Transaction)
            .options(
                selectinload(Transaction.primary_tag),
                selectinload(Transaction.extra_tags),
                selectinload(Transaction.debt),
            )
            .where(
                Transaction.user_id == current_user.id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.occurred_at >= from_dt,
                Transaction.occurred_at < to_dt,
            )
            .order_by(
                Transaction.amount_rial.desc(),
                Transaction.occurred_at.desc(),
                Transaction.id.desc(),
            )
            .limit(5)
        )
    ).all()
    biggest_expenses = [TransactionOut.from_orm_tx(tx) for tx in biggest_rows]

    previous_period: PreviousPeriodComparison | None = None
    if prev_from_dt is not None and prev_to_dt is not None:
        prev_income, prev_expense, _, _, _ = await _period_totals(
            db, current_user.id, prev_from_dt, prev_to_dt
        )
        change_rial = total_expense_rial - prev_expense
        change_percent = round((change_rial / prev_expense) * 100, 1) if prev_expense > 0 else None
        previous_period = PreviousPeriodComparison(
            total_income_rial=prev_income,
            total_expense_rial=prev_expense,
            net_rial=prev_income - prev_expense,
            expense_change_rial=change_rial,
            expense_change_percent=change_percent,
        )

    monthly_bars: list[MonthlyBarItem] = []
    if parsed_buckets:
        min_from = min(item.from_dt for item in parsed_buckets)
        max_to = max(item.to_dt for item in parsed_buckets)
        span_rows = (
            await db.execute(
                select(Transaction.type, Transaction.amount_rial, Transaction.occurred_at).where(
                    Transaction.user_id == current_user.id,
                    Transaction.deleted_at.is_(None),
                    Transaction.occurred_at >= min_from,
                    Transaction.occurred_at < max_to,
                )
            )
        ).all()

        income_totals = [0] * len(parsed_buckets)
        expense_totals = [0] * len(parsed_buckets)
        for tx_type, amount_rial, occurred_at in span_rows:
            occ_utc = ensure_utc(occurred_at)
            for idx, b in enumerate(parsed_buckets):
                if b.from_dt <= occ_utc < b.to_dt:
                    if tx_type == "income":
                        income_totals[idx] += int(amount_rial)
                    else:
                        expense_totals[idx] += int(amount_rial)

        monthly_bars = [
            MonthlyBarItem(
                label=b.label,
                from_utc=b.from_dt,
                to_utc=b.to_dt,
                income_rial=income_totals[idx],
                expense_rial=expense_totals[idx],
            )
            for idx, b in enumerate(parsed_buckets)
        ]

    ai_digest = await build_ai_report_context(
        db,
        current_user.id,
        from_dt=from_dt,
        to_dt=to_dt,
        prev_from_dt=prev_from_dt,
        prev_to_dt=prev_to_dt,
        period_days=period_days,
    )

    return ReportSummaryResponse(
        from_utc=from_dt,
        to_utc=to_dt,
        period_days=period_days,
        total_income_rial=total_income_rial,
        total_expense_rial=total_expense_rial,
        net_rial=net_rial,
        income_count=income_count,
        expense_count=expense_count,
        transaction_count=tx_count,
        daily_average_rial=daily_average_rial,
        income_spent_percent=income_spent_percent,
        daily_spend=daily_spend,
        tag_breakdown=tag_breakdown,
        top_tags=tag_breakdown[:3],
        biggest_expenses=biggest_expenses,
        previous_period=previous_period,
        monthly_bars=monthly_bars,
        ai_digest=ai_digest,
    )


@router.get("/ai-digest")
async def get_ai_report_digest(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    period: Annotated[str | None, Query(max_length=16)] = None,
) -> dict[str, Any]:
    """Return the structured AI-ready report context (today, week, month, debts, insights)."""
    if period is None or not period.strip():
        canonical_period = jalali_period_from_utc(utcnow())
    else:
        parsed = parse_jalali_period(period)
        if parsed is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Invalid Jalali period (expected YYYY-MM)",
            )
        canonical_period = format_jalali_period(*parsed)

    return await build_ai_report_context(db, current_user.id, period=canonical_period)
