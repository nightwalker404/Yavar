from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import ensure_utc, utcnow
from app.models.debt import Debt
from app.models.insight import Insight
from app.models.tag import Tag
from app.models.transaction import Transaction
from app.services.dates import (
    TEHRAN_TZ,
    format_jalali_date_fa,
    format_jalali_month_label_fa,
    format_jalali_period,
    jalali_month_range_utc,
    jalali_period_from_utc,
    parse_jalali_period,
    shift_jalali_month,
    tehran_jalali_date,
    tehran_weekday_labels,
    time_of_day_fa,
)


def _rial_to_toman(amount_rial: int) -> int | float:
    if amount_rial % 10 == 0:
        return amount_rial // 10
    return round(amount_rial / 10, 1)


async def _window_metrics(
    db: AsyncSession,
    user_id: int,
    from_utc: datetime,
    to_utc: datetime,
    *,
    num_days: int,
) -> dict[str, Any]:
    income_case = case((Transaction.type == "income", Transaction.amount_rial), else_=0)
    expense_case = case((Transaction.type == "expense", Transaction.amount_rial), else_=0)
    agg = (
        await db.execute(
            select(
                func.coalesce(func.sum(income_case), 0),
                func.coalesce(func.sum(expense_case), 0),
                func.count(Transaction.id),
                func.count(func.distinct(Transaction.local_date)),
            ).where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.occurred_at >= from_utc,
                Transaction.occurred_at < to_utc,
            )
        )
    ).one()

    income_rial = int(agg[0] or 0)
    expense_rial = int(agg[1] or 0)
    net_rial = income_rial - expense_rial
    tx_count = int(agg[2] or 0)
    active_days = int(agg[3] or 0)
    safe_days = max(1, num_days)
    daily_avg_rial = round(expense_rial / safe_days)

    tag_rows = (
        await db.execute(
            select(
                Tag.name,
                func.coalesce(func.sum(Transaction.amount_rial), 0).label("amount_sum"),
                func.count(Transaction.id).label("cnt"),
            )
            .join(Transaction, Transaction.primary_tag_id == Tag.id)
            .where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.occurred_at >= from_utc,
                Transaction.occurred_at < to_utc,
            )
            .group_by(Tag.name)
            .order_by(func.coalesce(func.sum(Transaction.amount_rial), 0).desc(), Tag.name.asc())
            .limit(5)
        )
    ).all()

    top_tags = [
        {
            "name": str(name),
            "amount_rial": int(amount or 0),
            "amount_toman": _rial_to_toman(int(amount or 0)),
            "count": int(cnt or 0),
            "share_percent": (
                round((int(amount or 0) / expense_rial) * 100, 1) if expense_rial > 0 else 0.0
            ),
        }
        for name, amount, cnt in tag_rows
    ]

    biggest_rows = (
        await db.scalars(
            select(Transaction)
            .options(selectinload(Transaction.primary_tag))
            .where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.occurred_at >= from_utc,
                Transaction.occurred_at < to_utc,
            )
            .order_by(Transaction.amount_rial.desc(), Transaction.occurred_at.desc())
            .limit(3)
        )
    ).all()

    biggest_expenses = [
        {
            "tag": tx.primary_tag.name,
            "amount_rial": tx.amount_rial,
            "amount_toman": _rial_to_toman(tx.amount_rial),
            "local_date": tx.local_date,
            "jalali_date": format_jalali_date_fa(ensure_utc(tx.occurred_at)),
            "note": tx.note,
        }
        for tx in biggest_rows
    ]

    return {
        "income_rial": income_rial,
        "income_toman": _rial_to_toman(income_rial),
        "expense_rial": expense_rial,
        "expense_toman": _rial_to_toman(expense_rial),
        "net_rial": net_rial,
        "net_toman": _rial_to_toman(net_rial),
        "daily_average_rial": daily_avg_rial,
        "daily_average_toman": _rial_to_toman(daily_avg_rial),
        "transaction_count": tx_count,
        "active_days": active_days,
        "top_tags": top_tags,
        "biggest_expenses": biggest_expenses,
    }


