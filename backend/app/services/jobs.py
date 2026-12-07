import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.db import ensure_utc, utcnow
from app.models.exchange_rate import STARTER_CURRENCIES, ExchangeRate
from app.models.job import Job
from app.models.user import User
from app.services.dates import (
    TEHRAN_TZ,
    format_jalali_period,
    parse_jalali_period,
    shift_jalali_month,
    tehran_jalali_date,
)
from app.services.insights import recompute_insights_for_user
from app.services.rates import (
    get_rate_provider_registry,
    sync_user_rates_from_provider,
)

JOB_TYPE_RECOMPUTE_INSIGHTS = "recompute_insights"
JOB_TYPE_SYNC_RATES = "sync_rates"

_LOGGER = logging.getLogger("yavar.worker")
JobHandler = Callable[[async_sessionmaker[AsyncSession], Job], Awaitable[None]]


def _recompute_dedup_key(user_id: int, period: str) -> str:
    return f"{JOB_TYPE_RECOMPUTE_INSIGHTS}:{user_id}:{period}"


async def _handle_recompute_insights(
    db_factory: async_sessionmaker[AsyncSession],
    job: Job,
) -> None:
    payload = job.payload or {}
    user_id = int(payload["user_id"])
    period = str(payload["period"])
    async with db_factory() as db:
        await recompute_insights_for_user(db, user_id, period)
        await db.commit()


async def _handle_sync_rates(
    db_factory: async_sessionmaker[AsyncSession],
    job: Job,
) -> None:
    payload = job.payload or {}
    user_id = int(payload["user_id"])
    source = str(payload.get("source") or get_settings().default_rate_source)
    provider = get_rate_provider_registry().get(source)
    if provider is None or not provider.supports_auto_fetch:
        raise ValueError(f"Auto-fetch rate provider unavailable: {source!r}")

    raw_codes = payload.get("currency_codes")
    codes = [str(c) for c in raw_codes] if isinstance(raw_codes, list) else list(STARTER_CURRENCIES)
    async with db_factory() as db:
        await sync_user_rates_from_provider(db, user_id=user_id, provider=provider, codes=codes)
        await db.commit()


DEFAULT_JOB_HANDLERS: dict[str, JobHandler] = {
    JOB_TYPE_RECOMPUTE_INSIGHTS: _handle_recompute_insights,
    JOB_TYPE_SYNC_RATES: _handle_sync_rates,
}


def compute_backoff_seconds(attempt: int, *, base_seconds: int = 30) -> int:
    """Return exponential backoff seconds for retry after the given 1-based attempt."""
    return int(base_seconds * (2 ** max(0, attempt - 1)))


async def enqueue_recompute_insights(
    db: AsyncSession,
    *,
    user_id: int,
    period: str,
    trigger: str = "transaction",
    force: bool = False,
    now: datetime | None = None,
    cooldown_seconds: int | None = None,
) -> Job:
    """Enqueue an insights recompute job with 10-minute debounce unless forced on demand."""
    parsed = parse_jalali_period(period)
    if parsed is None:
        raise ValueError(f"Invalid Jalali period: {period!r}")

    canonical_period = format_jalali_period(*parsed)
    ref_now = ensure_utc(now) if now is not None else utcnow()
    cooldown = (
        get_settings().insights_recompute_cooldown_seconds
        if cooldown_seconds is None
        else cooldown_seconds
    )
    dedup_key = _recompute_dedup_key(user_id, canonical_period)

    pending_job = await db.scalar(
        select(Job)
        .where(Job.dedup_key == dedup_key, Job.status == "pending")
        .order_by(Job.id.asc())
        .limit(1)
    )
    if pending_job is not None:
        if force and ensure_utc(pending_job.run_at) > ref_now:
            pending_job.run_at = ref_now
            pending_job.updated_at = ref_now
            pending_job.payload = {
                "user_id": user_id,
                "period": canonical_period,
                "trigger": trigger,
            }
            await db.flush()
        return pending_job

    run_at = ref_now
    if not force and cooldown > 0:
        running_job = await db.scalar(
            select(Job).where(Job.dedup_key == dedup_key, Job.status == "running").limit(1)
        )
        if running_job is not None:
            run_at = ref_now + timedelta(seconds=cooldown)
        else:
            latest_done = await db.scalar(
                select(Job)
                .where(Job.dedup_key == dedup_key, Job.status == "done")
                .order_by(Job.updated_at.desc(), Job.id.desc())
                .limit(1)
            )
            if latest_done is not None:
                earliest_next = ensure_utc(latest_done.updated_at) + timedelta(seconds=cooldown)
                if earliest_next > ref_now:
                    run_at = earliest_next

    job = Job(
        type=JOB_TYPE_RECOMPUTE_INSIGHTS,
        dedup_key=dedup_key,
        payload={
            "user_id": user_id,
            "period": canonical_period,
            "trigger": trigger,
        },
        status="pending",
        attempts=0,
        run_at=run_at,
        error=None,
        created_at=ref_now,
        updated_at=ref_now,
    )
    db.add(job)
    await db.flush()
    return job


