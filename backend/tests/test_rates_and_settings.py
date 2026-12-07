from datetime import UTC, datetime, timedelta

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db import utcnow
from app.models.exchange_rate import STARTER_CURRENCIES, ExchangeRate
from app.services.jobs import ensure_nightly_rate_sync_jobs, run_worker_once
from app.services.rates import (
    ExchangeRateApiProvider,
    OpenMarketRateProvider,
    RateProviderRegistry,
    get_rate_provider_registry,
)
from tests.conftest import create_test_user, run_async

CSRF = {"X-Requested-With": "XMLHttpRequest"}


def _login(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
    username: str = "ali",
) -> None:
    create_test_user(db_factory, username=username, password="password-123")
    res = client.post(
        "/auth/login",
        headers=CSRF,
        json={"username": username, "password": "password-123"},
    )
    assert res.status_code == 200


def test_settings_and_rates_require_auth(client: TestClient) -> None:
    assert client.get("/settings").status_code == 401
    assert client.get("/rates").status_code == 401


def test_display_currency_settings_crud(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory)

    initial = client.get("/settings")
    assert initial.status_code == 200
    assert initial.json() == {"display_currency": "TOMAN"}

    updated = client.patch("/settings", headers=CSRF, json={"display_currency": "usd"})
    assert updated.status_code == 200
    assert updated.json() == {"display_currency": "USD"}

    irr = client.patch("/settings", headers=CSRF, json={"display_currency": "IRR"})
    assert irr.status_code == 200
    assert irr.json() == {"display_currency": "IRR"}

    invalid = client.patch("/settings", headers=CSRF, json={"display_currency": "EURO"})
    assert invalid.status_code == 422


def test_rates_upsert_staleness_and_pluggable_provider(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory)

    listed = client.get("/rates")
    assert listed.status_code == 200
    body = listed.json()
    assert body["starter_currencies"] == list(STARTER_CURRENCIES)
    assert body["sources"] == [
        {"name": "market_ir", "supports_auto_fetch": True},
        {"name": "er_api", "supports_auto_fetch": True},
        {"name": "manual", "supports_auto_fetch": False},
    ]
    assert body["items"] == []

    # 1 USD = 700,000 Rial -> scaled x10,000 = 7,000,000,000
    put_res = client.put(
        "/rates/usd",
        headers=CSRF,
        json={"rial_per_unit_x10000": 7_000_000_000, "source": "manual"},
    )
    assert put_res.status_code == 200
    rate = put_res.json()
    assert rate["currency_code"] == "USD"
    assert rate["rial_per_unit_x10000"] == 7_000_000_000
    assert rate["is_stale"] is False

    # Reject IRR override and unknown sources
    assert (
        client.put(
            "/rates/IRR",
            headers=CSRF,
            json={"rial_per_unit_x10000": 10_000},
        ).status_code
        == 422
    )
    assert (
        client.put(
            "/rates/EUR",
            headers=CSRF,
            json={"rial_per_unit_x10000": 7_500_000_000, "source": "unknown"},
        ).status_code
        == 422
    )

    # Mark rate older than 7 days -> is_stale becomes True
    async def _make_stale() -> None:
        async with db_factory() as db:
            row = await db.scalar(select(ExchangeRate).where(ExchangeRate.currency_code == "USD"))
            assert row is not None
            row.updated_at = utcnow() - timedelta(days=8)
            await db.commit()

    run_async(_make_stale())
    after_stale = client.get("/rates").json()
    assert after_stale["items"][0]["is_stale"] is True

    # Manual provider rejects auto-sync; custom pluggable provider works
    assert client.post("/rates/sync", headers=CSRF, json={"source": "manual"}).status_code == 400

    class MockAutoProvider:
        source_name = "mock-feed"
        supports_auto_fetch = True

        async def fetch_rates(self, codes):
            return {"JPY": 46_500_000} if "JPY" in codes else {}

    custom_registry = RateProviderRegistry()
    custom_registry.register(MockAutoProvider())
    client.app.dependency_overrides[get_rate_provider_registry] = lambda: custom_registry

    sync_res = client.post(
        "/rates/sync",
        headers=CSRF,
        json={"source": "mock-feed", "currency_codes": ["JPY"]},
    )
    assert sync_res.status_code == 200
    assert sync_res.json()[0]["currency_code"] == "JPY"
    assert sync_res.json()[0]["rial_per_unit_x10000"] == 46_500_000

    # Delete rate
    assert client.delete("/rates/USD", headers=CSRF).status_code == 200
    assert client.delete("/rates/USD", headers=CSRF).status_code == 404


