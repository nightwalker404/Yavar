from collections.abc import Callable, Sequence
from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any, Protocol

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import ensure_utc, utcnow
from app.models.exchange_rate import STARTER_CURRENCIES, ExchangeRate

STALE_RATE_DAYS = 7
_SCALE_DECIMAL = Decimal("10000")
_USER_AGENT = "Yavar/1.0 (+https://github.com/nightwalker404/Yavar)"


class RateSyncError(Exception):
    """Raised when an external rate provider fails to fetch or parse live rates."""


class RateProvider(Protocol):
    """Pluggable exchange-rate source interface for manual or automated feeds."""

    source_name: str
    supports_auto_fetch: bool

    async def fetch_rates(self, codes: Sequence[str]) -> dict[str, int]:
        """Return mapping of ISO currency code -> rial_per_unit * 10,000."""
        ...


class ManualRateProvider:
    source_name = "manual"
    supports_auto_fetch = False

    async def fetch_rates(self, codes: Sequence[str]) -> dict[str, int]:
        return {}


def _to_positive_decimal(raw: Any) -> Decimal | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        dec = Decimal(str(raw))
    except (InvalidOperation, ValueError):
        return None
    if not dec.is_finite() or dec <= 0:
        return None
    return dec


def _compute_scaled_rates(
    codes: Sequence[str],
    usd_to_irr: Decimal,
    usd_cross: dict[str, Decimal],
) -> dict[str, int]:
    """Compute rial_per_unit * 10,000 for each requested ISO currency code."""
    results: dict[str, int] = {}
    for raw_code in codes:
        code = raw_code.strip().upper()
        if not code or code == "IRR":
            continue
        if code == "USD":
            rial_per_unit = usd_to_irr
        else:
            cross = usd_cross.get(code)
            if cross is None or cross <= 0:
                continue
            rial_per_unit = usd_to_irr / cross

        scaled = int((rial_per_unit * _SCALE_DECIMAL).to_integral_value(rounding=ROUND_HALF_UP))
        if scaled > 0:
            results[code] = scaled
    return results


async def _fetch_json(client: httpx.AsyncClient, url: str) -> Any:
    try:
        resp = await client.get(url, headers={"User-Agent": _USER_AGENT})
        resp.raise_for_status()
        return resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise RateSyncError(f"Failed to fetch exchange rates from {url}: {exc}") from exc


async def _fetch_usd_cross_rates(client: httpx.AsyncClient) -> dict[str, Decimal]:
    """Fetch USD-based FX rates with primary/fallback public APIs."""
    settings = get_settings()
    errors: list[str] = []

    try:
        data = await _fetch_json(client, settings.fx_open_er_api_url)
        raw_rates = data.get("rates") if isinstance(data, dict) else None
        if isinstance(raw_rates, dict):
            parsed: dict[str, Decimal] = {}
            for key, val in raw_rates.items():
                dec = _to_positive_decimal(val)
                if dec is not None:
                    parsed[str(key).upper()] = dec
            if parsed.get("EUR") and parsed.get("GBP"):
                parsed.setdefault("USD", Decimal("1"))
                return parsed
        errors.append("open.er-api payload missing rates")
    except RateSyncError as exc:
        errors.append(str(exc))

    try:
        data = await _fetch_json(client, settings.fx_fallback_api_url)
        raw_usd = data.get("usd") if isinstance(data, dict) else None
        if isinstance(raw_usd, dict):
            parsed = {}
            for key, val in raw_usd.items():
                dec = _to_positive_decimal(val)
                if dec is not None:
                    parsed[str(key).upper()] = dec
            if parsed.get("EUR") and parsed.get("GBP"):
                parsed.setdefault("USD", Decimal("1"))
                return parsed
        errors.append("fallback currency-api payload missing usd rates")
    except RateSyncError as exc:
        errors.append(str(exc))

    raise RateSyncError("; ".join(errors))


async def _fetch_wallex_usd_rial(client: httpx.AsyncClient) -> Decimal:
    """Fetch open-market USD rate in Rial from Wallex USDTTMN market."""
    settings = get_settings()
    data = await _fetch_json(client, settings.fx_wallex_markets_url)
    symbols = data.get("result", {}).get("symbols", {}) if isinstance(data, dict) else {}
    usdt_tmn = symbols.get("USDTTMN", {}) if isinstance(symbols, dict) else {}
    last_price = usdt_tmn.get("stats", {}).get("lastPrice") if isinstance(usdt_tmn, dict) else None
    tmn = _to_positive_decimal(last_price)
    if tmn is None:
        raise RateSyncError("Wallex USDTTMN price missing or invalid")
    return tmn * Decimal("10")


def _default_client_factory() -> httpx.AsyncClient:
    timeout = get_settings().fx_http_timeout_seconds
    return httpx.AsyncClient(timeout=timeout, follow_redirects=True)


