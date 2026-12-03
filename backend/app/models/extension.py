"""Registered extensions (F35).

An extension is a named webhook subscriber owned by one user: it
declares a webhook URL and the events it may receive, and the backend
delivers those events to it. Extensions never run code inside this
backend — delivery is an outbound HTTPS POST of a JSON event payload,
and the permissions broker in ``app.services.extensions.registry``
enforces that an extension only ever receives the events it was
granted. That is the whole extension model by design: adding arbitrary
code execution would need a sandbox this backend does not have.
"""
from sqlalchemy import Boolean, Column, Integer, String, Text, ForeignKey, DateTime, JSON
from sqlalchemy.sql import func
from app.core.database import Base


class Extension(Base):
    __tablename__ = "extensions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(100), nullable=False)
    version = Column(String(20), nullable=False, default="1.0.0")
    description = Column(Text, nullable=True)
    webhook_url = Column(Text, nullable=False)
    # JSON list of granted event names, subset of ALLOWED_EVENTS in the
    # registry service. This is the permissions broker's record.
    permissions = Column(JSON, nullable=True)
    enabled = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
