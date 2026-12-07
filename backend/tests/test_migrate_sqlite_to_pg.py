from datetime import UTC, datetime
from pathlib import Path

from alembic.config import Config
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from alembic import command
from app.auth.passwords import hash_password
from app.db import create_async_app_engine
from app.migrate_sqlite_to_pg import migrate_sqlite_to_postgres
from app.models.debt import Debt
from app.models.tag import Tag
from app.models.transaction import Transaction
from app.models.user import User
from tests.conftest import run_async


def test_migrate_sqlite_to_postgres_verifies_counts_totals_and_sequences(
    tmp_path: Path,
    async_engine: AsyncEngine,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    sqlite_path = tmp_path / "source.db"
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", f"sqlite+aiosqlite:///{sqlite_path}")
    command.upgrade(alembic_cfg, "head")

    sqlite_engine = create_async_app_engine(
        f"sqlite+aiosqlite:///{sqlite_path}", use_null_pool=True
    )
    sqlite_factory = async_sessionmaker(bind=sqlite_engine, autoflush=False, expire_on_commit=False)

    async def _seed_sqlite() -> None:
        async with sqlite_factory() as db:
            user = User(id=5, username="ali", password_hash=hash_password("pass-123"))
            db.add(user)
            await db.flush()

            tag1 = Tag(id=10, user_id=5, name="غذا", color="#2563eb")
            tag2 = Tag(id=11, user_id=5, name="ضروری", color="#dc2626")
            debt = Debt(id=7, user_id=5, name="وام", total_rial=500_000)
            db.add_all([tag1, tag2, debt])
            await db.flush()

            now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
            tx1 = Transaction(
                id=20,
                user_id=5,
                type="income",
                amount_rial=1_000_000,
                primary_tag_id=10,
                occurred_at=now,
                local_date="2026-12-01",
            )
            tx2 = Transaction(
                id=21,
                user_id=5,
                type="expense",
                amount_rial=250_000,
                primary_tag_id=10,
                debt_id=7,
                occurred_at=now,
                local_date="2026-12-01",
                extra_tags=[tag2],
            )
            tx3_deleted = Transaction(
                id=22,
                user_id=5,
                type="expense",
                amount_rial=50_000,
                primary_tag_id=10,
                occurred_at=now,
                local_date="2026-12-01",
                deleted_at=now,
            )
            db.add_all([tx1, tx2, tx3_deleted])
            await db.commit()
        await sqlite_engine.dispose()

    run_async(_seed_sqlite())
    mtime_before = sqlite_path.stat().st_mtime_ns

    report = run_async(migrate_sqlite_to_postgres(sqlite_path, async_engine))
    assert sqlite_path.stat().st_mtime_ns == mtime_before
    assert report.row_counts == {
        "users": 1,
        "sessions": 0,
        "tags": 2,
        "debts": 1,
        "transactions": 3,
        "transaction_tags": 1,
        "exchange_rates": 0,
        "settings": 0,
    }
    assert report.active_income_rial == 1_000_000
    assert report.active_expense_rial == 250_000
    assert report.all_income_rial == 1_000_000
    assert report.all_expense_rial == 300_000
    assert report.debts_total_rial == 500_000

    # Confirm PostgreSQL serial sequences were advanced past migrated IDs
    async def _insert_next() -> tuple[int, int]:
        async with db_factory() as db:
            new_user = User(username="sara", password_hash=hash_password("pass-456"))
            db.add(new_user)
            await db.flush()
            new_tx = Transaction(
                user_id=new_user.id,
                type="expense",
                amount_rial=10_000,
                primary_tag_id=10,
                occurred_at=datetime(2026, 12, 2, 10, 0, tzinfo=UTC),
                local_date="2026-12-02",
            )
            # Tag 10 belongs to user 5, FK just requires valid tag_id
            db.add(new_tx)
            await db.commit()
            loaded = await db.scalar(select(Transaction).where(Transaction.id == new_tx.id))
            assert loaded is not None
            return new_user.id, new_tx.id

    next_uid, next_tx_id = run_async(_insert_next())
    assert next_uid > 5
    assert next_tx_id > 22
