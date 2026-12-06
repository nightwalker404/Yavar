from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.auth.passwords import hash_password
from app.auth.rate_limit import LoginRateLimiter, get_login_rate_limiter
from app.db import Base, create_db_engine, get_db
from app.main import create_app
from app.models.user import User


class FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture
def db_session() -> Generator[Session, None, None]:
    engine = create_db_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    session = session_factory()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture
def fake_clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def rate_limiter(fake_clock: FakeClock) -> LoginRateLimiter:
    return LoginRateLimiter(max_attempts=5, window_seconds=600, clock=fake_clock)


@pytest.fixture
def client(
    db_session: Session,
    rate_limiter: LoginRateLimiter,
) -> Generator[TestClient, None, None]:
    app = create_app()

    def _override_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_login_rate_limiter] = lambda: rate_limiter

    with TestClient(app) as test_client:
        yield test_client


def create_test_user(
    db: Session,
    username: str = "ali",
    password: str = "secret-pass-123",
) -> User:
    user = User(username=username, password_hash=hash_password(password))
    db.add(user)
    db.commit()
    db.refresh(user)
    return user