async def _debts_snapshot(db: AsyncSession, user_id: int) -> dict[str, Any]:
    debts = (
        await db.scalars(select(Debt).where(Debt.user_id == user_id).order_by(Debt.id.asc()))
    ).all()
    if not debts:
        return {
            "active_count": 0,
            "paid_off_count": 0,
            "total_remaining_rial": 0,
            "total_remaining_toman": 0,
            "items": [],
        }

    paid_rows = (
        await db.execute(
            select(Transaction.debt_id, func.coalesce(func.sum(Transaction.amount_rial), 0))
            .where(
                Transaction.user_id == user_id,
                Transaction.deleted_at.is_(None),
                Transaction.type == "expense",
                Transaction.debt_id.is_not(None),
            )
            .group_by(Transaction.debt_id)
        )
    ).all()
    paid_map = {int(row[0]): int(row[1] or 0) for row in paid_rows}

    items: list[dict[str, Any]] = []
    total_remaining = 0
    paid_off_count = 0
    for debt in debts:
        paid = paid_map.get(debt.id, 0)
        remaining = max(0, debt.total_rial - paid)
        if remaining == 0:
            paid_off_count += 1
        else:
            total_remaining += remaining
            items.append(
                {
                    "name": debt.name,
                    "total_toman": _rial_to_toman(debt.total_rial),
                    "paid_toman": _rial_to_toman(paid),
                    "remaining_rial": remaining,
                    "remaining_toman": _rial_to_toman(remaining),
                    "paid_percent": round((paid / debt.total_rial) * 100, 1)
                    if debt.total_rial > 0
                    else 0.0,
                }
            )

    items.sort(key=lambda item: -item["remaining_rial"])
    return {
        "active_count": len(items),
        "paid_off_count": paid_off_count,
        "total_remaining_rial": total_remaining,
        "total_remaining_toman": _rial_to_toman(total_remaining),
        "items": items[:5],
    }


def _build_highlights(
    today_ctx: dict[str, Any],
    week_ctx: dict[str, Any],
    month_ctx: dict[str, Any],
    debts_ctx: dict[str, Any],
) -> list[str]:
    highlights: list[str] = [
        (
            f"امروز {today_ctx['weekday_fa']} {today_ctx['jalali_label']} است "
            f"(روز {today_ctx['day_of_month']} از {today_ctx['days_in_month']}؛ "
            f"{today_ctx['days_remaining_in_month']} روز تا پایان ماه)."
        )
    ]

    if week_ctx["transaction_count"] == 0:
        highlights.append("در ۷ روز اخیر هنوز تراکنشی ثبت نشده است.")
    else:
        prev_w = week_ctx["vs_previous_week"]
        change_note = ""
        if prev_w["expense_change_percent"] is not None:
            sign = "+" if prev_w["expense_change_percent"] > 0 else ""
            change_note = f" ({sign}{prev_w['expense_change_percent']}٪ نسبت به هفته قبل)"
        highlights.append(
            f"در هفته اخیر ({week_ctx['label']}): "
            f"هزینه {week_ctx['expense_toman']} تومان{change_note} "
            f"و درآمد {week_ctx['income_toman']} تومان بوده است."
        )

    if month_ctx["transaction_count"] == 0:
        highlights.append(f"در {month_ctx['label']} هنوز تراکنشی ثبت نشده است.")
    else:
        highlights.append(
            f"در {month_ctx['label']}: درآمد {month_ctx['income_toman']} تومان، "
            f"هزینه {month_ctx['expense_toman']} تومان و خالص {month_ctx['net_toman']} تومان."
        )
        if month_ctx["expense_rial"] > month_ctx["income_rial"] and month_ctx["expense_rial"] > 0:
            highlights.append("هشدار: هزینه این ماه از درآمد بیشتر شده است.")
        if month_ctx["top_tags"]:
            top = month_ctx["top_tags"][0]
            highlights.append(
                f"بیشترین خرج ماه روی «{top['name']}» با {top['amount_toman']} تومان "
                f"({top['share_percent']}٪) بوده است."
            )

    if debts_ctx["active_count"] > 0:
        highlights.append(
            f"مجموع بدهی باقیمانده: {debts_ctx['total_remaining_toman']} تومان "
            f"در {debts_ctx['active_count']} بدهی فعال."
        )
    return highlights


