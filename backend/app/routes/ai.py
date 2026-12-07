from collections.abc import Callable
from datetime import datetime
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.config import get_settings
from app.db import ensure_utc, get_db, utcnow
from app.models.ai_advice import AiAdvice
from app.models.setting import UserSetting
from app.models.user import User
from app.services.ai_advisor import (
    AiProviderError,
    fetch_available_models,
    generate_friend_advice,
    mask_api_key,
    normalize_ai_base_url,
)
from app.services.ai_context import build_ai_report_context
from app.services.dates import format_jalali_period, jalali_period_from_utc, parse_jalali_period

router = APIRouter(prefix="/ai", tags=["ai"])


def get_ai_http_client_factory() -> Callable[[], httpx.AsyncClient]:
    """Dependency returning httpx.AsyncClient factory (overridable in tests)."""
    timeout = get_settings().ai_http_timeout_seconds
    return lambda: httpx.AsyncClient(timeout=timeout, follow_redirects=True)


class AiSettingsOut(BaseModel):
    base_url: str | None
    model: str | None
    has_api_key: bool
    api_key_preview: str | None
    is_configured: bool


class AiSettingsUpdateRequest(BaseModel):
    base_url: str | None = Field(default=None, max_length=500)
    api_key: str | None = Field(default=None, max_length=500)
    model: str | None = Field(default=None, max_length=120)
    clear_api_key: bool = False


class AiModelsResponse(BaseModel):
    models: list[str]


class AiAdviceOut(BaseModel):
    id: int
    period: str
    model: str
    advice_text: str
    created_at: datetime

    @classmethod
    def from_orm_advice(cls, row: AiAdvice) -> "AiAdviceOut":
        return cls(
            id=row.id,
            period=row.period,
            model=row.model,
            advice_text=row.advice_text,
            created_at=ensure_utc(row.created_at),
        )


class AiAdviceResponse(BaseModel):
    period: str
    is_configured: bool
    advice: AiAdviceOut | None
    report_context: dict[str, Any]


class GenerateAdviceRequest(BaseModel):
    period: str | None = Field(default=None, max_length=16)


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


def _build_ai_settings_out(row: UserSetting | None) -> AiSettingsOut:
    base_url = row.ai_base_url if row else None
    has_key = bool(row and row.ai_api_key)
    return AiSettingsOut(
        base_url=base_url,
        model=row.ai_model if row else None,
        has_api_key=has_key,
        api_key_preview=mask_api_key(row.ai_api_key if row else None),
        is_configured=bool(base_url and has_key),
    )


@router.get("/settings", response_model=AiSettingsOut)
async def get_ai_settings(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AiSettingsOut:
    """Return user's OpenAI-compatible AI configuration with masked API key."""
    row = await db.get(UserSetting, current_user.id)
    return _build_ai_settings_out(row)


@router.put("/settings", response_model=AiSettingsOut)
async def update_ai_settings(
    payload: AiSettingsUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AiSettingsOut:
    """Update user's OpenAI-compatible Base URL, API key, and optional model."""
    now = utcnow()
    row = await db.get(UserSetting, current_user.id)
    if row is None:
        row = UserSetting(user_id=current_user.id, display_currency="TOMAN", updated_at=now)
        db.add(row)

    if "base_url" in payload.model_fields_set:
        try:
            row.ai_base_url = normalize_ai_base_url(payload.base_url)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=str(exc),
            ) from exc

    if payload.clear_api_key:
        row.ai_api_key = None
    elif payload.api_key is not None and payload.api_key.strip():
        row.ai_api_key = payload.api_key.strip()

    if "model" in payload.model_fields_set:
        clean_model = (payload.model or "").strip()
        row.ai_model = clean_model or None

    row.updated_at = now
    await db.commit()
    await db.refresh(row)
    return _build_ai_settings_out(row)


@router.get("/models", response_model=AiModelsResponse)
async def list_ai_models(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    client_factory: Annotated[Callable[[], httpx.AsyncClient], Depends(get_ai_http_client_factory)],
) -> AiModelsResponse:
    """List available models from the user's configured OpenAI-compatible endpoint."""
    row = await db.get(UserSetting, current_user.id)
    if row is None or not row.ai_base_url or not row.ai_api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please configure AI Base URL and API key first",
        )
    try:
        models = await fetch_available_models(
            row.ai_base_url,
            row.ai_api_key,
            client_factory=client_factory,
        )
    except AiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    return AiModelsResponse(models=models)


@router.get("/advice", response_model=AiAdviceResponse)
async def get_ai_advice(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    period: Annotated[str | None, Query(max_length=16)] = None,
) -> AiAdviceResponse:
    """Return latest stored AI friend advice and the live AI-ready report context."""
    canonical_period = _resolve_period(period)
    setting = await db.get(UserSetting, current_user.id)
    is_configured = bool(setting and setting.ai_base_url and setting.ai_api_key)

    existing = await db.scalar(
        select(AiAdvice).where(
            AiAdvice.user_id == current_user.id,
            AiAdvice.period == canonical_period,
        )
    )
    report_context = await build_ai_report_context(
        db,
        current_user.id,
        period=canonical_period,
    )
    return AiAdviceResponse(
        period=canonical_period,
        is_configured=is_configured,
        advice=AiAdviceOut.from_orm_advice(existing) if existing is not None else None,
        report_context=report_context,
    )


@router.post("/advice", response_model=AiAdviceResponse)
async def create_ai_advice(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    client_factory: Annotated[Callable[[], httpx.AsyncClient], Depends(get_ai_http_client_factory)],
    payload: GenerateAdviceRequest | None = None,
) -> AiAdviceResponse:
    """Generate fresh warm friend advice using the configured OpenAI-compatible AI model."""
    canonical_period = _resolve_period(payload.period if payload is not None else None)
    setting = await db.get(UserSetting, current_user.id)
    if setting is None or not setting.ai_base_url or not setting.ai_api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please configure AI Base URL and API key first",
        )

    report_context = await build_ai_report_context(
        db,
        current_user.id,
        period=canonical_period,
    )
    try:
        advice_text, used_model = await generate_friend_advice(
            base_url=setting.ai_base_url,
            api_key=setting.ai_api_key,
            model=setting.ai_model,
            context=report_context,
            client_factory=client_factory,
        )
    except AiProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    now = utcnow()
    existing = await db.scalar(
        select(AiAdvice).where(
            AiAdvice.user_id == current_user.id,
            AiAdvice.period == canonical_period,
        )
    )
    if existing is None:
        row = AiAdvice(
            user_id=current_user.id,
            period=canonical_period,
            model=used_model,
            context_json=report_context,
            advice_text=advice_text,
            created_at=now,
        )
        db.add(row)
    else:
        row = existing
        row.model = used_model
        row.context_json = report_context
        row.advice_text = advice_text
        row.created_at = now

    await db.commit()
    await db.refresh(row)

    return AiAdviceResponse(
        period=canonical_period,
        is_configured=True,
        advice=AiAdviceOut.from_orm_advice(row),
        report_context=report_context,
    )
