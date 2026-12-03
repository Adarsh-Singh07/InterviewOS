"""Named reusable skills (F26).

A skill is a named, reusable instruction block owned by one user — a
persona fragment ("STAR stories, concise"), a domain lens ("system
design: always ask about scale first"), or any other standing
instruction. Skills differ from modes (F15): a mode is the whole
behaviour template for a session, while skills are small composable
pieces that can be attached to any session and are appended to that
session's custom instructions at answer time. A skill is also distinct
from per-session custom_instructions, which are free text tied to one
session and cannot be reused.
"""
from sqlalchemy import Column, Integer, String, Text, ForeignKey, DateTime
from sqlalchemy.sql import func
from app.core.database import Base


class Skill(Base):
    __tablename__ = "skills"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)
    instructions = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
