from sqlalchemy import inspect, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app import create_user as create_user_cli
from app.models.user import User
from tests.conftest import run_async


def test_alembic_schema_on_postgresql(async_engine: AsyncEngine) -> None:
    async def _inspect() -> tuple[set[str], set[str]]:
        async with async_engine.connect() as conn:

            def _get_schema(sync_conn):
                inspector = inspect(sync_conn)
                tables = set(inspector.get_table_names())
                tx_cols = {col["name"] for col in inspector.get_columns("transactions")}
                return tables, tx_cols

            return await conn.run_sync(_get_schema)

    tables, tx_cols = run_async(_inspect())
    assert {
        "users",
        "sessions",
        "tags",
        "transactions",
        "transaction_tags",
        "debts",
        "exchange_rates",
        "settings",
        "jobs",
        "insights",
        "ai_advices",
        "alembic_version",
    }.issubset(tables)
    assert "debt_id" in tx_cols


def test_create_user_cli(
    db_factory: async_sessionmaker[AsyncSession],
    monkeypatch,
) -> None:
    monkeypatch.setattr(create_user_cli, "get_session_factory", lambda: db_factory)

    exit_code = create_user_cli.main(["--username", "reza", "--password", "my-pass-123"])
    assert exit_code == 0

    async def _get_reza() -> User | None:
        async with db_factory() as db:
            return await db.scalar(select(User).where(User.username == "reza"))

    user = run_async(_get_reza())
    assert user is not None
    assert user.password_hash.startswith("$argon2")

    dup_exit = create_user_cli.main(["--username", "reza", "--password", "another-pass"])
    assert dup_exit == 1
