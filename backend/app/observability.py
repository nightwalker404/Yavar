import json
import logging
import re
import time
from contextvars import ContextVar
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import Request
from fastapi.responses import Response
from starlette.middleware.base import RequestResponseEndpoint

request_id_var: ContextVar[str] = ContextVar("request_id", default="-")

_VALID_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_ACCESS_LOGGER = logging.getLogger("yavar.access")


class JsonLogFormatter(logging.Formatter):
    """Format log records as single-line JSON with request_id correlation."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", request_id_var.get()),
            "message": record.getMessage(),
        }
        for field in (
            "method",
            "path",
            "status_code",
            "duration_ms",
            "job_id",
            "job_type",
            "attempts",
            "next_run_at",
            "error",
        ):
            val = getattr(record, field, None)
            if val is not None:
                payload[field] = val
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def configure_json_logging(level: str = "INFO") -> None:
    """Configure root and Yavar loggers to output structured JSON logs."""
    root = logging.getLogger()
    root.setLevel(getattr(logging, level.upper(), logging.INFO))

    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())
    root.handlers = [
        existing for existing in root.handlers if type(existing) is not logging.StreamHandler
    ]
    root.addHandler(handler)

    for logger_name in ("uvicorn.access", "uvicorn.error"):
        uv_logger = logging.getLogger(logger_name)
        uv_logger.handlers.clear()
        uv_logger.propagate = True


def _resolve_request_id(request: Request) -> str:
    incoming = request.headers.get("x-request-id", "").strip()
    if incoming and _VALID_REQUEST_ID_RE.match(incoming):
        return incoming
    return uuid4().hex


async def request_id_and_logging_middleware(
    request: Request,
    call_next: RequestResponseEndpoint,
) -> Response:
    """Attach X-Request-ID and emit structured JSON access logs."""
    req_id = _resolve_request_id(request)
    token = request_id_var.set(req_id)
    start = time.perf_counter()
    status_code = 500
    try:
        response = await call_next(request)
        status_code = response.status_code
        response.headers["X-Request-ID"] = req_id
        return response
    finally:
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        _ACCESS_LOGGER.info(
            "http_request",
            extra={
                "request_id": req_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": status_code,
                "duration_ms": duration_ms,
            },
        )
        request_id_var.reset(token)
