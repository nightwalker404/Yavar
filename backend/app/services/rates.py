from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Protocol

from app.db import ensure_utc, utcnow

STALE_RATE_DAYS = 7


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
_registry.register(ManualRateProvider())


def get_rate_provider_registry() -> RateProviderRegistry:
    """Return the global exchange-rate provider registry."""
    return _registry


def is_rate_stale(updated_at: datetime, now: datetime | None = None) -> bool:
    """Return True if an exchange rate is older than 7 days."""
    current = now if now is not None else utcnow()
    return (ensure_utc(current) - ensure_utc(updated_at)) > timedelta(days=STALE_RATE_DAYS)
