import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db import ensure_utc, utcnow
from app.models.session import UserSession


def generate_session_token() -> str:
    """Generate a cryptographically random opaque session token."""
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    """Hash a session token with SHA-256 for storage."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(db: Session, user_id: int, ttl_days: int = 30) -> tuple[str, UserSession]:
    """Create and persist a new session, returning (raw_token, session_row)."""
    raw_token = generate_session_token()
    now = utcnow()
    session_row = UserSession(
        user_id=user_id,
        token_hash=hash_session_token(raw_token),
        created_at=now,
        expires_at=now + timedelta(days=ttl_days),
    )
    db.add(session_row)
    db.commit()
    db.refresh(session_row)
    return raw_token, session_row


def get_session_by_token(db: Session, token: str) -> UserSession | None:
    """Look up an active session by raw token, deleting it if expired."""
    if not token:
        return None
    token_hash = hash_session_token(token)
    session_row = db.scalar(select(UserSession).where(UserSession.token_hash == token_hash))
    if session_row is None:
        return None
    if ensure_utc(session_row.expires_at) <= utcnow():
        db.delete(session_row)
        db.commit()
        return None
    return session_row


def delete_session_by_token(db: Session, token: str) -> None:
    """Delete any session matching the raw token."""
    if not token:
        return
    token_hash = hash_session_token(token)
    db.execute(delete(UserSession).where(UserSession.token_hash == token_hash))
    db.commit()
