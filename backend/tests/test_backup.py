from pathlib import Path

from alembic.config import Config
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from alembic import command
from app import backup as backup_cli
from app.auth.passwords import hash_password
from app.db import create_db_engine
from app.models.debt import Debt
from app.models.tag import Tag
from app.models.transaction import Transaction
from app.models.user import User
from app.services.dates import to_tehran_local_date


def _init_migrated_db(db_path: Path) -> None:
    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")
    command.upgrade(alembic_cfg, "head")


def test_backup_rotation_and_restore_on_fresh_db(tmp_path: Path) -> None:
    source_db = tmp_path / "data" / "yavar.db"
    backup_dir = tmp_path / "backups"
    fresh_db = tmp_path / "fresh" / "yavar.db"

    _init_migrated_db(source_db)
    engine = create_db_engine(f"sqlite:///{source_db}")
    session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    try:
        with session_factory() as db:
            user = User(username="ali", password_hash=hash_password("secret-123"))
            db.add(user)
            db.flush()

            tag = Tag(user_id=user.id, name="غذا", color="#2563eb")
            debt = Debt(user_id=user.id, name="وام", total_rial=500_000)
            db.add_all([tag, debt])
            db.flush()

            from app.db import utcnow

            now = utcnow()
            tx = Transaction(
                user_id=user.id,
                type="expense",
                amount_rial=150_000,
                primary_tag_id=tag.id,
                debt_id=debt.id,
                occurred_at=now,
                local_date=to_tehran_local_date(now),
                note="ناهار و قسط",
            )
            db.add(tx)
            db.commit()
    finally:
        engine.dispose()

    # Seed 15 existing backups and run backup -> keeps strictly 14
    backup_dir.mkdir(parents=True, exist_ok=True)
    for i in range(15):
        (backup_dir / f"yavar-20260101-0000{i:02d}.db").write_bytes(b"old")

    created_backup = backup_cli.create_backup(source_db, backup_dir, keep=14)
    assert created_backup.is_file()
    remaining_backups = sorted(backup_dir.glob("yavar-*.db"))
    assert len(remaining_backups) == 14
    assert created_backup in remaining_backups

    # Restore into a completely fresh DB path and verify data
    exit_code = backup_cli.main(["restore", str(created_backup), "--target", str(fresh_db)])
    assert exit_code == 0

    restored_engine = create_db_engine(f"sqlite:///{fresh_db}")
    restored_factory = sessionmaker(bind=restored_engine, autoflush=False, expire_on_commit=False)
    try:
        with restored_factory() as db:
            restored_user = db.scalar(select(User).where(User.username == "ali"))
            restored_tx = db.scalar(select(Transaction))
            restored_debt = db.scalar(select(Debt))
            assert restored_user is not None
            assert restored_tx is not None
            assert restored_tx.amount_rial == 150_000
            assert restored_tx.note == "ناهار و قسط"
            assert restored_debt is not None
            assert restored_debt.name == "وام"
    finally:
        restored_engine.dispose()
