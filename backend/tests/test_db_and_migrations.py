from pathlib import Path

from alembic.config import Config
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import sessionmaker

from alembic import command
from app import create_user as create_user_cli
from app.db import create_db_engine
from app.models.user import User


def test_sqlite_pragmas_enabled_on_file_db(tmp_path: Path) -> None:
    db_path = tmp_path / "pragmas.db"
    engine = create_db_engine(f"sqlite:///{db_path}")
    try:
        with engine.connect() as conn:
            foreign_keys = conn.execute(text("PRAGMA foreign_keys")).scalar_one()
            journal_mode = conn.execute(text("PRAGMA journal_mode")).scalar_one()
        assert foreign_keys == 1
        assert str(journal_mode).lower() == "wal"
    finally:
        engine.dispose()


def test_alembic_upgrade_creates_users_and_sessions(tmp_path: Path) -> None:
    db_path = tmp_path / "migrated.db"
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")

    command.upgrade(alembic_cfg, "head")

    engine = create_db_engine(f"sqlite:///{db_path}")
    try:
        inspector = inspect(engine)
        tables = set(inspector.get_table_names())
        assert {
            "users",
            "sessions",
            "tags",
            "transactions",
            "transaction_tags",
            "debts",
            "alembic_version",
        }.issubset(tables)
        tx_cols = {col["name"] for col in inspector.get_columns("transactions")}
        assert "debt_id" in tx_cols
    finally:
        engine.dispose()


def test_create_user_cli(tmp_path: Path, monkeypatch) -> None:
    db_path = tmp_path / "cli.db"
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")
    command.upgrade(alembic_cfg, "head")

    engine = create_db_engine(f"sqlite:///{db_path}")
    session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(create_user_cli, "get_session_factory", lambda: session_factory)

    try:
        exit_code = create_user_cli.main(["--username", "reza", "--password", "my-pass-123"])
        assert exit_code == 0

        with session_factory() as db:
            user = db.scalar(select(User).where(User.username == "reza"))
            assert user is not None
            assert user.password_hash.startswith("$argon2")

        dup_exit = create_user_cli.main(["--username", "reza", "--password", "another-pass"])
        assert dup_exit == 1
    finally:
        engine.dispose()
