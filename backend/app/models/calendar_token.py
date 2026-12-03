"""Encrypted OAuth token storage (F25 calendar, F24 Gmail).

One row per user per provider. The token JSON is encrypted with a key
derived from SECRET_KEY (see app.services.calendar.tokens); plaintext
tokens are never stored.
"""
from sqlalchemy import Column, Integer, String, Text, ForeignKey, DateTime
from sqlalchemy.sql import func
from app.core.database import Base


class CalendarToken(Base):
    __tablename__ = "calendar_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    provider = Column(String, default="google", nullable=False)
    encrypted_token = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