class OpenMarketRateProvider:
    """Fetches Iranian open-market Rial rates via Wallex USDTTMN + global USD cross-rates."""

    source_name = "market_ir"
    supports_auto_fetch = True

    def __init__(
        self,
        client_factory: Callable[[], httpx.AsyncClient] = _default_client_factory,
    ) -> None:
        self._client_factory = client_factory

    async def fetch_rates(self, codes: Sequence[str]) -> dict[str, int]:
        async with self._client_factory() as client:
            usd_to_irr = await _fetch_wallex_usd_rial(client)
            usd_cross = await _fetch_usd_cross_rates(client)
        rates = _compute_scaled_rates(codes, usd_to_irr, usd_cross)
        if not rates:
            raise RateSyncError("No matching currency rates returned by market_ir")
        return rates


class ExchangeRateApiProvider:
    """Fetches FX rates directly from public USD FX feeds (official/international IRR rate)."""

    source_name = "er_api"
    supports_auto_fetch = True

    def __init__(
        self,
        client_factory: Callable[[], httpx.AsyncClient] = _default_client_factory,
    ) -> None:
        self._client_factory = client_factory

    async def fetch_rates(self, codes: Sequence[str]) -> dict[str, int]:
        async with self._client_factory() as client:
            usd_cross = await _fetch_usd_cross_rates(client)
        usd_to_irr = usd_cross.get("IRR")
        if usd_to_irr is None or usd_to_irr <= 0:
            raise RateSyncError("IRR rate missing from ExchangeRate API feed")
        rates = _compute_scaled_rates(codes, usd_to_irr, usd_cross)
        if not rates:
            raise RateSyncError("No matching currency rates returned by er_api")
        return rates


class RateProviderRegistry:
    """Registry of available exchange-rate providers."""

    def __init__(self) -> None:
        self._providers: dict[str, RateProvider] = {}

    def register(self, provider: RateProvider) -> None:
        self._providers[provider.source_name] = provider

    def get(self, source_name: str) -> RateProvider | None:
        return self._providers.get(source_name)

    def list_sources(self) -> list[dict[str, object]]:
        return [
            {
                "name": p.source_name,
                "supports_auto_fetch": p.supports_auto_fetch,
            }
            for p in self._providers.values()
        ]


_registry = RateProviderRegistry()
_registry.register(OpenMarketRateProvider())
_registry.register(ExchangeRateApiProvider())
_registry.register(ManualRateProvider())


def get_rate_provider_registry() -> RateProviderRegistry:
    """Return the global exchange-rate provider registry."""
    return _registry


def is_rate_stale(updated_at: datetime, now: datetime | None = None) -> bool:
    """Return True if an exchange rate is older than 7 days."""
    current = now if now is not None else utcnow()
    return (ensure_utc(current) - ensure_utc(updated_at)) > timedelta(days=STALE_RATE_DAYS)


async def upsert_rates_for_user(
    db: AsyncSession,
    *,
    user_id: int,
    rates_x10000: dict[str, int],
    source: str,
    now: datetime | None = None,
) -> list[ExchangeRate]:
    """Insert or update exchange_rates rows for a user cleanly."""
    ref_now = ensure_utc(now) if now is not None else utcnow()
    updated_rows: list[ExchangeRate] = []
    for raw_code, rial_x10000 in rates_x10000.items():
        clean_code = raw_code.strip().upper()
        if not clean_code or clean_code == "IRR" or rial_x10000 <= 0:
            continue
        existing = await db.scalar(
            select(ExchangeRate).where(
                ExchangeRate.user_id == user_id,
                ExchangeRate.currency_code == clean_code,
            )
        )
        if existing is None:
            row = ExchangeRate(
                user_id=user_id,
                currency_code=clean_code,
                rial_per_unit_x10000=rial_x10000,
                source=source,
                updated_at=ref_now,
            )
            db.add(row)
            updated_rows.append(row)
        else:
            existing.rial_per_unit_x10000 = rial_x10000
            existing.source = source
            existing.updated_at = ref_now
            updated_rows.append(existing)
    await db.flush()
    return updated_rows


async def sync_user_rates_from_provider(
    db: AsyncSession,
    *,
    user_id: int,
    provider: RateProvider,
    codes: Sequence[str] | None = None,
    now: datetime | None = None,
) -> list[ExchangeRate]:
    """Fetch rates from an auto-fetch provider and persist them for user_id."""
    if not provider.supports_auto_fetch:
        raise RateSyncError(f"Source '{provider.source_name}' does not support auto-fetch")
    target_codes = list(codes) if codes else list(STARTER_CURRENCIES)
    fetched = await provider.fetch_rates(target_codes)
    return await upsert_rates_for_user(
        db,
        user_id=user_id,
        rates_x10000=fetched,
        source=provider.source_name,
        now=now,
    )
