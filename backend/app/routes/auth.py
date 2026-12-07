from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.passwords import (
    get_dummy_password_hash_async,
    verify_password_async,
)
from app.auth.rate_limit import LoginRateLimiter, get_login_rate_limiter
from app.auth.sessions import create_session, delete_session_by_token
from app.config import get_settings
from app.db import get_db
from app.models.user import User

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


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
