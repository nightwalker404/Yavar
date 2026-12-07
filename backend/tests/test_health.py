import json
import logging

from fastapi.testclient import TestClient

from app.db import get_db
from app.main import create_app


def test_healthz_readyz_and_request_id_json_logging(client: TestClient, caplog) -> None:
    with caplog.at_level(logging.INFO, logger="yavar.access"):
        res = client.get("/healthz", headers={"X-Request-ID": "req-test-123"})
        assert res.status_code == 200
        assert res.json() == {"status": "ok"}
        assert res.headers["X-Request-ID"] == "req-test-123"

        assert client.get("/health").status_code == 200
        assert client.get("/api/healthz").status_code == 200

        ready_res = client.get("/readyz")
        assert ready_res.status_code == 200
        assert ready_res.json() == {"status": "ready", "database": "ok"}
        assert len(ready_res.headers["X-Request-ID"]) == 32

    from app.observability import JsonLogFormatter

    formatter = JsonLogFormatter()
    access_records = [r for r in caplog.records if r.name == "yavar.access"]
    assert access_records
    parsed = json.loads(formatter.format(access_records[-1]))
    assert parsed["method"] == "GET"
    assert parsed["path"] == "/readyz"
    assert parsed["status_code"] == 200
    assert "request_id" in parsed
    assert "duration_ms" in parsed


def test_readyz_returns_503_when_database_unavailable() -> None:
    from sqlalchemy.exc import OperationalError

    app = create_app()

    class BrokenSession:
        async def execute(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("down"))

    async def _broken_db():
        yield BrokenSession()

    app.dependency_overrides[get_db] = _broken_db
    with TestClient(app) as broken_client:
        res = broken_client.get("/readyz")
        assert res.status_code == 503
        assert res.json() == {"status": "not_ready", "database": "error"}
