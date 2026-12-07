from functools import lru_cache

import anyio
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2."""
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2 hash."""
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


@lru_cache(maxsize=1)
def get_dummy_password_hash() -> str:
    """Return a cached Argon2 hash for constant-time missing-user checks."""
    return _hasher.hash("yavar-dummy-password-for-timing")


async def hash_password_async(password: str) -> str:
    """Run CPU-bound Argon2 hashing in a worker threadpool."""
    return await anyio.to_thread.run_sync(hash_password, password)


async def verify_password_async(password: str, password_hash: str) -> bool:
    """Run CPU-bound Argon2 verification in a worker threadpool."""
    return await anyio.to_thread.run_sync(verify_password, password, password_hash)


async def get_dummy_password_hash_async() -> str:
    """Return the cached dummy Argon2 hash without blocking the event loop."""
    return await anyio.to_thread.run_sync(get_dummy_password_hash)
