import math
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import case, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import ensure_utc, utcnow
from app.models.debt import Debt
from app.models.insight import Insight
from app.models.tag import Tag
from app.models.transaction import Transaction
from app.services.dates import (
    TEHRAN_TZ,
    format_jalali_period,
    jalali_month_range_utc,
    parse_jalali_period,
    shift_jalali_month,
    tehran_jalali_date,
)

TAG_JUMP_MIN_RATIO = 0.20
DAILY_TREND_FLAT_THRESHOLD_PCT = 5.0
REPEATED_EXPENSE_MIN_COUNT = 2
DEBT_PACE_LOOKBACK_DAYS = 90


async def _compute_expense_totals_by_tag(
    db: AsyncSession,
    user_id: int,
    from_utc: datetime,
    to_utc: datetime,
) -> dict[int, tuple[str, str, int]]:
    rows = (
        await db.execute(
            select(
                Tag.id,
                Tag.name,
                Tag.color,
                func.coalesce(func.sum(Transaction.amount_rial), 0),
            )
            .join(Transaction, Transaction.primary_tag_id == Tag.id)
            .where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.occurred_at >= from_utc,
                Transaction.occurred_at < to_utc,
            )
            .group_by(Tag.id, Tag.name, Tag.color)
        )
    ).all()
    return {int(row[0]): (str(row[1]), str(row[2]), int(row[3] or 0)) for row in rows}


async def _compute_period_totals(
    db: AsyncSession,
    user_id: int,
    from_utc: datetime,
    to_utc: datetime,
) -> tuple[int, int]:
    income_case = case((Transaction.type == "income", Transaction.amount_rial), else_=0)
    expense_case = case((Transaction.type == "expense", Transaction.amount_rial), else_=0)
    row = (
        await db.execute(
            select(
                func.coalesce(func.sum(income_case), 0),
                func.coalesce(func.sum(expense_case), 0),
            ).where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.occurred_at >= from_utc,
                Transaction.occurred_at < to_utc,
            )
        )
    ).one()
    return int(row[0] or 0), int(row[1] or 0)


async def _compute_repeated_expenses(
    db: AsyncSession,
    user_id: int,
    from_utc: datetime,
    to_utc: datetime,
) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(
                Tag.id,
                Tag.name,
                Tag.color,
                Transaction.amount_rial,
                func.count(Transaction.id).label("cnt"),
                func.coalesce(func.sum(Transaction.amount_rial), 0).label("total_rial"),
            )
            .join(Transaction, Transaction.primary_tag_id == Tag.id)
            .where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.occurred_at >= from_utc,
                Transaction.occurred_at < to_utc,
            )
            .group_by(Tag.id, Tag.name, Tag.color, Transaction.amount_rial)
            .having(func.count(Transaction.id) >= REPEATED_EXPENSE_MIN_COUNT)
            .order_by(
                func.count(Transaction.id).desc(),
                func.coalesce(func.sum(Transaction.amount_rial), 0).desc(),
                Tag.id.asc(),
            )
            .limit(5)
        )
    ).all()
    return [
        {
            "tag_id": int(row[0]),
            "tag_name": str(row[1]),
            "tag_color": str(row[2]),
            "amount_rial": int(row[3]),
            "count": int(row[4]),
            "total_rial": int(row[5] or 0),
        }
        for row in rows
    ]


