from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.passwords import (
    get_dummy_password_hash_async,
    hash_password_async,
    verify_password_async,
)
from app.auth.rate_limit import LoginRateLimiter, get_login_rate_limiter
from app.auth.sessions import create_session, delete_session_by_token
from app.config import Settings, get_settings
from app.db import get_db, utcnow
from app.models.tag import TAG_PALETTE, Tag
from app.models.user import User

router = APIRouter(prefix="/auth", tags=["auth"])

_REGISTER_LIMIT_KEY = "__register__"
_STARTER_TAGS: tuple[tuple[str, str], ...] = (
    ("غذا", TAG_PALETTE[0]),
    ("رفت‌وآمد", TAG_PALETTE[1]),
    ("خرید", TAG_PALETTE[2]),
    ("کافه", TAG_PALETTE[3]),
    ("حقوق", TAG_PALETTE[4]),
)


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class RegisterRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=6, max_length=256)


class UserOut(BaseModel):
    id: int
    username: str


class LoginResponse(BaseModel):
    user: UserOut


class StatusResponse(BaseModel):
    status: str


def _get_client_ip(request: Request) -> str:
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


async def _issue_session_cookie(
    response: Response,
    db: AsyncSession,
    user: User,
    settings: Settings,
) -> None:
    raw_token, _ = await create_session(db, user.id, ttl_days=settings.session_ttl_days)
    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_token,
        max_age=settings.session_ttl_days * 86400,
        httponly=True,
        samesite="lax",
        secure=settings.is_production,
        path="/",
    )


def _seed_starter_tags(db: AsyncSession, user_id: int) -> None:
    now = utcnow()
    for name, color in _STARTER_TAGS:
        db.add(
            Tag(
                user_id=user_id,
                name=name,
                color=color,
                is_archived=False,
                created_at=now,
            )
        )


@router.post("/register", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    rate_limiter: Annotated[LoginRateLimiter, Depends(get_login_rate_limiter)],
) -> LoginResponse:
    """Create a new user account, seed starter tags, and issue an httpOnly session cookie."""
    settings = get_settings()
    if not settings.allow_registration:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Registration is disabled",
        )

    client_ip = _get_client_ip(request)
    retry_after = rate_limiter.check(client_ip, _REGISTER_LIMIT_KEY)
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many registration attempts. Try again later.",
            headers={"Retry-After": str(retry_after)},
        )

    clean_username = payload.username.strip()
    if len(clean_username) < 3 or any(ch.isspace() for ch in clean_username):
        rate_limiter.record_failure(client_ip, _REGISTER_LIMIT_KEY)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Username must be at least 3 characters without spaces",
        )

    existing = await db.scalar(
        select(User).where(func.lower(User.username) == clean_username.lower())
    )
    if existing is not None:
        rate_limiter.record_failure(client_ip, _REGISTER_LIMIT_KEY)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username already exists",
        )

    password_hash = await hash_password_async(payload.password)
    user = User(username=clean_username, password_hash=password_hash)
    db.add(user)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        rate_limiter.record_failure(client_ip, _REGISTER_LIMIT_KEY)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username already exists",
        ) from exc

    _seed_starter_tags(db, user.id)
    await db.commit()
    await db.refresh(user)
    rate_limiter.record_failure(client_ip, _REGISTER_LIMIT_KEY)
    await _issue_session_cookie(response, db, user, settings)
    return LoginResponse(user=UserOut(id=user.id, username=user.username))


@router.post("/login", response_model=LoginResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    rate_limiter: Annotated[LoginRateLimiter, Depends(get_login_rate_limiter)],
) -> LoginResponse:
    """Authenticate a user and issue an httpOnly session cookie."""
    settings = get_settings()
    username = payload.username.strip()
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    client_ip = _get_client_ip(request)
    retry_after = rate_limiter.check(client_ip, username)
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Try again later.",
            headers={"Retry-After": str(retry_after)},
        )

    user = await db.scalar(select(User).where(User.username == username))
    if user is None:
        dummy_hash = await get_dummy_password_hash_async()
        await verify_password_async(payload.password, dummy_hash)
        rate_limiter.record_failure(client_ip, username)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    if not await verify_password_async(payload.password, user.password_hash):
        rate_limiter.record_failure(client_ip, username)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    rate_limiter.reset(client_ip, username)
    await _issue_session_cookie(response, db, user, settings)
    return LoginResponse(user=UserOut(id=user.id, username=user.username))


@router.post("/logout", response_model=StatusResponse)
async def logout(
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> StatusResponse:
    """Invalidate the current session and clear the session cookie."""
    settings = get_settings()
    token = request.cookies.get(settings.session_cookie_name)
    if token:
        await delete_session_by_token(db, token)
    response.delete_cookie(
        key=settings.session_cookie_name,
        httponly=True,
        samesite="lax",
        secure=settings.is_production,
        path="/",
    )
    return StatusResponse(status="ok")


@router.get("/me", response_model=UserOut)
async def me(current_user: Annotated[User, Depends(get_current_user)]) -> UserOut:
    """Return the currently authenticated user."""
    return UserOut(id=current_user.id, username=current_user.username)
