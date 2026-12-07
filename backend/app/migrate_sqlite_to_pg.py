import argparse
import asyncio
import sqlite3
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from sqlalchemy import func, insert, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.config import ROOT_DIR, get_settings
from app.db import create_async_app_engine, ensure_utc
from app.models.debt import Debt
from app.models.exchange_rate import ExchangeRate
from app.models.session import UserSession
from app.models.setting import UserSetting
from app.models.tag import Tag
from app.models.transaction import Transaction, TransactionTag
from app.models.user import User

TABLES_IN_ORDER = (
    "users",
    "sessions",
    "tags",
    "debts",
    "transactions",
    "transaction_tags",
    "exchange_rates",
    "settings",
)
SEQUENCE_TABLES = ("users", "sessions", "tags", "debts", "transactions", "exchange_rates")
_MODEL_MAP = {
    "users": User,
    "sessions": UserSession,
    "tags": Tag,
    "debts": Debt,
    "transactions": Transaction,
    "transaction_tags": TransactionTag,
    "exchange_rates": ExchangeRate,
    "settings": UserSetting,
}


@dataclass(frozen=True)
class MigrationReport:
    row_counts: dict[str, int]
    active_income_rial: int
    active_expense_rial: int
    all_income_rial: int
    all_expense_rial: int
    debts_total_rial: int


def _parse_dt(value: object) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return ensure_utc(value)
    if isinstance(value, str):
        return ensure_utc(datetime.fromisoformat(value))
    raise TypeError(f"Unsupported datetime value from SQLite: {value!r}")