async def ensure_nightly_insights_jobs(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    nightly_hour_tehran: int | None = None,
) -> list[Job]:
    """Ensure nightly insight jobs are scheduled once per Tehran calendar day after target hour."""
    ref_now = ensure_utc(now) if now is not None else utcnow()
    target_hour = (
        get_settings().insights_nightly_hour_tehran
        if nightly_hour_tehran is None
        else nightly_hour_tehran
    )
    tehran_now = ref_now.astimezone(TEHRAN_TZ)
    if tehran_now.hour < target_hour:
        return []

    nightly_date = tehran_now.date().isoformat()
    jy, jm, _ = tehran_jalali_date(ref_now)
    current_period = format_jalali_period(jy, jm)
    prev_jy, prev_jm = shift_jalali_month(jy, jm, -1)
    prev_period = format_jalali_period(prev_jy, prev_jm)

    day_start_tehran = tehran_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)
    recent_nightly = (
        await db.scalars(
            select(Job).where(
                Job.type == JOB_TYPE_RECOMPUTE_INSIGHTS,
                Job.created_at >= day_start_tehran,
            )
        )
    ).all()
    already_scheduled_keys = {
        job.dedup_key
        for job in recent_nightly
        if isinstance(job.payload, dict) and job.payload.get("nightly_date") == nightly_date
    }

    user_ids = (await db.scalars(select(User.id).order_by(User.id.asc()))).all()
    created: list[Job] = []
    for uid in user_ids:
        for period in (current_period, prev_period):
            dedup_key = _recompute_dedup_key(uid, period)
            if dedup_key in already_scheduled_keys:
                continue
            existing_pending = await db.scalar(
                select(Job).where(Job.dedup_key == dedup_key, Job.status == "pending").limit(1)
            )
            if existing_pending is not None:
                continue
            job = Job(
                type=JOB_TYPE_RECOMPUTE_INSIGHTS,
                dedup_key=dedup_key,
                payload={
                    "user_id": uid,
                    "period": period,
                    "trigger": "nightly",
                    "nightly_date": nightly_date,
                },
                status="pending",
                attempts=0,
                run_at=ref_now,
                error=None,
                created_at=ref_now,
                updated_at=ref_now,
            )
            db.add(job)
            created.append(job)

    if created:
        await db.flush()
    return created


async def ensure_nightly_rate_sync_jobs(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    nightly_hour_tehran: int | None = None,
    source: str | None = None,
) -> list[Job]:
    """Ensure live exchange rates are synced once per Tehran calendar day after target hour."""
    ref_now = ensure_utc(now) if now is not None else utcnow()
    settings = get_settings()
    target_hour = (
        settings.insights_nightly_hour_tehran
        if nightly_hour_tehran is None
        else nightly_hour_tehran
    )
    tehran_now = ref_now.astimezone(TEHRAN_TZ)
    if tehran_now.hour < target_hour:
        return []

    rate_source = settings.default_rate_source if source is None else source
    provider = get_rate_provider_registry().get(rate_source)
    if provider is None or not provider.supports_auto_fetch:
        return []

    nightly_date = tehran_now.date().isoformat()
    day_start_tehran = tehran_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)
    recent_syncs = (
        await db.scalars(
            select(Job).where(
                Job.type == JOB_TYPE_SYNC_RATES,
                Job.created_at >= day_start_tehran,
            )
        )
    ).all()
    scheduled_keys = {
        job.dedup_key
        for job in recent_syncs
        if isinstance(job.payload, dict) and job.payload.get("nightly_date") == nightly_date
    }

    user_ids = (await db.scalars(select(User.id).order_by(User.id.asc()))).all()
    created: list[Job] = []
    for uid in user_ids:
        dedup_key = f"{JOB_TYPE_SYNC_RATES}:{uid}"
        if dedup_key in scheduled_keys:
            continue
        existing_pending = await db.scalar(
            select(Job).where(Job.dedup_key == dedup_key, Job.status == "pending").limit(1)
        )
        if existing_pending is not None:
            continue

        saved_codes = list(
            (
                await db.scalars(
                    select(ExchangeRate.currency_code).where(ExchangeRate.user_id == uid)
                )
            ).all()
        )
        all_codes = sorted(set(STARTER_CURRENCIES).union(saved_codes))
        job = Job(
            type=JOB_TYPE_SYNC_RATES,
            dedup_key=dedup_key,
            payload={
                "user_id": uid,
                "source": rate_source,
                "currency_codes": all_codes,
                "trigger": "nightly",
                "nightly_date": nightly_date,
            },
            status="pending",
            attempts=0,
            run_at=ref_now,
            error=None,
            created_at=ref_now,
            updated_at=ref_now,
        )
        db.add(job)
        created.append(job)

    if created:
        await db.flush()
    return created


