from datetime import timedelta
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.auth.sessions import hash_session_token
from app.config import get_settings
from app.db import utcnow
from app.main import create_app
from app.models.session import UserSession
from tests.conftest import FakeClock, create_test_user, run_async

CSRF_HEADERS = {"X-Requested-With": "XMLHttpRequest"}


def test_me_requires_authentication(client: TestClient) -> None:
    response = client.get("/auth/me")
    assert response.status_code == 401


def test_write_requests_require_csrf_header_and_json(client: TestClient) -> None:
    no_header = client.post("/auth/login", json={"username": "ali", "password": "secret"})
    assert no_header.status_code == 403

    form_encoded = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        data={"username": "ali", "password": "secret"},
    )
    assert form_encoded.status_code == 415


def test_login_me_and_logout_flow(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    user = create_test_user(db_factory, username="ali", password="correct-password")

    login_res = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        json={"username": "ali", "password": "correct-password"},
    )
    assert login_res.status_code == 200
    assert login_res.json() == {"user": {"id": user.id, "username": "ali"}}

    set_cookie = login_res.headers.get("set-cookie", "")
    assert "yavar_session=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie
    assert "Max-Age=2592000" in set_cookie

    raw_token = client.cookies.get("yavar_session")
    assert raw_token is not None

    async def _get_session() -> UserSession | None:
        async with db_factory() as db:
            return await db.scalar(select(UserSession).where(UserSession.user_id == user.id))

    session_row = run_async(_get_session())
    assert session_row is not None
    assert session_row.token_hash != raw_token
    assert session_row.token_hash == hash_session_token(raw_token)

    me_res = client.get("/auth/me")
    assert me_res.status_code == 200
    assert me_res.json() == {"id": user.id, "username": "ali"}

    api_me_res = client.get("/api/auth/me")
    assert api_me_res.status_code == 200
    assert api_me_res.json() == {"id": user.id, "username": "ali"}

    logout_res = client.post("/auth/logout", headers=CSRF_HEADERS)
    assert logout_res.status_code == 200
    assert logout_res.json() == {"status": "ok"}

    assert run_async(_get_session()) is None

    me_after = client.get("/auth/me")
    assert me_after.status_code == 401


def test_wrong_password_and_unknown_user_rejected(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    create_test_user(db_factory, username="ali", password="correct-password")

    bad_pw = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        json={"username": "ali", "password": "wrong-password"},
    )
    assert bad_pw.status_code == 401
    assert "yavar_session" not in client.cookies

    unknown = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        json={"username": "nobody", "password": "wrong-password"},
    )
    assert unknown.status_code == 401


def test_rate_limit_blocks_after_five_failures_and_recovers(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
    fake_clock: FakeClock,
) -> None:
    create_test_user(db_factory, username="ali", password="correct-password")
    create_test_user(db_factory, username="sara", password="sara-password")

    for _ in range(5):
        res = client.post(
            "/auth/login",
            headers=CSRF_HEADERS,
            json={"username": "ali", "password": "wrong"},
        )
        assert res.status_code == 401

    blocked = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        json={"username": "ali", "password": "correct-password"},
    )
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0

    other_user = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        json={"username": "sara", "password": "sara-password"},
    )
    assert other_user.status_code == 200

    fake_clock.advance(601)
    unblocked = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        json={"username": "ali", "password": "correct-password"},
    )
    assert unblocked.status_code == 200