def test_open_market_and_er_api_providers_with_fallback_and_worker_sync(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    user_id = create_test_user(db_factory, username="fx_user", password="password-123").id
    assert (
        client.post(
            "/auth/login",
            headers=CSRF,
            json={"username": "fx_user", "password": "password-123"},
        ).status_code
        == 200
    )

    def _mock_transport(fail_primary_er: bool = False, fail_wallex: bool = False):
        def _handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if "wallex.ir" in url:
                if fail_wallex:
                    return httpx.Response(503, json={"error": "down"})
                return httpx.Response(
                    200,
                    json={
                        "result": {
                            "symbols": {
                                "USDTTMN": {"stats": {"lastPrice": "300000"}},
                            }
                        }
                    },
                )
            if "open.er-api.com" in url:
                if fail_primary_er:
                    return httpx.Response(502, text="bad gateway")
                return httpx.Response(
                    200,
                    json={
                        "rates": {
                            "USD": 1,
                            "EUR": 0.8,
                            "GBP": 0.75,
                            "JPY": 150,
                            "IRR": 1700000,
                        }
                    },
                )
            if "currency-api" in url:
                return httpx.Response(
                    200,
                    json={
                        "usd": {
                            "usd": 1,
                            "eur": 0.9,
                            "gbp": 0.8,
                            "irr": 1900000,
                        }
                    },
                )
            return httpx.Response(404)

        return httpx.MockTransport(_handler)

    market_provider = OpenMarketRateProvider(
        client_factory=lambda: httpx.AsyncClient(transport=_mock_transport())
    )
    market_rates = run_async(market_provider.fetch_rates(["USD", "EUR", "JPY"]))
    # Wallex 300,000 TMN = 3,000,000 IRR -> *10,000 = 30,000,000,000
    assert market_rates["USD"] == 30_000_000_000
    # EUR cross 0.8 -> 3,000,000 / 0.8 = 3,750,000 IRR -> *10,000 = 37,500,000,000
    assert market_rates["EUR"] == 37_500_000_000
    # JPY cross 150 -> 3,000,000 / 150 = 20,000 IRR -> *10,000 = 200,000,000
    assert market_rates["JPY"] == 200_000_000

    # Primary ER-API failure cleanly falls back to jsDelivr currency-api
    er_fallback_provider = ExchangeRateApiProvider(
        client_factory=lambda: httpx.AsyncClient(transport=_mock_transport(fail_primary_er=True))
    )
    er_rates = run_async(er_fallback_provider.fetch_rates(["USD", "EUR"]))
    assert er_rates["USD"] == 19_000_000_000

    # Failing upstream returns 502 Bad Gateway cleanly on /rates/sync
    failing_registry = RateProviderRegistry()
    failing_registry.register(
        OpenMarketRateProvider(
            client_factory=lambda: httpx.AsyncClient(transport=_mock_transport(fail_wallex=True))
        )
    )
    client.app.dependency_overrides[get_rate_provider_registry] = lambda: failing_registry
    err_res = client.post("/rates/sync", headers=CSRF, json={"source": "market_ir"})
    assert err_res.status_code == 502

    # Worker schedules and executes sync_rates job using default_rate_source
    working_registry = RateProviderRegistry()
    working_registry.register(market_provider)
    import app.services.jobs as jobs_mod

    original_get_reg = jobs_mod.get_rate_provider_registry
    jobs_mod.get_rate_provider_registry = lambda: working_registry
    try:

        async def _schedule_and_run() -> None:
            async with db_factory() as db:
                jobs = await ensure_nightly_rate_sync_jobs(
                    db,
                    now=datetime(2025, 10, 10, 5, 0, tzinfo=UTC),
                    nightly_hour_tehran=2,
                    source="market_ir",
                )
                assert len(jobs) == 1
                await db.commit()
            outcome = await run_worker_once(db_factory)
            assert outcome == "done"

        run_async(_schedule_and_run())
    finally:
        jobs_mod.get_rate_provider_registry = original_get_reg

    async def _verify_saved() -> list[ExchangeRate]:
        async with db_factory() as db:
            return list(
                (
                    await db.scalars(
                        select(ExchangeRate)
                        .where(ExchangeRate.user_id == user_id)
                        .order_by(ExchangeRate.currency_code.asc())
                    )
                ).all()
            )

    saved = run_async(_verify_saved())
    assert {r.currency_code for r in saved} == {"EUR", "GBP", "JPY", "USD"}
    assert all(r.source == "market_ir" for r in saved)
