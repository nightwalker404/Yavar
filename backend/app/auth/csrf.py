from fastapi import Request
from fastapi.responses import JSONResponse, Response
from starlette.middleware.base import RequestResponseEndpoint

from app.config import get_settings

WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


async def enforce_csrf_and_json(
    request: Request,
    call_next: RequestResponseEndpoint,
) -> Response:
    """Require a custom header and JSON-only payloads on write requests."""
    if request.method in WRITE_METHODS:
        settings = get_settings()
        csrf_header = request.headers.get(settings.csrf_header_name, "").strip()
        if not csrf_header:
            return JSONResponse(
                status_code=403,
                content={"detail": f"Missing required {settings.csrf_header_name} header"},
            )

        content_type = request.headers.get("content-type", "")
        media_type = content_type.split(";", 1)[0].strip().lower()
        content_length = request.headers.get("content-length")
        has_body = bool(
            request.headers.get("transfer-encoding")
            or (content_length is not None and content_length != "0")
        )
        if media_type and media_type != "application/json":
            return JSONResponse(
                status_code=415,
                content={"detail": "Content-Type must be application/json"},
            )
        if has_body and media_type != "application/json":
            return JSONResponse(
                status_code=415,
                content={"detail": "Content-Type must be application/json"},
            )

    return await call_next(request)