async def reclaim_stale_running_jobs(
    db: AsyncSession,
    *,
    stale_after_seconds: float,
    now: datetime | None = None,
) -> int:
    """Reset stale 'running' jobs left behind by a crashed worker back to 'pending'."""
    ref_now = ensure_utc(now) if now is not None else utcnow()
    cutoff = ref_now - timedelta(seconds=stale_after_seconds)
    result = await db.execute(
        update(Job)
        .where(Job.status == "running", Job.updated_at <= cutoff)
        .values(status="pending", run_at=ref_now, updated_at=ref_now)
    )
    return int(result.rowcount or 0)


async def claim_next_job(
    db_factory: async_sessionmaker[AsyncSession],
    *,
    now: datetime | None = None,
) -> Job | None:
    """Atomically claim the oldest due pending job using FOR UPDATE SKIP LOCKED."""
    ref_now = ensure_utc(now) if now is not None else utcnow()
    async with db_factory() as db:
        stmt = (
            select(Job)
            .where(Job.status == "pending", Job.run_at <= ref_now)
            .order_by(Job.run_at.asc(), Job.id.asc())
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        job = await db.scalar(stmt)
        if job is None:
            return None

        job.status = "running"
        job.attempts += 1
        job.updated_at = ref_now
        await db.commit()
        await db.refresh(job)
        return job


async def execute_job(
    db_factory: async_sessionmaker[AsyncSession],
    job: Job,
    *,
    timeout_seconds: float = 120.0,
    max_retries: int = 3,
    backoff_base_seconds: int = 30,
    handlers: dict[str, JobHandler] | None = None,
    now: datetime | None = None,
) -> str:
    """Execute one claimed job with timeout, structured error logging, and exponential backoff."""
    handler_map = DEFAULT_JOB_HANDLERS if handlers is None else handlers
    handler = handler_map.get(job.type)
    started_at = utcnow()

    try:
        if handler is None:
            raise ValueError(f"Unknown job type: {job.type!r}")
        await asyncio.wait_for(handler(db_factory, job), timeout=timeout_seconds)
    except Exception as exc:
        ref_now = ensure_utc(now) if now is not None else utcnow()
        if isinstance(exc, TimeoutError):
            error_message = f"TimeoutError: Job exceeded {timeout_seconds}s timeout"
        else:
            detail = str(exc).strip()
            error_message = f"{type(exc).__name__}: {detail}" if detail else type(exc).__name__
        error_message = error_message[:2000]

        async with db_factory() as db:
            db_job = await db.get(Job, job.id)
            if db_job is None:
                return "failed"

            if db_job.attempts <= max_retries:
                delay = compute_backoff_seconds(db_job.attempts, base_seconds=backoff_base_seconds)
                next_run_at = ref_now + timedelta(seconds=delay)
                db_job.status = "pending"
                db_job.run_at = next_run_at
                db_job.error = error_message
                db_job.updated_at = ref_now
                await db.commit()
                _LOGGER.warning(
                    "job_retry_scheduled",
                    extra={
                        "job_id": db_job.id,
                        "job_type": db_job.type,
                        "attempts": db_job.attempts,
                        "next_run_at": next_run_at.isoformat(),
                        "error": error_message,
                    },
                    exc_info=True,
                )
                return "retry"

            db_job.status = "failed"
            db_job.error = error_message
            db_job.updated_at = ref_now
            await db.commit()
            _LOGGER.error(
                "job_failed_permanently",
                extra={
                    "job_id": db_job.id,
                    "job_type": db_job.type,
                    "attempts": db_job.attempts,
                    "error": error_message,
                },
                exc_info=True,
            )
            return "failed"

    finished_at = utcnow()
    duration_ms = round((finished_at - started_at).total_seconds() * 1000, 2)
    async with db_factory() as db:
        db_job = await db.get(Job, job.id)
        if db_job is not None:
            db_job.status = "done"
            db_job.error = None
            db_job.updated_at = ensure_utc(now) if now is not None else finished_at
            await db.commit()

    _LOGGER.info(
        "job_succeeded",
        extra={
            "job_id": job.id,
            "job_type": job.type,
            "attempts": job.attempts,
            "duration_ms": duration_ms,
        },
    )
    return "done"


async def run_worker_once(
    db_factory: async_sessionmaker[AsyncSession],
    *,
    timeout_seconds: float | None = None,
    max_retries: int | None = None,
    backoff_base_seconds: int | None = None,
    handlers: dict[str, JobHandler] | None = None,
    now: datetime | None = None,
) -> str | None:
    """Claim and run at most one due pending job; return outcome or None when idle."""
    settings = get_settings()
    job = await claim_next_job(db_factory, now=now)
    if job is None:
        return None
    return await execute_job(
        db_factory,
        job,
        timeout_seconds=(
            settings.job_timeout_seconds if timeout_seconds is None else timeout_seconds
        ),
        max_retries=(settings.job_max_retries if max_retries is None else max_retries),
        backoff_base_seconds=(
            settings.job_backoff_base_seconds
            if backoff_base_seconds is None
            else backoff_base_seconds
        ),
        handlers=handlers,
        now=now,
    )