async def build_ai_report_context(
    db: AsyncSession,
    user_id: int,
    *,
    period: str | None = None,
    from_dt: datetime | None = None,
    to_dt: datetime | None = None,
    prev_from_dt: datetime | None = None,
    prev_to_dt: datetime | None = None,
    period_days: int | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Build a complete, AI-enjoyable temporal financial digest (today + week + month + debts)."""
    ref_now = ensure_utc(now) if now is not None else utcnow()
    current_period = jalali_period_from_utc(ref_now)

    if from_dt is not None and to_dt is not None:
        month_from = ensure_utc(from_dt)
        month_to = ensure_utc(to_dt)
        midpoint = month_from + (month_to - month_from) / 2
        resolved_period = jalali_period_from_utc(midpoint)
        parsed = parse_jalali_period(resolved_period)
        assert parsed is not None
        jy, jm = parsed
        resolved_days = period_days or max(
            1, round((month_to - month_from).total_seconds() / 86400)
        )
    else:
        resolved_period = period or current_period
        parsed = parse_jalali_period(resolved_period)
        if parsed is None:
            raise ValueError(f"Invalid Jalali period: {resolved_period!r}")
        jy, jm = parsed
        resolved_period = format_jalali_period(jy, jm)
        month_from, month_to, resolved_days = jalali_month_range_utc(jy, jm)

    prev_jy, prev_jm = shift_jalali_month(jy, jm, -1)
    if prev_from_dt is None or prev_to_dt is None:
        prev_month_from, prev_month_to, _ = jalali_month_range_utc(prev_jy, prev_jm)
    else:
        prev_month_from = ensure_utc(prev_from_dt)
        prev_month_to = ensure_utc(prev_to_dt)

    # Today temporal context in Asia/Tehran
    tehran_now = ref_now.astimezone(TEHRAN_TZ)
    today_jy, today_jm, today_jd = tehran_jalali_date(ref_now)
    weekday_fa, weekday_en = tehran_weekday_labels(ref_now)
    is_current_month = resolved_period == current_period

    if ref_now < month_from:
        elapsed_days = 0
    elif ref_now >= month_to:
        elapsed_days = resolved_days
    else:
        elapsed_days = max(1, min(resolved_days, today_jd))

    ref_day = today_jd if is_current_month else elapsed_days
    today_ctx = {
        "tehran_local_date": tehran_now.date().isoformat(),
        "jalali_date": f"{today_jy:04d}-{today_jm:02d}-{today_jd:02d}",
        "jalali_label": format_jalali_date_fa(ref_now),
        "weekday_fa": weekday_fa,
        "weekday_en": weekday_en,
        "time_of_day_fa": time_of_day_fa(ref_now),
        "day_of_month": ref_day,
        "days_in_month": resolved_days,
        "days_remaining_in_month": max(0, resolved_days - ref_day),
        "month_progress_percent": round((ref_day / resolved_days) * 100, 1),
        "is_current_month": is_current_month,
    }

    # Week context: 7 Tehran calendar days ending today (or month end for past months)
    if month_from <= ref_now < month_to or ref_now >= month_to:
        if is_current_month:
            tomorrow_tehran = (tehran_now + timedelta(days=1)).replace(
                hour=0, minute=0, second=0, microsecond=0
            )
            week_to = tomorrow_tehran.astimezone(UTC)
            week_label = "۷ روز اخیر منتهی به امروز"
        else:
            week_to = month_to
            week_label = f"هفته پایانی {format_jalali_month_label_fa(jy, jm)}"
    else:
        tomorrow_tehran = (tehran_now + timedelta(days=1)).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        week_to = tomorrow_tehran.astimezone(UTC)
        week_label = "۷ روز اخیر منتهی به امروز"

    week_from = week_to - timedelta(days=7)
    prev_week_from = week_from - timedelta(days=7)
    prev_week_to = week_from

    week_metrics = await _window_metrics(db, user_id, week_from, week_to, num_days=7)
    prev_week_metrics = await _window_metrics(db, user_id, prev_week_from, prev_week_to, num_days=7)
    w_change_rial = week_metrics["expense_rial"] - prev_week_metrics["expense_rial"]
    w_change_pct = (
        round((w_change_rial / prev_week_metrics["expense_rial"]) * 100, 1)
        if prev_week_metrics["expense_rial"] > 0
        else None
    )
    week_ctx = {
        "label": week_label,
        "from_jalali": format_jalali_date_fa(week_from),
        "to_jalali": format_jalali_date_fa(week_to - timedelta(seconds=1)),
        **week_metrics,
        "vs_previous_week": {
            "income_toman": prev_week_metrics["income_toman"],
            "expense_toman": prev_week_metrics["expense_toman"],
            "expense_change_rial": w_change_rial,
            "expense_change_toman": _rial_to_toman(w_change_rial),
            "expense_change_percent": w_change_pct,
        },
    }

    # Month context ("the month you had")
    month_metrics = await _window_metrics(
        db,
        user_id,
        month_from,
        month_to,
        num_days=max(1, elapsed_days if elapsed_days > 0 else resolved_days),
    )
    prev_month_metrics = await _window_metrics(
        db,
        user_id,
        prev_month_from,
        prev_month_to,
        num_days=max(1, round((prev_month_to - prev_month_from).total_seconds() / 86400)),
    )
    m_change_rial = month_metrics["expense_rial"] - prev_month_metrics["expense_rial"]
    m_change_pct = (
        round((m_change_rial / prev_month_metrics["expense_rial"]) * 100, 1)
        if prev_month_metrics["expense_rial"] > 0
        else None
    )
    month_label = format_jalali_month_label_fa(jy, jm)
    prev_month_label = format_jalali_month_label_fa(prev_jy, prev_jm)
    income_spent_pct = (
        round((month_metrics["expense_rial"] / month_metrics["income_rial"]) * 100, 1)
        if month_metrics["income_rial"] > 0
        else None
    )
    month_ctx = {
        "period": resolved_period,
        "label": month_label,
        "elapsed_days": elapsed_days,
        "days_in_month": resolved_days,
        "income_spent_percent": income_spent_pct,
        **month_metrics,
        "vs_previous_month": {
            "label": prev_month_label,
            "income_toman": prev_month_metrics["income_toman"],
            "expense_toman": prev_month_metrics["expense_toman"],
            "expense_change_rial": m_change_rial,
            "expense_change_toman": _rial_to_toman(m_change_rial),
            "expense_change_percent": m_change_pct,
        },
    }

    debts_ctx = await _debts_snapshot(db, user_id)

    insight_rows = (
        await db.scalars(
            select(Insight).where(
                Insight.user_id == user_id,
                Insight.period == resolved_period,
            )
        )
    ).all()
    rule_insights = {row.kind: row.data_json for row in insight_rows}

    highlights = _build_highlights(today_ctx, week_ctx, month_ctx, debts_ctx)
    narrative_brief = "\n".join(f"- {line}" for line in highlights)

    return {
        "currency_note": (
            "مبالغ اصلی به تومان (amount_toman) و معادل دقیق ریال (amount_rial) ارائه شده‌اند."
        ),
        "today": today_ctx,
        "week": week_ctx,
        "month": month_ctx,
        "debts": debts_ctx,
        "rule_insights": rule_insights,
        "highlights": highlights,
        "narrative_brief": narrative_brief,
    }
