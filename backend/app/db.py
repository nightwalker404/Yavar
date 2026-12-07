from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import event
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import NullPool, StaticPool

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def utcnow() -> datetime:
    """Return the current UTC datetime."""
    return datetime.now(UTC)


def ensure_utc(dt: datetime) -> datetime:
    """Normalize naive datetimes as UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def create_async_app_engine(
    database_url: str,
    *,
    use_null_pool: bool = False,
) -> AsyncEngine:
    """Create an async SQLAlchemy 2.0 engine for PostgreSQL (asyncpg) or SQLite (aiosqlite)."""
    url = make_url(database_url)
    kwargs: dict[str, Any] = {}

    if url.drivername.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
        is_memory = not url.database or url.database == ":memory:"
        if is_memory:
            kwargs["poolclass"] = StaticPool
        else:
            if use_null_pool:
                kwargs["poolclass"] = NullPool
            Path(url.database).parent.mkdir(parents=True, exist_ok=True)
    else:
        if use_null_pool:
            kwargs["poolclass"] = NullPool
        else:
            kwargs["pool_pre_ping"] = True

    engine = create_async_engine(database_url, **kwargs)

    if url.drivername.startswith("sqlite"):

        @event.listens_for(engine.sync_engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.close()

    return engine


_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def get_engine() -> AsyncEngine:
    """Return the singleton async application database engine."""
    global _engine
    if _engine is None:
        _engine = create_async_app_engine(get_settings().database_url)
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Return the singleton async SQLAlchemy session factory."""
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(
            bind=get_engine(),
            autoflush=False,
            expire_on_commit=False,
        )
    return _session_factory


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Yield a request-scoped async database session."""
    async with get_session_factory()() as db:
        yield db
