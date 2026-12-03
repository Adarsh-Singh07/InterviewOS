"""Google Calendar client (F25).

OAuth flow scaffolding + upcoming-events listing over httpx. When the
client id/secret env vars are absent the service reports itself as not
configured and the endpoints return a clear not-configured error.
"""
from __future__ import annotations

import httpx

from app.core.config import settings

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
SCOPES = [
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/gmail.send",
]


class CalendarNotConfigured(Exception):
    pass


def is_configured() -> bool:
    return bool(settings.GOOGLE_CALENDAR_CLIENT_ID and settings.GOOGLE_CALENDAR_CLIENT_SECRET)


def auth_url(redirect_uri: str, state: str) -> str:
    """Build the Google OAuth consent URL."""
    if not is_configured():
        raise CalendarNotConfigured("GOOGLE_CALENDAR_CLIENT_ID/SECRET are not set")
    params = {
        "client_id": settings.GOOGLE_CALENDAR_CLIENT_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    query = httpx.QueryParams(params)
    return f"{AUTH_URL}?{query}"


async def exchange_code(code: str, redirect_uri: str) -> dict:
    """Exchange an auth code for tokens (access + refresh)."""
    if not is_configured():
        raise CalendarNotConfigured("GOOGLE_CALENDAR_CLIENT_ID/SECRET are not set")
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(TOKEN_URL, data={
            "code": code,
            "client_id": settings.GOOGLE_CALENDAR_CLIENT_ID,
            "client_secret": settings.GOOGLE_CALENDAR_CLIENT_SECRET,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        })
        resp.raise_for_status()
        return resp.json()


async def refresh_access_token(refresh_token: str) -> dict:
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(TOKEN_URL, data={
            "refresh_token": refresh_token,
            "client_id": settings.GOOGLE_CALENDAR_CLIENT_ID,
            "client_secret": settings.GOOGLE_CALENDAR_CLIENT_SECRET,
            "grant_type": "refresh_token",
        })
        resp.raise_for_status()
        return resp.json()


async def list_upcoming_events(access_token: str, max_results: int = 10) -> list[dict]:
    """List upcoming events; returns [{id, summary, start, end, ...}]."""
    from datetime import datetime, timezone

    now = datetime.now(timezone.utc).isoformat()
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(
            EVENTS_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            params={"timeMin": now, "maxResults": max_results,
                    "singleEvents": True, "orderBy": "startTime"},
        )
        resp.raise_for_status()
        data = resp.json()
    events = []
    for item in data.get("items", []) or []:
        events.append({
            "id": item.get("id"),
            "summary": item.get("summary", ""),
            "start": (item.get("start") or {}).get("dateTime") or (item.get("start") or {}).get("date"),
            "end": (item.get("end") or {}).get("dateTime") or (item.get("end") or {}).get("date"),
            "description": item.get("description", ""),
            "attendees": [a.get("email", "") for a in item.get("attendees", []) or []],
        })
    return events
