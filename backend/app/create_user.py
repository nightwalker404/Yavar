import argparse
import asyncio
import getpass
import sys

from sqlalchemy import select
from sqlalchemy.exc import OperationalError, ProgrammingError

from app.auth.passwords import hash_password_async
from app.db import get_session_factory
from app.models.user import User


async def create_user(username: str, password: str) -> User:
    """Create a user in the database with an Argon2-hashed password."""
    clean_username = username.strip()
    if not clean_username:
        raise ValueError("Username cannot be empty")
    if len(clean_username) > 64:
        raise ValueError("Username must be at most 64 characters")
    if not password:
        raise ValueError("Password cannot be empty")

    session_factory = get_session_factory()
    async with session_factory() as db:
        existing = await db.scalar(select(User).where(User.username == clean_username))
        if existing is not None:
            raise ValueError(f"User '{clean_username}' already exists")

        password_hash = await hash_password_async(password)
        user = User(username=clean_username, password_hash=password_hash)
        db.add(user)
        await db.commit()
        await db.refresh(user)
        return user


async def _run_cli(username: str, password: str) -> int:
    try:
        user = await create_user(username, password)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    except (OperationalError, ProgrammingError):
        print(
            "Error: database tables are not initialized. Run 'alembic upgrade head' first.",
            file=sys.stderr,
        )
        return 1

    print(f"Created user '{user.username}' (id={user.id}).")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create a Yavar user account.")
    parser.add_argument("--username", help="Username for the new account")
    parser.add_argument("--password", help="Password for the new account (prompts if omitted)")
    args = parser.parse_args(argv)

    username = args.username if args.username is not None else input("Username: ")
    if args.password is not None:
        password = args.password
    else:
        password = getpass.getpass("Password: ")
        confirm = getpass.getpass("Confirm password: ")
        if password != confirm:
            print("Error: passwords do not match.", file=sys.stderr)
            return 1

    return asyncio.run(_run_cli(username, password))


if __name__ == "__main__":
    raise SystemExit(main())
