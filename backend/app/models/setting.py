from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, utcnow


class UserSetting(Base):
    __tablename__ = "settings"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    display_currency: Mapped[str] = mapped_column(String(8), nullable=False, default="TOMAN")
    ai_base_url: Mapped[str | None] = mapped_column(String(500), nullable=True, default=None)
    ai_api_key: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    ai_model: Mapped[str | None] = mapped_column(String(120), nullable=True, default=None)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
