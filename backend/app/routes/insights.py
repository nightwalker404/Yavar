from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db import ensure_utc, get_db, utcnow
from app.models.insight import INSIGHT_KINDS, Insight
from app.models.job import Job
from app.models.user import User
from app.services.dates import format_jalali_period, jalali_period_from_utc, parse_jalali_period
from app.services.jobs import JOB_TYPE_RECOMPUTE_INSIGHTS, enqueue_recompute_insights

router = APIRouter(prefix="/insights", tags=["insights"])

_KIND_ORDER = {kind: idx for idx, kind in enumerate(INSIGHT_KINDS)}


class InsightItemOut(BaseModel):
    id: int
    period: str
    kind: str
    data: dict[str, Any]
    created_at: datetime

    @classmethod
    def from_orm_insight(cls, insight: Insight) -> "InsightItemOut":
        return cls(
            id=insight.id,
            period=insight.period,
            kind=insight.kind,
            data=insight.data_json,
            created_at=ensure_utc(insight.created_at),
        )


class InsightJobStatusOut(BaseModel):
    id: int
    status: str
    attempts: int
    run_at: datetime
    updated_at: datetime
    error: str | None


class InsightsResponse(BaseModel):
    period: str
    items: list[InsightItemOut]
    last_computed_at: datetime | None
    job: InsightJobStatusOut | None


class RecomputeInsightsRequest(BaseModel):
    period: str | None = Field(default=None, max_length=16)


class RecomputeInsightsResponse(BaseModel):
    job_id: int
    period: str
    status: str
    run_at: datetime


def _resolve_period(raw_period: str | None) -> str:
    if raw_period is None or not raw_period.strip():
        return jalali_period_from_utc(utcnow())
    parsed = parse_jalali_period(raw_period)
    if parsed is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid Jalali period (expected YYYY-MM)",
        )
    return format_jalali_period(*parsed)


@router.get("", response_model=InsightsResponse)
async def list_insights(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    period: Annotated[str | None, Query(max_length=16)] = None,
) -> InsightsResponse:
    """Return precomputed rule-based insights for a Jalali month without blocking."""
    canonical_period = _resolve_period(period)
    rows = (
        await db.scalars(
            select(Insight).where(
                Insight.user_id == current_user.id,
                Insight.period == canonical_period,
            )
        )
    ).all()
    ordered_rows = sorted(
        rows,
        key=lambda row: (_KIND_ORDER.get(row.kind, 999), row.id),
    )

    dedup_key = f"{JOB_TYPE_RECOMPUTE_INSIGHTS}:{current_user.id}:{canonical_period}"
    latest_job = await db.scalar(
        select(Job).where(Job.dedup_key == dedup_key).order_by(Job.id.desc()).limit(1)
    )
    latest_done_job = await db.scalar(
        select(Job)
        .where(Job.dedup_key == dedup_key, Job.status == "done")
        .order_by(Job.updated_at.desc(), Job.id.desc())
        .limit(1)
    )

    timestamps = [ensure_utc(row.created_at) for row in ordered_rows]
    if latest_done_job is not None:
        timestamps.append(ensure_utc(latest_done_job.updated_at))
    last_computed_at = max(timestamps) if timestamps else None

    job_out = (
        InsightJobStatusOut(
            id=latest_job.id,
            status=latest_job.status,
            attempts=latest_job.attempts,
            run_at=ensure_utc(latest_job.run_at),
            updated_at=ensure_utc(latest_job.updated_at),
            error=latest_job.error,
        )
        if latest_job is not None
        else None
    )

    return InsightsResponse(
        period=canonical_period,
        items=[InsightItemOut.from_orm_insight(row) for row in ordered_rows],
        last_computed_at=last_computed_at,
        job=job_out,
    )


@router.post(
    "/recompute",
    response_model=RecomputeInsightsResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def trigger_insights_recompute(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    payload: RecomputeInsightsRequest | None = None,
) -> RecomputeInsightsResponse:
    """Enqueue an immediate background recomputation of insights for the requested Jalali period."""
    canonical_period = _resolve_period(payload.period if payload is not None else None)
    job = await enqueue_recompute_insights(
        db,
        user_id=current_user.id,
        period=canonical_period,
        trigger="on_demand",
        force=True,
    )
    await db.commit()
    return RecomputeInsightsResponse(
        job_id=job.id,
        period=canonical_period,
        status=job.status,
        run_at=ensure_utc(job.run_at),
    )
