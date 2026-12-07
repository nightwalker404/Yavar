import asyncio
import os
from collections.abc import AsyncGenerator, Coroutine, Generator
from pathlib import Path
from typing import Any, TypeVar

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from alembic import command
from app.auth.passwords import hash_password
from app.auth.rate_limit import LoginRateLimiter, get_login_rate_limiter
from app.db import create_async_app_engine, get_db
from app.models.user import User

T = TypeVar("T")

DEFAULT_TEST_PG_URL = "postgresql+asyncpg://yavar:yavar@127.0.0.1:5433/yavar_test"


def get_test_database_url() -> str:
    return os.getenv("TEST_DATABASE_URL", DEFAULT_TEST_PG_URL)


def run_async(coro: Coroutine[Any, Any, T]) -> T:
    """Run an async coroutine from synchronous pytest code."""
    return asyncio.run(coro)


class FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture(scope="session")
def test_db_url() -> str:
    url = get_test_database_url()
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(alembic_cfg, "head")
    return url


@pytest.fixture
def async_engine(test_db_url: str) -> Generator[AsyncEngine, None, None]:
    engine = create_async_app_engine(test_db_url, use_null_pool=True)

    async def _truncate() -> None:
        async with engine.begin() as conn:
            await conn.execute(
                text(
                    "TRUNCATE TABLE ai_advices, insights, jobs, transaction_tags, transactions, "
                    "debts, tags, exchange_rates, settings, sessions, users "
                    "RESTART IDENTITY CASCADE"
                )
            )

    run_async(_truncate())
    try:
        yield engine
    finally:
        run_async(engine.dispose())


@pytest.fixture
def db_factory(async_engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(
        bind=async_engine,
        autoflush=False,
        expire_on_commit=False,
    )


@pytest.fixture
def fake_clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def rate_limiter(fake_clock: FakeClock) -> LoginRateLimiter:
    return LoginRateLimiter(max_attempts=5, window_seconds=600, clock=fake_clock)


@pytest.fixture
def client(
    db_factory: async_sessionmaker[AsyncSession],
    rate_limiter: LoginRateLimiter,
) -> Generator[TestClient, None, None]:
    from app.main import create_app

    app = create_app()

    async def _override_db() -> AsyncGenerator[AsyncSession, None]:
        async with db_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_login_rate_limiter] = lambda: rate_limiter

    with TestClient(app) as test_client:
        yield test_client


def create_test_user(
    db_factory: async_sessionmaker[AsyncSession],
    username: str = "ali",
    password: str = "secret-pass-123",
) -> User:
    async def _create() -> User:
        async with db_factory() as db:
            user = User(username=username, password_hash=hash_password(password))
            db.add(user)
            await db.commit()
            await db.refresh(user)
            return user

    return run_async(_create())
