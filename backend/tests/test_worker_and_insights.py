import asyncio
import logging
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models.job import Job
from app.services.dates import jalali_period_from_utc
from app.services.insights import recompute_insights_for_user
from app.services.jobs import (
    DEFAULT_JOB_HANDLERS,
    JOB_TYPE_RECOMPUTE_INSIGHTS,
    claim_next_job,
    enqueue_recompute_insights,
    ensure_nightly_insights_jobs,
    run_worker_once,
)
from tests.conftest import create_test_user, run_async

CSRF = {"X-Requested-With": "XMLHttpRequest"}


def _login(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
    username: str = "ali",
) -> int:
    user = create_test_user(db_factory, username=username, password="password-123")
    res = client.post(
        "/auth/login",
        headers=CSRF,
        json={"username": username, "password": "password-123"},
    )
    assert res.status_code == 200
    return user.id


def test_insights_require_auth_and_validate_period(client: TestClient) -> None:
    assert client.get("/insights").status_code == 401
    assert client.post("/insights/recompute", headers=CSRF, json={}).status_code == 401


def test_insights_non_blocking_debounce_on_demand_and_user_isolation(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    user_a = _login(client, db_factory, username="ali")

    assert client.get("/insights", params={"period": "bad"}).status_code == 422

    # Non-blocking GET returns cleanly even when no job/insights exist yet
    empty_res = client.get("/insights", params={"period": "1404-07"})
    assert empty_res.status_code == 200
    assert empty_res.json() == {
        "period": "1404-07",
        "items": [],
        "last_computed_at": None,
        "job": None,
    }

    food_id = client.post("/tags", headers=CSRF, json={"name": "غذا"}).json()["id"]

    # Multiple rapid transactions in Mehr 1404 coalesce into one pending job
    for idx in range(2):
        res = client.post(
            "/transactions",
            headers=CSRF,
            json={
                "type": "expense",
                "amount_rial": 150_000,
                "primary_tag_id": food_id,
                "occurred_at": f"2025-10-0{idx + 1}T10:00:00Z",
            },
        )
        assert res.status_code == 201

    async def _list_jobs() -> list[Job]:
        async with db_factory() as db:
            return list(
                (
                    await db.scalars(
                        select(Job)
                        .where(Job.dedup_key == f"{JOB_TYPE_RECOMPUTE_INSIGHTS}:{user_a}:1404-07")
                        .order_by(Job.id.asc())
                    )
                ).all()
            )

    jobs_before = run_async(_list_jobs())
    assert len(jobs_before) == 1
    assert jobs_before[0].status == "pending"

    # Run worker to drain queued jobs
    async def _drain() -> int:
        count = 0
        while await run_worker_once(db_factory) is not None:
            count += 1
        return count

    assert run_async(_drain()) >= 1

    # Another transaction within 10 minutes schedules next run >= ~10 min in future
    res3 = client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 150_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-10-03T10:00:00Z",
        },
    )
    assert res3.status_code == 201

    jobs_after_tx3 = run_async(_list_jobs())
    pending_throttled = [j for j in jobs_after_tx3 if j.status == "pending"]
    assert len(pending_throttled) == 1
    assert pending_throttled[0].run_at > pending_throttled[0].created_at + timedelta(minutes=8)

    # On-demand recompute brings run_at forward immediately
    trigger_res = client.post(
        "/insights/recompute",
        headers=CSRF,
        json={"period": "1404-07"},
    )
    assert trigger_res.status_code == 202
    assert trigger_res.json()["status"] == "pending"

    assert run_async(_drain()) >= 1

    # Insights reflect repeated_expenses now!
    after_res = client.get("/insights", params={"period": "1404-07"})
    assert after_res.status_code == 200
    kinds = [item["kind"] for item in after_res.json()["items"]]
    assert "repeated_expenses" in kinds

    # User B cannot see User A's insights
    client.post("/auth/logout", headers=CSRF)
    _login(client, db_factory, username="sara")
    sara_res = client.get("/insights", params={"period": "1404-07"})
    assert sara_res.status_code == 200
    assert sara_res.json()["items"] == []


