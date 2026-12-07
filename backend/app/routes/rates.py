import re
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, StrictInt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db import ensure_utc, get_db, utcnow
from app.models.exchange_rate import STARTER_CURRENCIES, ExchangeRate
from app.models.user import User
from app.services.rates import (
    RateProviderRegistry,
    get_rate_provider_registry,
    is_rate_stale,
)

router = APIRouter(prefix="/rates", tags=["rates"])

_ISO_CODE_RE = re.compile(r"^[A-Z]{3}$")
MAX_RATE_X10000 = 1_000_000_000_000_000


class RateSourceOut(BaseModel):
    name: str
    supports_auto_fetch: bool


class ExchangeRateOut(BaseModel):
    id: int
    currency_code: str
    rial_per_unit_x10000: int
    source: str
    updated_at: datetime
    is_stale: bool

    @classmethod
    def from_orm_rate(cls, rate: ExchangeRate) -> "ExchangeRateOut":
        updated = ensure_utc(rate.updated_at)
        return cls(
            id=rate.id,
            currency_code=rate.currency_code,
            rial_per_unit_x10000=rate.rial_per_unit_x10000,
            source=rate.source,
            updated_at=updated,
            is_stale=is_rate_stale(updated),
        )


class RatesListResponse(BaseModel):
    starter_currencies: list[str]
    sources: list[RateSourceOut]
    items: list[ExchangeRateOut]


class UpsertRateRequest(BaseModel):
    rial_per_unit_x10000: Annotated[StrictInt, Field(gt=0, le=MAX_RATE_X10000)]
    source: str = Field(default="manual", min_length=1, max_length=64)


class SyncRatesRequest(BaseModel):
    source: str = Field(min_length=1, max_length=64)
    currency_codes: list[str] | None = None


class DeleteRateResponse(BaseModel):
    status: str
    currency_code: str


def _normalize_currency_code(raw_code: str) -> str:
    code = raw_code.strip().upper()
    if not _ISO_CODE_RE.match(code) or code == "IRR":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Currency code must be a valid 3-letter ISO code other than IRR",
        )
    return code


@router.get("", response_model=RatesListResponse)
async def list_rates(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    registry: Annotated[RateProviderRegistry, Depends(get_rate_provider_registry)],
) -> RatesListResponse:
    """List user exchange rates, starter currencies, and registered rate sources."""
    rows = (
        await db.scalars(
            select(ExchangeRate)
            .where(ExchangeRate.user_id == current_user.id)
            .order_by(ExchangeRate.currency_code.asc())
        )
    ).all()

    return RatesListResponse(
        starter_currencies=list(STARTER_CURRENCIES),
        sources=[RateSourceOut(**src) for src in registry.list_sources()],
        items=[ExchangeRateOut.from_orm_rate(row) for row in rows],
    )


@router.put("/{currency_code}", response_model=ExchangeRateOut)
async def upsert_rate(
    currency_code: str,
    payload: UpsertRateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    registry: Annotated[RateProviderRegistry, Depends(get_rate_provider_registry)],
) -> ExchangeRateOut:
    """Create or update an exchange rate for a currency code."""
    code = _normalize_currency_code(currency_code)
    source = payload.source.strip().lower()
    if registry.get(source) is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unknown rate source '{source}'",
        )

    existing = await db.scalar(
        select(ExchangeRate).where(
            ExchangeRate.user_id == current_user.id,
            ExchangeRate.currency_code == code,
        )
    )
    now = utcnow()
    if existing is None:
        rate = ExchangeRate(
            user_id=current_user.id,
            currency_code=code,
            rial_per_unit_x10000=payload.rial_per_unit_x10000,
            source=source,
            updated_at=now,
        )
        db.add(rate)
    else:
        rate = existing
        rate.rial_per_unit_x10000 = payload.rial_per_unit_x10000
        rate.source = source
        rate.updated_at = now

    await db.commit()
    await db.refresh(rate)
    return ExchangeRateOut.from_orm_rate(rate)


@router.delete("/{currency_code}", response_model=DeleteRateResponse)
async def delete_rate(
    currency_code: str,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> DeleteRateResponse:
    """Delete a saved exchange rate for a currency code."""
    code = _normalize_currency_code(currency_code)
    rate = await db.scalar(
        select(ExchangeRate).where(
            ExchangeRate.user_id == current_user.id,
            ExchangeRate.currency_code == code,
        )
    )
    if rate is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rate not found")
    await db.delete(rate)
    await db.commit()
    return DeleteRateResponse(status="ok", currency_code=code)


@router.post("/sync", response_model=list[ExchangeRateOut])
async def sync_rates(
    payload: SyncRatesRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    registry: Annotated[RateProviderRegistry, Depends(get_rate_provider_registry)],
) -> list[ExchangeRateOut]:
    """Fetch and persist rates from a pluggable auto-fetch provider."""
    source = payload.source.strip().lower()
    provider = registry.get(source)
    if provider is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unknown rate source '{source}'",
        )
    if not provider.supports_auto_fetch:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Source '{source}' does not support auto-fetch",
        )

    codes = (
        [_normalize_currency_code(c) for c in payload.currency_codes]
        if payload.currency_codes
        else list(STARTER_CURRENCIES)
    )
    fetched = await provider.fetch_rates(codes)
    now = utcnow()
    updated_rows: list[ExchangeRate] = []
    for code, rial_x10000 in fetched.items():
        clean_code = _normalize_currency_code(code)
        if rial_x10000 <= 0:
            continue
        existing = await db.scalar(
            select(ExchangeRate).where(
                ExchangeRate.user_id == current_user.id,
                ExchangeRate.currency_code == clean_code,
            )
        )
        if existing is None:
            row = ExchangeRate(
                user_id=current_user.id,
                currency_code=clean_code,
                rial_per_unit_x10000=rial_x10000,
                source=source,
                updated_at=now,
            )
            db.add(row)
            updated_rows.append(row)
        else:
            existing.rial_per_unit_x10000 = rial_x10000
            existing.source = source
            existing.updated_at = now
            updated_rows.append(existing)

    await db.commit()
    for row in updated_rows:
        await db.refresh(row)
    return [ExchangeRateOut.from_orm_rate(row) for row in updated_rows]
