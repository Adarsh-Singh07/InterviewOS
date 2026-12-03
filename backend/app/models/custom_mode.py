"""User-created custom modes (F15).

A custom mode is a named behaviour template: a system-prompt template
plus grounding notes, voice and silence text. Built-in modes live in
``app.services.modes.builtin``; only custom modes are rows in this table.
"""
from sqlalchemy import Column, Integer, String, Text, ForeignKey, DateTime
from sqlalchemy.sql import func
from app.core.database import Base


class CustomMode(Base):
    __tablename__ = "custom_modes"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String, nullable=False)
    system_prompt = Column(Text, nullable=False)
    grounding_notes = Column(Text, nullable=True)
    voice = Column(String, default="first-person script", nullable=True)
    silence_text = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
