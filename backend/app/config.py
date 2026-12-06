import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent
load_dotenv(ROOT_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    app_env: str
    database_url: str
    session_cookie_name: str
    session_ttl_days: int
    rate_limit_max_attempts: int
    rate_limit_window_seconds: int
    csrf_header_name: str
    frontend_dist_dir: Path

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


@lru_cache
def get_settings() -> Settings:
    default_db_path = ROOT_DIR / "data" / "yavar.db"
    app_env = os.getenv("APP_ENV", "development").strip().lower()
    database_url = os.getenv("DATABASE_URL", f"sqlite:///{default_db_path}").strip()
    return Settings(
        app_env=app_env,
        database_url=database_url,
        session_cookie_name="yavar_session",
        session_ttl_days=30,
        rate_limit_max_attempts=5,
        rate_limit_window_seconds=600,
        csrf_header_name="X-Requested-With",
        frontend_dist_dir=ROOT_DIR / "frontend" / "dist",
    )
