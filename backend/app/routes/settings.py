import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.db import get_db, utcnow
from app.models.setting import UserSetting
from app.models.user import User

router = APIRouter(prefix="/settings", tags=["settings"])

_ISO_CODE_RE = re.compile(r"^[A-Z]{3}$")


class SettingsOut(BaseModel):
    display_currency: str


class SettingsUpdateRequest(BaseModel):
    display_currency: str = Field(min_length=3, max_length=8)


def _normalize_display_currency(raw: str) -> str:
    clean = raw.strip().upper()
    if clean in {"TOMAN", "IRR"}:
        return clean
    if _ISO_CODE_RE.match(clean):
        return clean
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail="display_currency must be TOMAN, IRR, or a 3-letter ISO currency code",
    )


@router.get("", response_model=SettingsOut)
async def get_settings_route(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> SettingsOut:
    """Return user display settings, defaulting to TOMAN."""
    row = await db.get(UserSetting, current_user.id)
    return SettingsOut(display_currency=row.display_currency if row else "TOMAN")


@router.patch("", response_model=SettingsOut)
async def update_settings_route(
    payload: SettingsUpdateRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> SettingsOut:
    """Update the user's preferred display currency."""
    currency = _normalize_display_currency(payload.display_currency)
    now = utcnow()
    row = await db.get(UserSetting, current_user.id)
    if row is None:
        row = UserSetting(user_id=current_user.id, display_currency=currency, updated_at=now)
        db.add(row)
    else:
        row.display_currency = currency
        row.updated_at = now
    await db.commit()
    return SettingsOut(display_currency=row.display_currency)
