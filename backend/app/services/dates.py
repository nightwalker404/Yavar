from datetime import datetime
from zoneinfo import ZoneInfo

from app.db import ensure_utc

TEHRAN_TZ = ZoneInfo("Asia/Tehran")


def to_tehran_local_date(occurred_at: datetime) -> str:
    """Compute Tehran local date (YYYY-MM-DD) from a UTC datetime."""
    utc_dt = ensure_utc(occurred_at)
    return utc_dt.astimezone(TEHRAN_TZ).date().isoformat()
