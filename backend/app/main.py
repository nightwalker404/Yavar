from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.middleware.base import RequestResponseEndpoint
from starlette.staticfiles import StaticFiles

from app.auth.csrf import enforce_csrf_and_json
from app.config import get_settings
from app.db import get_db
from app.observability import configure_json_logging, request_id_and_logging_middleware
from app.routes.ai import router as ai_router
from app.routes.auth import router as auth_router
from app.routes.debts import router as debts_router
from app.routes.insights import router as insights_router
from app.routes.rates import router as rates_router
from app.routes.reports import router as reports_router
from app.routes.settings import router as settings_router
from app.routes.tags import router as tags_router
from app.routes.transactions import router as transactions_router


def _build_api_router() -> APIRouter:
    router = APIRouter()

    @router.get("/health", tags=["health"])
    @router.get("/healthz", tags=["health"])
    async def healthz() -> dict[str, str]:
        """Liveness probe."""
        return {"status": "ok"}

    @router.get("/readyz", tags=["health"])
    async def readyz(db: Annotated[AsyncSession, Depends(get_db)]) -> Response:
        """Readiness probe verifying database connectivity."""
        try:
            await db.execute(text("SELECT 1"))
            return JSONResponse({"status": "ready", "database": "ok"})
        except SQLAlchemyError:
            return JSONResponse(
                status_code=503,
                content={"status": "not_ready", "database": "error"},
            )

    router.include_router(auth_router)
    router.include_router(tags_router)
    router.include_router(transactions_router)
    router.include_router(reports_router)
    router.include_router(debts_router)
    router.include_router(insights_router)
    router.include_router(rates_router)
    router.include_router(settings_router)
    router.include_router(ai_router)
    return router


def _mount_frontend(app: FastAPI) -> None:
    settings = get_settings()
    dist_dir = settings.frontend_dist_dir.resolve()
    if not settings.is_production or not dist_dir.is_dir():
        return

    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    index_file = dist_dir / "index.html"

    @app.middleware("http")
    async def _spa_html_navigation(
        request: Request,
        call_next: RequestResponseEndpoint,
    ) -> Response:
        if request.method in {"GET", "HEAD"}:
            path = request.url.path
            is_api = (
                path == "/api"
                or path.startswith("/api/")
                or path in {"/health", "/healthz", "/readyz"}
            )
            if not is_api and not path.startswith("/assets/"):
                rel = path.lstrip("/")
                if rel:
                    candidate = (dist_dir / rel).resolve()
                    if candidate.is_relative_to(dist_dir) and candidate.is_file():
                        headers = {"Cache-Control": "no-cache"} if rel == "sw.js" else None
                        return FileResponse(candidate, headers=headers)
                accept = request.headers.get("accept", "").lower()
                if (path == "/" or "text/html" in accept) and index_file.is_file():
                    return FileResponse(index_file)
        return await call_next(request)

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str) -> FileResponse:
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")

        if index_file.is_file():
            return FileResponse(index_file)
        raise HTTPException(status_code=404, detail="Frontend build not found")


def create_app() -> FastAPI:
    """Create and configure the async FastAPI application."""
    settings = get_settings()
    configure_json_logging(settings.log_level)

    application = FastAPI(title="Yavar API", version="0.2.0")
    application.middleware("http")(enforce_csrf_and_json)

    api_router = _build_api_router()
    application.include_router(api_router)
    application.include_router(api_router, prefix="/api", include_in_schema=False)

    _mount_frontend(application)
    application.middleware("http")(request_id_and_logging_middleware)
    return application


app = create_app()