async def _compute_debt_projection(
    db: AsyncSession,
    user_id: int,
    *,
    period_end: datetime,
) -> dict[str, Any] | None:
    debts = (
        await db.scalars(select(Debt).where(Debt.user_id == user_id).order_by(Debt.id.asc()))
    ).all()
    if not debts:
        return None

    paid_rows = (
        await db.execute(
            select(
                Transaction.debt_id,
                func.coalesce(func.sum(Transaction.amount_rial), 0),
            )
            .where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.debt_id.is_not(None),
                Transaction.occurred_at < period_end,
            )
            .group_by(Transaction.debt_id)
        )
    ).all()
    paid_by_debt = {int(row[0]): int(row[1] or 0) for row in paid_rows}

    active_debts = [
        (debt, max(0, debt.total_rial - paid_by_debt.get(debt.id, 0)))
        for debt in debts
        if debt.total_rial - paid_by_debt.get(debt.id, 0) > 0
    ]
    if not active_debts:
        return None

    lookback_from = period_end - timedelta(days=DEBT_PACE_LOOKBACK_DAYS)
    pace_rows = (
        await db.execute(
            select(
                Transaction.debt_id,
                func.coalesce(func.sum(Transaction.amount_rial), 0),
                func.min(Transaction.occurred_at),
            )
            .where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.debt_id.is_not(None),
                Transaction.occurred_at >= lookback_from,
                Transaction.occurred_at < period_end,
            )
            .group_by(Transaction.debt_id)
        )
    ).all()
    pace_by_debt: dict[int, tuple[int, datetime | None]] = {
        int(row[0]): (
            int(row[1] or 0),
            ensure_utc(row[2]) if row[2] is not None else None,
        )
        for row in pace_rows
    }

    items: list[dict[str, Any]] = []
    total_remaining_rial = 0
    total_monthly_pace_rial = 0

    for debt, remaining_rial in sorted(active_debts, key=lambda pair: (-pair[1], pair[0].id)):
        total_remaining_rial += remaining_rial
        recent_paid, first_payment_at = pace_by_debt.get(debt.id, (0, None))
        if recent_paid > 0 and first_payment_at is not None:
            span_seconds = max(1.0, (period_end - first_payment_at).total_seconds())
            active_months = max(1, min(3, math.ceil(span_seconds / (30 * 86400))))
            monthly_pace_rial = max(1, round(recent_paid / active_months))
            estimated_months = math.ceil(remaining_rial / monthly_pace_rial)
            estimated_days = max(1, math.ceil((remaining_rial / monthly_pace_rial) * 30))
            payoff_local_date = (
                period_end.astimezone(TEHRAN_TZ).date() + timedelta(days=estimated_days)
            ).isoformat()
            total_monthly_pace_rial += monthly_pace_rial
        else:
            monthly_pace_rial = 0
            estimated_months = None
            payoff_local_date = None

        items.append(
            {
                "debt_id": debt.id,
                "debt_name": debt.name,
                "remaining_rial": remaining_rial,
                "monthly_pace_rial": monthly_pace_rial,
                "estimated_months": estimated_months,
                "estimated_payoff_local_date": payoff_local_date,
            }
        )

    total_estimated_months = (
        math.ceil(total_remaining_rial / total_monthly_pace_rial)
        if total_monthly_pace_rial > 0
        else None
    )
    return {
        "total_remaining_rial": total_remaining_rial,
        "total_monthly_pace_rial": total_monthly_pace_rial,
        "total_estimated_months": total_estimated_months,
        "items": items[:5],
    }


def _resolve_elapsed_days(
    ref_now: datetime,
    from_utc: datetime,
    to_utc: datetime,
    days_in_month: int,
) -> int:
    if ref_now <= from_utc:
        return 0
    if ref_now >= to_utc:
        return days_in_month
    _, _, jd = tehran_jalali_date(ref_now)
    return max(1, min(days_in_month, jd))


