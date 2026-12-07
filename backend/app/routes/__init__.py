from app.routes.auth import router as auth_router
from app.routes.debts import router as debts_router
from app.routes.reports import router as reports_router
from app.routes.tags import router as tags_router
from app.routes.transactions import router as transactions_router

__all__ = [
    "auth_router",
    "debts_router",
    "reports_router",
    "tags_router",
    "transactions_router",
]