def test_expired_session_rejected(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    user = create_test_user(db_factory, username="ali", password="correct-password")
    res = client.post(
        "/auth/login",
        headers=CSRF_HEADERS,
        json={"username": "ali", "password": "correct-password"},
    )
    assert res.status_code == 200

    async def _expire_session() -> int:
        async with db_factory() as db:
            session_row = await db.scalar(select(UserSession).where(UserSession.user_id == user.id))
            assert session_row is not None
            session_row.expires_at = utcnow() - timedelta(minutes=1)
            await db.commit()
            return session_row.id

    session_id = run_async(_expire_session())

    me_res = client.get("/auth/me")
    assert me_res.status_code == 401

    async def _find_session() -> UserSession | None:
        async with db_factory() as db:
            return await db.scalar(select(UserSession).where(UserSession.id == session_id))

    assert run_async(_find_session()) is None


def test_production_cookie_secure_and_static_serving(tmp_path: Path, monkeypatch) -> None:
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html><body>Yavar Prod</body></html>", encoding="utf-8")
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")

    monkeypatch.setenv("APP_ENV", "production")
    get_settings.cache_clear()
    base_settings = get_settings()
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: base_settings.model_copy(
            update={"app_env": "production", "frontend_dist_dir": dist_dir}
        ),
    )

    try:
        prod_app = create_app()
        with TestClient(prod_app) as prod_client:
            root_res = prod_client.get("/")
            assert root_res.status_code == 200
            assert "Yavar Prod" in root_res.text

            spa_res = prod_client.get("/transactions", headers={"Accept": "text/html"})
            assert spa_res.status_code == 200
            assert "Yavar Prod" in spa_res.text

            dashboard_res = prod_client.get("/dashboard")
            assert dashboard_res.status_code == 200
            assert "Yavar Prod" in dashboard_res.text

            api_tx_res = prod_client.get("/transactions")
            assert api_tx_res.status_code == 401

            asset_res = prod_client.get("/assets/app.js")
            assert asset_res.status_code == 200

            missing_api = prod_client.get("/api/nonexistent")
            assert missing_api.status_code == 404
    finally:
        get_settings.cache_clear()


def test_register_seeds_starter_tags_logs_in_and_rejects_duplicates(
    client: TestClient,
) -> None:
    # Reject invalid username with whitespace
    bad_user = client.post(
        "/auth/register",
        headers=CSRF_HEADERS,
        json={"username": "bad name", "password": "secret-password"},
    )
    assert bad_user.status_code == 422

    # Valid registration succeeds, sets session cookie, and seeds starter tags
    reg_res = client.post(
        "/auth/register",
        headers=CSRF_HEADERS,
        json={"username": "sara_new", "password": "secret-password"},
    )
    assert reg_res.status_code == 201
    user_payload = reg_res.json()["user"]
    assert user_payload["username"] == "sara_new"
    assert "yavar_session=" in reg_res.headers.get("set-cookie", "")

    me_res = client.get("/auth/me")
    assert me_res.status_code == 200
    assert me_res.json() == user_payload

    tags_res = client.get("/tags")
    assert tags_res.status_code == 200
    assert len(tags_res.json()) == 5

    # Duplicate (case-insensitive) username rejected with 409
    dup_res = client.post(
        "/auth/register",
        headers=CSRF_HEADERS,
        json={"username": "SARA_NEW", "password": "another-password"},
    )
    assert dup_res.status_code == 409


def test_register_respects_disabled_setting_and_rate_limit(
    client: TestClient,
    monkeypatch,
) -> None:
    get_settings.cache_clear()
    base_settings = get_settings()
    monkeypatch.setattr(
        "app.routes.auth.get_settings",
        lambda: base_settings.model_copy(update={"allow_registration": False}),
    )
    disabled_res = client.post(
        "/auth/register",
        headers=CSRF_HEADERS,
        json={"username": "new_person", "password": "password-123"},
    )
    assert disabled_res.status_code == 403

    monkeypatch.undo()
    # 5 attempts hit limit -> 6th returns 429
    for idx in range(5):
        res = client.post(
            "/auth/register",
            headers=CSRF_HEADERS,
            json={"username": f"user_{idx}", "password": "password-123"},
        )
        assert res.status_code == 201

    limited = client.post(
        "/auth/register",
        headers=CSRF_HEADERS,
        json={"username": "user_5", "password": "password-123"},
    )
    assert limited.status_code == 429
    assert "Retry-After" in limited.headers