async def recompute_insights_for_user(
    db: AsyncSession,
    user_id: int,
    period: str,
    *,
    now: datetime | None = None,
) -> list[Insight]:
    """Compute rule-based financial insights using pure SQL and math and store them atomically."""
    parsed = parse_jalali_period(period)
    if parsed is None:
        raise ValueError(f"Invalid Jalali period: {period!r}")

    jy, jm = parsed
    canonical_period = format_jalali_period(jy, jm)
    ref_now = ensure_utc(now) if now is not None else utcnow()

    from_utc, to_utc, days_in_month = jalali_month_range_utc(jy, jm)
    prev_jy, prev_jm = shift_jalali_month(jy, jm, -1)
    prev_from_utc, prev_to_utc, prev_days_in_month = jalali_month_range_utc(prev_jy, prev_jm)

    cur_income_rial, cur_expense_rial = await _compute_period_totals(db, user_id, from_utc, to_utc)
    _, prev_expense_rial = await _compute_period_totals(db, user_id, prev_from_utc, prev_to_utc)

    cur_tags = await _compute_expense_totals_by_tag(db, user_id, from_utc, to_utc)
    prev_tags = await _compute_expense_totals_by_tag(db, user_id, prev_from_utc, prev_to_utc)

    computed: list[tuple[str, dict[str, Any]]] = []

    # 1. Tags that jumped vs last month
    jumped_items: list[dict[str, Any]] = []
    for tag_id, (tag_name, tag_color, cur_amount) in cur_tags.items():
        prev_entry = prev_tags.get(tag_id)
        prev_amount = prev_entry[2] if prev_entry is not None else 0
        if prev_amount > 0 and cur_amount > prev_amount:
            delta_rial = cur_amount - prev_amount
            if delta_rial / prev_amount >= TAG_JUMP_MIN_RATIO:
                change_percent = round((delta_rial / prev_amount) * 100, 1)
                jumped_items.append(
                    {
                        "tag_id": tag_id,
                        "tag_name": tag_name,
                        "tag_color": tag_color,
                        "current_rial": cur_amount,
                        "previous_rial": prev_amount,
                        "delta_rial": delta_rial,
                        "change_percent": change_percent,
                    }
                )
    if jumped_items:
        jumped_items.sort(key=lambda item: (-item["delta_rial"], -item["change_percent"]))
        computed.append(("tags_jumped", {"items": jumped_items[:3]}))

    # 2. Spend above income
    if cur_expense_rial > cur_income_rial and cur_expense_rial > 0:
        deficit_rial = cur_expense_rial - cur_income_rial
        over_percent = (
            round((deficit_rial / cur_income_rial) * 100, 1) if cur_income_rial > 0 else None
        )
        computed.append(
            (
                "spend_above_income",
                {
                    "total_income_rial": cur_income_rial,
                    "total_expense_rial": cur_expense_rial,
                    "deficit_rial": deficit_rial,
                    "over_percent": over_percent,
                },
            )
        )

    # 3. Daily average trend vs last month
    elapsed_days = _resolve_elapsed_days(ref_now, from_utc, to_utc, days_in_month)
    if elapsed_days > 0 and cur_expense_rial > 0 and prev_expense_rial > 0:
        current_daily_avg = round(cur_expense_rial / elapsed_days)
        previous_daily_avg = round(prev_expense_rial / prev_days_in_month)
        if previous_daily_avg > 0:
            delta_daily = current_daily_avg - previous_daily_avg
            change_pct = round((delta_daily / previous_daily_avg) * 100, 1)
            if change_pct >= DAILY_TREND_FLAT_THRESHOLD_PCT:
                direction = "up"
            elif change_pct <= -DAILY_TREND_FLAT_THRESHOLD_PCT:
                direction = "down"
            else:
                direction = "flat"
            computed.append(
                (
                    "daily_average_trend",
                    {
                        "current_daily_avg_rial": current_daily_avg,
                        "previous_daily_avg_rial": previous_daily_avg,
                        "delta_rial": delta_daily,
                        "change_percent": change_pct,
                        "direction": direction,
                        "current_elapsed_days": elapsed_days,
                        "previous_days": prev_days_in_month,
                    },
                )
            )

    # 4. Repeated same-tag same-amount expenses
    repeated_items = await _compute_repeated_expenses(db, user_id, from_utc, to_utc)
    if repeated_items:
        computed.append(("repeated_expenses", {"items": repeated_items}))

    # 5. Debt payoff projection at current payment pace
    projection = await _compute_debt_projection(
        db,
        user_id,
        period_end=min(ref_now, to_utc) if ref_now > from_utc else to_utc,
    )
    if projection is not None:
        computed.append(("debt_payoff_projection", projection))

    await db.execute(
        delete(Insight).where(Insight.user_id == user_id, Insight.period == canonical_period)
    )
    created_rows: list[Insight] = []
    for kind, data_json in computed:
        row = Insight(
            user_id=user_id,
            period=canonical_period,
            kind=kind,
            data_json=data_json,
            created_at=ref_now,
        )
        db.add(row)
        created_rows.append(row)

    await db.flush()
    return created_rows