def test_all_five_rule_based_insights_computed_and_stored(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    user_id = _login(client, db_factory, username="maryam")

    food_id = client.post("/tags", headers=CSRF, json={"name": "غذا"}).json()["id"]
    cafe_id = client.post("/tags", headers=CSRF, json={"name": "کافه"}).json()["id"]
    debt_tag_id = client.post("/tags", headers=CSRF, json={"name": "قسط"}).json()["id"]
    salary_id = client.post("/tags", headers=CSRF, json={"name": "حقوق"}).json()["id"]

    # Active debt of 12,000,000 Rial
    debt_id = client.post(
        "/debts",
        headers=CSRF,
        json={"name": "وام خودرو", "total_rial": 12_000_000},
    ).json()["id"]

    # Previous month: Shahrivar 1404 (2025-08-23 .. 2025-09-22, 31 days)
    # Food = 500,000 -> daily avg across 31 days ~ 16,129
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 500_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-09-05T10:00:00Z",
        },
    )

    # Current month: Mehr 1404 (2025-09-22T20:30:00Z .. 2025-10-22T20:30:00Z, 30 days)
    # 1) Income = 1,000,000 Rial
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "income",
            "amount_rial": 1_000_000,
            "primary_tag_id": salary_id,
            "occurred_at": "2025-09-24T08:00:00Z",
        },
    )
    # 2) Food jumped from 500,000 -> 1,500,000 (+200%)
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 1_500_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-10-01T12:00:00Z",
        },
    )
    # 3) Repeated same-tag same-amount expenses: 3 x 200,000 on cafe
    for day in (2, 4, 6):
        client.post(
            "/transactions",
            headers=CSRF,
            json={
                "type": "expense",
                "amount_rial": 200_000,
                "primary_tag_id": cafe_id,
                "occurred_at": f"2025-10-0{day}T15:00:00Z",
            },
        )
    # 4) Debt payment of 3,000,000 Rial in Mehr (remaining = 9,000,000 -> 3 months at 3M/mo)
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 3_000_000,
            "primary_tag_id": debt_tag_id,
            "debt_id": debt_id,
            "occurred_at": "2025-10-10T09:00:00Z",
        },
    )

    async def _compute() -> None:
        async with db_factory() as db:
            await recompute_insights_for_user(
                db,
                user_id,
                "1404-07",
                now=datetime(2025, 10, 20, 12, 0, 0, tzinfo=UTC),
            )
            await db.commit()

    run_async(_compute())

    res = client.get("/insights", params={"period": "1404-07"})
    assert res.status_code == 200
    items_by_kind = {item["kind"]: item["data"] for item in res.json()["items"]}

    assert set(items_by_kind.keys()) == {
        "tags_jumped",
        "spend_above_income",
        "daily_average_trend",
        "repeated_expenses",
        "debt_payoff_projection",
    }

    assert items_by_kind["tags_jumped"]["items"][0]["tag_name"] == "غذا"
    assert items_by_kind["tags_jumped"]["items"][0]["change_percent"] == 200.0

    assert items_by_kind["spend_above_income"]["total_income_rial"] == 1_000_000
    assert items_by_kind["spend_above_income"]["total_expense_rial"] == 5_100_000
    assert items_by_kind["spend_above_income"]["deficit_rial"] == 4_100_000

    assert items_by_kind["daily_average_trend"]["direction"] == "up"
    assert (
        items_by_kind["daily_average_trend"]["current_daily_avg_rial"]
        > items_by_kind["daily_average_trend"]["previous_daily_avg_rial"]
    )

    rep = items_by_kind["repeated_expenses"]["items"][0]
    assert rep["tag_name"] == "کافه"
    assert rep["amount_rial"] == 200_000
    assert rep["count"] == 3
    assert rep["total_rial"] == 600_000

    debt_proj = items_by_kind["debt_payoff_projection"]
    assert debt_proj["total_remaining_rial"] == 9_000_000
    assert debt_proj["total_monthly_pace_rial"] == 3_000_000
    assert debt_proj["total_estimated_months"] == 3
    assert debt_proj["items"][0]["debt_name"] == "وام خودرو"


