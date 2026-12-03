"""Outputs package (F24)."""
from app.services.notes.notes import notes_to_markdown
from app.services.outputs.outputs import build_gmail_message, send_gmail, send_webhook

__all__ = ["build_gmail_message", "notes_to_markdown", "send_gmail", "send_webhook"]
