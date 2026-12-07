import json
from typing import Any

import httpx
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.routes.ai import get_ai_http_client_factory
from app.services.ai_advisor import load_advisor_skill_prompt
from tests.conftest import create_test_user

CSRF = {"X-Requested-With": "XMLHttpRequest"}


def _login(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
    username: str = "ali",
) -> None:
    create_test_user(db_factory, username=username, password="password-123")
    res = client.post(
        "/auth/login",
        headers=CSRF,
        json={"username": username, "password": "password-123"},
    )
    assert res.status_code == 200


def test_ai_and_digest_endpoints_require_auth(client: TestClient) -> None:
    assert client.get("/ai/settings").status_code == 401
    assert client.put("/ai/settings", headers=CSRF, json={}).status_code == 401
    assert client.get("/ai/models").status_code == 401
    assert client.get("/ai/advice").status_code == 401
    assert client.post("/ai/advice", headers=CSRF, json={}).status_code == 401
    assert client.get("/reports/ai-digest").status_code == 401


def test_ai_settings_validation_masking_and_partial_updates(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory)

    initial = client.get("/ai/settings")
    assert initial.status_code == 200
    assert initial.json() == {
        "base_url": None,
        "model": None,
        "has_api_key": False,
        "api_key_preview": None,
        "is_configured": False,
    }

    bad_url = client.put(
        "/ai/settings",
        headers=CSRF,
        json={"base_url": "ftp://invalid.local/v1"},
    )
    assert bad_url.status_code == 422

    saved = client.put(
        "/ai/settings",
        headers=CSRF,
        json={
            "base_url": "https://api.example.com/v1/",
            "api_key": "sk-test-secret-7890",
            "model": "gpt-4o-mini",
        },
    )
    assert saved.status_code == 200
    assert saved.json() == {
        "base_url": "https://api.example.com/v1",
        "model": "gpt-4o-mini",
        "has_api_key": True,
        "api_key_preview": "sk-••••7890",
        "is_configured": True,
    }

    # Updating model without re-sending api_key preserves existing key
    updated_model = client.put(
        "/ai/settings",
        headers=CSRF,
        json={"model": "deepseek-chat"},
    )
    assert updated_model.status_code == 200
    assert updated_model.json()["has_api_key"] is True
    assert updated_model.json()["api_key_preview"] == "sk-••••7890"
    assert updated_model.json()["model"] == "deepseek-chat"

    cleared = client.put(
        "/ai/settings",
        headers=CSRF,
        json={"clear_api_key": True},
    )
    assert cleared.status_code == 200
    assert cleared.json()["has_api_key"] is False
    assert cleared.json()["is_configured"] is False