def test_worker_skip_locked_retries_backoff_and_logs(
    db_factory: async_sessionmaker[AsyncSession],
    caplog,
) -> None:
    user_id = create_test_user(db_factory, username="worker_user", password="password-123").id

    # 1. FOR UPDATE SKIP LOCKED concurrent claim returns distinct jobs without collision
    async def _seed_two_jobs() -> tuple[int, int]:
        async with db_factory() as db:
            j1 = await enqueue_recompute_insights(db, user_id=user_id, period="1404-06", force=True)
            j2 = await enqueue_recompute_insights(db, user_id=user_id, period="1404-07", force=True)
            await db.commit()
            return j1.id, j2.id

    j1_id, j2_id = run_async(_seed_two_jobs())

    async def _concurrent_claims() -> tuple[Job | None, Job | None]:
        return await asyncio.gather(
            claim_next_job(db_factory),
            claim_next_job(db_factory),
        )

    c1, c2 = run_async(_concurrent_claims())
    assert c1 is not None and c2 is not None
    assert {c1.id, c2.id} == {j1_id, j2_id}

    # 2. Failed job logs warnings/errors, retries 3 times with backoff, then marks failed
    async def _failing_handler(_factory, _job: Job) -> None:
        raise RuntimeError("boom database glitch")

    async def _seed_failing_job() -> int:
        async with db_factory() as db:
            job = Job(
                type="always_fail",
                dedup_key=None,
                payload={"x": 1},
                status="pending",
                attempts=0,
                run_at=datetime(2025, 1, 1, 0, 0, tzinfo=UTC),
            )
            db.add(job)
            await db.commit()
            return job.id

    fail_id = run_async(_seed_failing_job())
    handlers = {**DEFAULT_JOB_HANDLERS, "always_fail": _failing_handler}
    t0 = datetime(2025, 1, 1, 1, 0, tzinfo=UTC)

    with caplog.at_level(logging.WARNING, logger="yavar.worker"):
        # Attempt 1 -> retry 1
        assert (
            run_async(
                run_worker_once(
                    db_factory,
                    handlers=handlers,
                    max_retries=3,
                    backoff_base_seconds=10,
                    now=t0,
                )
            )
            == "retry"
        )
        # Attempt 2 at t0 + 10s -> retry 2
        assert (
            run_async(
                run_worker_once(
                    db_factory,
                    handlers=handlers,
                    max_retries=3,
                    backoff_base_seconds=10,
                    now=t0 + timedelta(seconds=10),
                )
            )
            == "retry"
        )
        # Attempt 3 at t0 + 30s -> retry 3
        assert (
            run_async(
                run_worker_once(
                    db_factory,
                    handlers=handlers,
                    max_retries=3,
                    backoff_base_seconds=10,
                    now=t0 + timedelta(seconds=30),
                )
            )
            == "retry"
        )
        # Attempt 4 at t0 + 70s -> permanently failed
        assert (
            run_async(
                run_worker_once(
                    db_factory,
                    handlers=handlers,
                    max_retries=3,
                    backoff_base_seconds=10,
                    now=t0 + timedelta(seconds=70),
                )
            )
            == "failed"
        )

    async def _get_job(job_id: int) -> Job | None:
        async with db_factory() as db:
            return await db.get(Job, job_id)

    final_job = run_async(_get_job(fail_id))
    assert final_job is not None
    assert final_job.status == "failed"
    assert final_job.attempts == 4
    assert final_job.error is not None and "boom database glitch" in final_job.error

    messages = [record.getMessage() for record in caplog.records]
    assert messages.count("job_retry_scheduled") == 3
    assert "job_failed_permanently" in messages

    # 3. Job exceeding timeout is aborted and retried
    async def _slow_handler(_factory, _job: Job) -> None:
        await asyncio.sleep(0.2)

    async def _seed_slow_job() -> int:
        async with db_factory() as db:
            job = Job(
                type="slow_job",
                dedup_key=None,
                payload={},
                status="pending",
                attempts=0,
                run_at=datetime(2025, 1, 2, 0, 0, tzinfo=UTC),
            )
            db.add(job)
            await db.commit()
            return job.id

    slow_id = run_async(_seed_slow_job())
    slow_outcome = run_async(
        run_worker_once(
            db_factory,
            handlers={**DEFAULT_JOB_HANDLERS, "slow_job": _slow_handler},
            timeout_seconds=0.05,
            max_retries=3,
            backoff_base_seconds=5,
            now=datetime(2025, 1, 2, 1, 0, tzinfo=UTC),
        )
    )
    assert slow_outcome == "retry"
    slow_job = run_async(_get_job(slow_id))
    assert slow_job is not None and slow_job.error is not None and "TimeoutError" in slow_job.error


def test_nightly_scheduler_respects_tehran_hour_and_dedup(
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    create_test_user(db_factory, username="nightly_user", password="password-123")

    async def _run_check() -> tuple[int, int, int]:
        async with db_factory() as db:
            # 01:00 Tehran (= 21:30Z previous UTC day) -> too early
            before = await ensure_nightly_insights_jobs(
                db,
                now=datetime(2025, 10, 9, 21, 30, tzinfo=UTC),
                nightly_hour_tehran=2,
            )
            # 02:05 Tehran (= 22:35Z) -> schedules current + previous period once
            after_1 = await ensure_nightly_insights_jobs(
                db,
                now=datetime(2025, 10, 9, 22, 35, tzinfo=UTC),
                nightly_hour_tehran=2,
            )
            await db.commit()
            # Calling again same day does not duplicate
            after_2 = await ensure_nightly_insights_jobs(
                db,
                now=datetime(2025, 10, 10, 5, 0, tzinfo=UTC),
                nightly_hour_tehran=2,
            )
            return len(before), len(after_1), len(after_2)

    before_cnt, after_1_cnt, after_2_cnt = run_async(_run_check())
    assert before_cnt == 0
    assert after_1_cnt == 2
    assert after_2_cnt == 0
    assert jalali_period_from_utc(datetime(2025, 10, 9, 22, 35, tzinfo=UTC)) == "1404-07"


def test_worker_cli_once(
    db_factory: async_sessionmaker[AsyncSession],
    monkeypatch,
) -> None:
    from app import worker as worker_cli

    user_id = create_test_user(db_factory, username="cli_user", password="password-123").id

    async def _seed() -> int:
        async with db_factory() as db:
            job = await enqueue_recompute_insights(
                db, user_id=user_id, period="1404-07", force=True
            )
            await db.commit()
            return job.id

    job_id = run_async(_seed())
    monkeypatch.setattr(worker_cli, "get_session_factory", lambda: db_factory)

    assert worker_cli.main(["--once"]) == 0

    async def _check() -> str:
        async with db_factory() as db:
            job = await db.get(Job, job_id)
            assert job is not None
            return job.status

    assert run_async(_check()) == "done"