def _read_sqlite_snapshot(
    sqlite_path: Path,
) -> tuple[dict[str, list[dict[str, object]]], MigrationReport]:
    if not sqlite_path.is_file():
        raise FileNotFoundError(f"SQLite database not found: {sqlite_path}")

    conn = sqlite3.connect(f"file:{sqlite_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        existing_tables = {
            str(r[0]) for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        data: dict[str, list[dict[str, object]]] = {}

        data["users"] = [
            {
                "id": int(r["id"]),
                "username": str(r["username"]),
                "password_hash": str(r["password_hash"]),
                "created_at": _parse_dt(r["created_at"]),
            }
            for r in conn.execute("SELECT id, username, password_hash, created_at FROM users")
        ]

        data["sessions"] = [
            {
                "id": int(r["id"]),
                "user_id": int(r["user_id"]),
                "token_hash": str(r["token_hash"]),
                "created_at": _parse_dt(r["created_at"]),
                "expires_at": _parse_dt(r["expires_at"]),
            }
            for r in conn.execute(
                "SELECT id, user_id, token_hash, created_at, expires_at FROM sessions"
            )
        ]

        data["tags"] = [
            {
                "id": int(r["id"]),
                "user_id": int(r["user_id"]),
                "name": str(r["name"]),
                "color": str(r["color"]),
                "is_archived": bool(r["is_archived"]),
                "created_at": _parse_dt(r["created_at"]),
            }
            for r in conn.execute(
                "SELECT id, user_id, name, color, is_archived, created_at FROM tags"
            )
        ]

        data["debts"] = [
            {
                "id": int(r["id"]),
                "user_id": int(r["user_id"]),
                "name": str(r["name"]),
                "total_rial": int(r["total_rial"]),
                "note": r["note"],
                "due_date": _parse_dt(r["due_date"]),
                "created_at": _parse_dt(r["created_at"]),
                "updated_at": _parse_dt(r["updated_at"]),
            }
            for r in conn.execute(
                "SELECT id, user_id, name, total_rial, note, due_date, created_at, updated_at "
                "FROM debts"
            )
        ]

        data["transactions"] = [
            {
                "id": int(r["id"]),
                "user_id": int(r["user_id"]),
                "type": str(r["type"]),
                "amount_rial": int(r["amount_rial"]),
                "primary_tag_id": int(r["primary_tag_id"]),
                "occurred_at": _parse_dt(r["occurred_at"]),
                "local_date": str(r["local_date"]),
                "note": r["note"],
                "debt_id": int(r["debt_id"]) if r["debt_id"] is not None else None,
                "created_at": _parse_dt(r["created_at"]),
                "updated_at": _parse_dt(r["updated_at"]),
                "deleted_at": _parse_dt(r["deleted_at"]),
            }
            for r in conn.execute(
                "SELECT id, user_id, type, amount_rial, primary_tag_id, occurred_at, "
                "local_date, note, debt_id, created_at, updated_at, deleted_at FROM transactions"
            )
        ]

        data["transaction_tags"] = [
            {
                "transaction_id": int(r["transaction_id"]),
                "tag_id": int(r["tag_id"]),
            }
            for r in conn.execute("SELECT transaction_id, tag_id FROM transaction_tags")
        ]

        if "exchange_rates" in existing_tables:
            data["exchange_rates"] = [
                {
                    "id": int(r["id"]),
                    "user_id": int(r["user_id"]),
                    "currency_code": str(r["currency_code"]),
                    "rial_per_unit_x10000": int(r["rial_per_unit_x10000"]),
                    "source": str(r["source"]),
                    "updated_at": _parse_dt(r["updated_at"]),
                }
                for r in conn.execute(
                    "SELECT id, user_id, currency_code, rial_per_unit_x10000, source, updated_at "
                    "FROM exchange_rates"
                )
            ]
        else:
            data["exchange_rates"] = []

        if "settings" in existing_tables:
            data["settings"] = [
                {
                    "user_id": int(r["user_id"]),
                    "display_currency": str(r["display_currency"]),
                    "updated_at": _parse_dt(r["updated_at"]),
                }
                for r in conn.execute("SELECT user_id, display_currency, updated_at FROM settings")
            ]
        else:
            data["settings"] = []

        sums = conn.execute(
            """
            SELECT
              COALESCE(
                SUM(CASE WHEN deleted_at IS NULL AND type = 'income' THEN amount_rial ELSE 0 END),
                0
              ),
              COALESCE(
                SUM(CASE WHEN deleted_at IS NULL AND type = 'expense' THEN amount_rial ELSE 0 END),
                0
              ),
              COALESCE(SUM(CASE WHEN type = 'income' THEN amount_rial ELSE 0 END), 0),
              COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_rial ELSE 0 END), 0)
            FROM transactions
            """
        ).fetchone()
        debts_sum = conn.execute("SELECT COALESCE(SUM(total_rial), 0) FROM debts").fetchone()

        report = MigrationReport(
            row_counts={name: len(data[name]) for name in TABLES_IN_ORDER},
            active_income_rial=int(sums[0]),
            active_expense_rial=int(sums[1]),
            all_income_rial=int(sums[2]),
            all_expense_rial=int(sums[3]),
            debts_total_rial=int(debts_sum[0]),
        )
        return data, report
    finally:
        conn.close()


async def _collect_pg_report(session: AsyncSession) -> MigrationReport:
    row_counts: dict[str, int] = {}
    for table_name, model in _MODEL_MAP.items():
        count = await session.scalar(select(func.count()).select_from(model))
        row_counts[table_name] = int(count or 0)

    active_income = await session.scalar(
        select(func.coalesce(func.sum(Transaction.amount_rial), 0)).where(
            Transaction.deleted_at.is_(None), Transaction.type == "income"
        )
    )
    active_expense = await session.scalar(
        select(func.coalesce(func.sum(Transaction.amount_rial), 0)).where(
            Transaction.deleted_at.is_(None), Transaction.type == "expense"
        )
    )
    all_income = await session.scalar(
        select(func.coalesce(func.sum(Transaction.amount_rial), 0)).where(
            Transaction.type == "income"
        )
    )
    all_expense = await session.scalar(
        select(func.coalesce(func.sum(Transaction.amount_rial), 0)).where(
            Transaction.type == "expense"
        )
    )
    debts_total = await session.scalar(select(func.coalesce(func.sum(Debt.total_rial), 0)))

    return MigrationReport(
        row_counts=row_counts,
        active_income_rial=int(active_income or 0),
        active_expense_rial=int(active_expense or 0),
        all_income_rial=int(all_income or 0),
        all_expense_rial=int(all_expense or 0),
        debts_total_rial=int(debts_total or 0),
    )


async def migrate_sqlite_to_postgres(
    sqlite_path: Path,
    pg_engine: AsyncEngine,
    *,
    truncate: bool = False,
) -> MigrationReport:
    """Copy all rows from SQLite to PostgreSQL and verify counts and Rial totals."""
    data, sqlite_report = _read_sqlite_snapshot(sqlite_path)

    async with AsyncSession(pg_engine) as session:
        if truncate:
            await session.execute(
                text(
                    "TRUNCATE TABLE transaction_tags, transactions, debts, tags, "
                    "exchange_rates, settings, sessions, users RESTART IDENTITY CASCADE"
                )
            )
            await session.commit()
        else:
            existing = await _collect_pg_report(session)
            if any(existing.row_counts.values()):
                raise RuntimeError(
                    "Target PostgreSQL database is not empty. "
                    "Pass --truncate to replace existing rows."
                )

        for table_name in TABLES_IN_ORDER:
            rows = data[table_name]
            if rows:
                await session.execute(insert(_MODEL_MAP[table_name]), rows)

        for table_name in SEQUENCE_TABLES:
            await session.execute(
                text(
                    f"SELECT setval(pg_get_serial_sequence('{table_name}', 'id'), "
                    f"COALESCE((SELECT MAX(id) FROM {table_name}), 1), "
                    f"(SELECT COUNT(*) > 0 FROM {table_name}))"
                )
            )

        await session.commit()
        pg_report = await _collect_pg_report(session)

    if pg_report != sqlite_report:
        raise RuntimeError(
            f"Migration verification mismatch! SQLite={sqlite_report} vs PostgreSQL={pg_report}"
        )

    return pg_report


async def _run_cli(sqlite_path: Path, pg_url: str, truncate: bool) -> int:
    engine = create_async_app_engine(pg_url)
    try:
        report = await migrate_sqlite_to_postgres(sqlite_path, engine, truncate=truncate)
    except (FileNotFoundError, RuntimeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    finally:
        await engine.dispose()

    print("SQLite -> PostgreSQL migration verified successfully:")
    for table, count in report.row_counts.items():
        print(f"  {table}: {count} rows")
    print(f"  active_income_rial: {report.active_income_rial}")
    print(f"  active_expense_rial: {report.active_expense_rial}")
    print(f"  all_income_rial: {report.all_income_rial}")
    print(f"  all_expense_rial: {report.all_expense_rial}")
    print(f"  debts_total_rial: {report.debts_total_rial}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Migrate Yavar data from SQLite to PostgreSQL 16 and verify totals."
    )
    parser.add_argument(
        "--sqlite",
        type=Path,
        default=ROOT_DIR / "data" / "yavar.db",
        help="Source SQLite database file path",
    )
    parser.add_argument(
        "--pg-url",
        default=None,
        help="Target PostgreSQL async URL (defaults to DATABASE_URL from .env/settings)",
    )
    parser.add_argument(
        "--truncate",
        action="store_true",
        help="Truncate target PostgreSQL tables before migrating",
    )
    args = parser.parse_args(argv)
    pg_url = args.pg_url or get_settings().database_url
    return asyncio.run(_run_cli(args.sqlite, pg_url, args.truncate))


if __name__ == "__main__":
    raise SystemExit(main())