def test_ai_digest_matches_report_and_generates_warm_advice(
    client: TestClient,
    db_factory: async_sessionmaker[AsyncSession],
) -> None:
    _login(client, db_factory, username="ali")

    food_id = client.post("/tags", headers=CSRF, json={"name": "غذا"}).json()["id"]
    salary_id = client.post("/tags", headers=CSRF, json={"name": "حقوق"}).json()["id"]
    client.post(
        "/debts",
        headers=CSRF,
        json={"name": "وام لپ‌تاپ", "total_rial": 50_000_000},
    )
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "income",
            "amount_rial": 20_000_000,
            "primary_tag_id": salary_id,
            "occurred_at": "2025-09-24T09:00:00Z",
        },
    )
    client.post(
        "/transactions",
        headers=CSRF,
        json={
            "type": "expense",
            "amount_rial": 4_500_000,
            "primary_tag_id": food_id,
            "occurred_at": "2025-10-18T12:00:00Z",
            "note": "شام دورهمی",
        },
    )

    # Report summary exposes AI-enjoyable digest matching /reports/ai-digest
    summary_res = client.get(
        "/reports/summary",
        params={
            "from_utc": "2025-09-22T20:30:00Z",
            "to_utc": "2025-10-22T20:30:00Z",
            "days": "30",
        },
    )
    assert summary_res.status_code == 200
    summary_digest = summary_res.json()["ai_digest"]
    assert summary_digest["month"]["period"] == "1404-07"
    assert summary_digest["month"]["income_toman"] == 2_000_000
    assert summary_digest["month"]["expense_toman"] == 450_000
    assert summary_digest["week"]["expense_toman"] == 450_000
    assert summary_digest["debts"]["active_count"] == 1
    assert summary_digest["debts"]["total_remaining_toman"] == 5_000_000
    assert "weekday_fa" in summary_digest["today"]
    assert summary_digest["narrative_brief"]

    digest_res = client.get("/reports/ai-digest", params={"period": "1404-07"})
    assert digest_res.status_code == 200
    assert digest_res.json()["month"]["period"] == "1404-07"
    assert digest_res.json()["debts"]["total_remaining_toman"] == 5_000_000

    # Calling POST /ai/advice before configuring returns clear 400
    unconf = client.post("/ai/advice", headers=CSRF, json={"period": "1404-07"})
    assert unconf.status_code == 400

    client.put(
        "/ai/settings",
        headers=CSRF,
        json={
            "base_url": "https://mock-openai.local/v1",
            "api_key": "sk-mock-key-1234",
            "model": "friend-model-1",
        },
    )

    captured_requests: list[dict[str, Any]] = []
    fail_chat = False

    def _mock_transport() -> httpx.MockTransport:
        def _handler(request: httpx.Request) -> httpx.Response:
            assert request.headers.get("authorization") == "Bearer sk-mock-key-1234"
            if request.url.path.endswith("/models"):
                return httpx.Response(
                    200,
                    json={"data": [{"id": "friend-model-1"}, {"id": "friend-model-2"}]},
                )
            if request.url.path.endswith("/chat/completions"):
                if fail_chat:
                    return httpx.Response(503, text="model overloaded")
                payload = json.loads(request.content.decode("utf-8"))
                captured_requests.append(payload)
                return httpx.Response(
                    200,
                    json={
                        "model": "friend-model-1",
                        "choices": [
                            {
                                "message": {
                                    "role": "assistant",
                                    "content": (
                                        "سلام رفیق! هفته و ماه خوبی داشتی، "
                                        "حواست به وام لپ‌تاپ هم باشه."
                                    ),
                                }
                            }
                        ],
                    },
                )
            return httpx.Response(404)

        return httpx.MockTransport(_handler)

    client.app.dependency_overrides[get_ai_http_client_factory] = lambda: (
        lambda: httpx.AsyncClient(transport=_mock_transport())
    )

    models_res = client.get("/ai/models")
    assert models_res.status_code == 200
    assert models_res.json()["models"] == ["friend-model-1", "friend-model-2"]

    advice_res = client.post("/ai/advice", headers=CSRF, json={"period": "1404-07"})
    assert advice_res.status_code == 200
    advice_data = advice_res.json()
    assert advice_data["is_configured"] is True
    assert "سلام رفیق" in advice_data["advice"]["advice_text"]
    assert advice_data["advice"]["model"] == "friend-model-1"

    # System prompt came from our advisor skill markdown & user prompt contains exact JSON digest
    assert len(captured_requests) == 1
    sent = captured_requests[0]
    assert sent["model"] == "friend-model-1"
    assert sent["messages"][0]["role"] == "system"
    assert sent["messages"][0]["content"] == load_advisor_skill_prompt()
    assert "1404-07" in sent["messages"][1]["content"]
    assert "وام لپ‌تاپ" in sent["messages"][1]["content"]

    # Subsequent GET /ai/advice returns cached DB advice without hitting OpenAI endpoint
    cached = client.get("/ai/advice", params={"period": "1404-07"})
    assert cached.status_code == 200
    assert cached.json()["advice"]["advice_text"] == advice_data["advice"]["advice_text"]
    assert len(captured_requests) == 1

    # Upstream errors map cleanly to 502 Bad Gateway
    fail_chat = True
    err_res = client.post("/ai/advice", headers=CSRF, json={"period": "1404-07"})
    assert err_res.status_code == 502

    # Second user is isolated
    client.post("/auth/logout", headers=CSRF)
    _login(client, db_factory, username="sara")
    sara_advice = client.get("/ai/advice", params={"period": "1404-07"})
    assert sara_advice.status_code == 200
    assert sara_advice.json()["is_configured"] is False
    assert sara_advice.json()["advice"] is None
