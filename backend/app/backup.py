import argparse
import sqlite3
import sys
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy.engine import make_url

from app.config import BACKEND_DIR, ROOT_DIR, get_settings


def resolve_sqlite_db_path(database_url: str) -> Path:
    """Resolve a SQLite database URL to a filesystem path."""
    url = make_url(database_url)
    if not url.drivername.startswith("sqlite"):
        raise ValueError("Backup only supports SQLite databases")
    if not url.database or url.database == ":memory:":
        raise ValueError("Cannot back up an in-memory SQLite database")
    db_path = Path(url.database)
    if not db_path.is_absolute():
        db_path = (BACKEND_DIR / db_path).resolve()
    return db_path


def _verify_sqlite_integrity(db_path: Path) -> None:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        row = conn.execute("PRAGMA integrity_check").fetchone()
    finally:
        conn.close()
    if not row or row[0] != "ok":
        raise RuntimeError(f"SQLite integrity check failed for {db_path}")


def _next_backup_path(backup_dir: Path) -> Path:
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    candidate = backup_dir / f"yavar-{stamp}.db"
    suffix = 1
    while candidate.exists():
        candidate = backup_dir / f"yavar-{stamp}-{suffix}.db"
        suffix += 1
    return candidate


def create_backup(db_path: Path, backup_dir: Path, keep: int = 14) -> Path:
    """Create a consistent SQLite backup using the online backup API and prune old backups."""
    if keep < 1:
        raise ValueError("keep must be at least 1")
    if not db_path.is_file():
        raise FileNotFoundError(f"Database file not found: {db_path}")

    backup_dir.mkdir(parents=True, exist_ok=True)
    dest_path = _next_backup_path(backup_dir)
    tmp_path = dest_path.with_suffix(".db.tmp")

    src = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    dst = sqlite3.connect(tmp_path)
    try:
        src.backup(dst)
        dst.commit()
    finally:
        dst.close()
        src.close()

    _verify_sqlite_integrity(tmp_path)
    tmp_path.replace(dest_path)

    backups = sorted(backup_dir.glob("yavar-*.db"))
    if len(backups) > keep:
        for old in backups[: len(backups) - keep]:
            old.unlink(missing_ok=True)

    return dest_path


def restore_backup(
    backup_path: Path,
    target_db_path: Path,
    *,
    overwrite: bool = False,
) -> Path:
    """Restore a SQLite database from a verified backup file."""
    if not backup_path.is_file():
        raise FileNotFoundError(f"Backup file not found: {backup_path}")
    if target_db_path.exists() and not overwrite:
        raise FileExistsError(
            f"Target database already exists: {target_db_path} (use --force to overwrite)"
        )

    _verify_sqlite_integrity(backup_path)
    target_db_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_db_path.with_suffix(".db.restore.tmp")

    src = sqlite3.connect(f"file:{backup_path}?mode=ro", uri=True)
    dst = sqlite3.connect(tmp_path)
    try:
        src.backup(dst)
        dst.commit()
    finally:
        dst.close()
        src.close()

    _verify_sqlite_integrity(tmp_path)

    for sidecar in (
        Path(f"{target_db_path}-wal"),
        Path(f"{target_db_path}-shm"),
    ):
        sidecar.unlink(missing_ok=True)

    tmp_path.replace(target_db_path)
    return target_db_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Yavar SQLite backup and restore utility.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    create_parser = subparsers.add_parser("create", help="Create a SQLite backup.")
    create_parser.add_argument("--db", type=Path, default=None, help="Path to source SQLite DB")
    create_parser.add_argument(
        "--backup-dir",
        type=Path,
        default=ROOT_DIR / "backups",
        help="Directory to store backup files",
    )
    create_parser.add_argument("--keep", type=int, default=14, help="Number of backups to keep")

    restore_parser = subparsers.add_parser("restore", help="Restore a SQLite backup.")
    restore_parser.add_argument("backup_file", type=Path, help="Path to backup .db file")
    restore_parser.add_argument(
        "--target",
        type=Path,
        default=None,
        help="Target SQLite DB path",
    )
    restore_parser.add_argument(
        "--force",
        action="store_true",
        help="Overwrite target database if it already exists",
    )

    args = parser.parse_args(argv)
    settings = get_settings()

    try:
        if args.command == "create":
            db_path = (
                args.db if args.db is not None else resolve_sqlite_db_path(settings.database_url)
            )
            created = create_backup(db_path, args.backup_dir, keep=args.keep)
            print(f"Created backup: {created}")
            return 0

        target_path = (
            args.target
            if args.target is not None
            else resolve_sqlite_db_path(settings.database_url)
        )
        restored = restore_backup(args.backup_file, target_path, overwrite=args.force)
        print(f"Restored database: {restored}")
        return 0
    except (FileNotFoundError, FileExistsError, ValueError, RuntimeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
