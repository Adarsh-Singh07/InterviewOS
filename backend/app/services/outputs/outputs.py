"""Outputs (F24): Markdown export, webhook delivery, Gmail sending.

- Markdown export is pure (notes dict -> .md text).
- Webhook posts the notes payload to a user-configured URL from
  settings; no URL configured = clear error, nothing is sent.
- Gmail sending is OAuth-gated: it only runs when Google OAuth creds
  exist and the user has a stored token; otherwise it returns
  not-configured. Gmail credentials are never stored in plaintext
  (see services/calendar/tokens).
"""
from __future__ import annotations

import base64
from email.message import EmailMessage

import httpx

from app.services.notes.notes import notes_to_markdown

GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"


async def send_webhook(webhook_url: str, payload: dict, timeout: float = 15.0) -> dict:
    """POST the payload to the user's webhook URL."""
    if not webhook_url:
        raise ValueError("webhook_url is not configured in settings")
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(webhook_url, json=payload)
        resp.raise_for_status()
        return {"status": resp.status_code, "delivered": True}


def build_gmail_message(to: str, subject: str, body: str) -> str:
    """Build a base64url-encoded raw Gmail message."""
    msg = EmailMessage()
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    return base64.urlsafe_b64encode(msg.as_bytes()).decode()


async def send_gmail(access_token: str, to: str, subject: str, body: str) -> dict:
    """Send one email via the Gmail API with an OAuth access token."""
    raw = build_gmail_message(to, subject, body)
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            GMAIL_SEND_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            json={"raw": raw},
        )
        resp.raise_for_status()
        return resp.json()
