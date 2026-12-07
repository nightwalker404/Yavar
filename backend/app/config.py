from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: Literal["development", "production", "test"] = "development"
    secret_key: str = "change-me-to-a-long-random-secret"
    database_url: str = "postgresql+asyncpg://yavar:yavar@127.0.0.1:5432/yavar"
    postgres_user: str = "yavar"
    postgres_password: str = "yavar"
    postgres_db: str = "yavar"
    log_level: str = "INFO"

    session_cookie_name: str = "yavar_session"
    session_ttl_days: int = 30
    allow_registration: bool = True
    rate_limit_max_attempts: int = 5
    rate_limit_window_seconds: int = 600
    csrf_header_name: str = "X-Requested-With"
    frontend_dist_dir: Path = ROOT_DIR / "frontend" / "dist"

    worker_poll_seconds: float = 2.0
    job_timeout_seconds: float = 120.0
    job_max_retries: int = 3
    job_backoff_base_seconds: int = 30
    insights_recompute_cooldown_seconds: int = 600
    insights_nightly_hour_tehran: int = 2

    default_rate_source: str = "market_ir"
    fx_open_er_api_url: str = "https://open.er-api.com/v6/latest/USD"
    fx_fallback_api_url: str = (
        "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json"
    )
    fx_wallex_markets_url: str = "https://api.wallex.ir/v1/markets"
    fx_http_timeout_seconds: float = 10.0

    ai_http_timeout_seconds: float = 45.0
    ai_default_model: str = "gpt-4o-mini"

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings loaded from environment / .env."""
    return Settings()
