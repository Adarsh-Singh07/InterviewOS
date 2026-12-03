"""Agent CLI router package (F36)."""
from app.services.agents.router import ALLOWED_CLIS, is_available, run_agent_cli

__all__ = ["ALLOWED_CLIS", "is_available", "run_agent_cli"]
