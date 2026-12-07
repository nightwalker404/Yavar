from app.routes.ai import router as ai_router
from app.routes.auth import router as auth_router
from app.routes.debts import router as debts_router
from app.routes.insights import router as insights_router
from app.routes.rates import router as rates_router
from app.routes.reports import router as reports_router
from app.routes.settings import router as settings_router
from app.routes.tags import router as tags_router
from app.routes.transactions import router as transactions_router

__all__ = [
    "ai_router",
    "auth_router",
    "debts_router",
    "insights_router",
    "rates_router",
    "reports_router",
    "settings_router",
    "tags_router",
    "transactions_router",
]
