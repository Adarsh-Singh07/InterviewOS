"""Calendar API (F25). Auth required.

Google Calendar only. OAuth tokens are stored encrypted (Fernet with a
key derived from SECRET_KEY). When Google creds are absent every
endpoint returns a clear not-configured error.
"""
import json

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy.orm import Session

from app.api.auth import get_current_active_user
from app.core.config import settings
from app.core.database import get_db
from app.models.calendar_token import CalendarToken
from app.models.user import User as UserModel
from app.services.calendar.google import (
    CalendarNotConfigured,
    auth_url,
    exchange_code,
    is_configured,
    list_upcoming_events,
    refresh_access_token,
)
from app.services.calendar.tokens import decrypt_token, encrypt_token

router = APIRouter()


def _redirect_uri() -> str:
    return settings.GOOGLE_OAUTH_REDIRECT_URI or "http://localhost:8000/api/v1/calendar/callback"


def _not_configured():
    return JSONResponse(
        status_code=503,
        content={"error": "calendar_not_configured",
                 "detail": "Google Calendar is not configured (GOOGLE_CALENDAR_CLIENT_ID/SECRET)."},
    )


def _load_token(db: Session, user_id: int) -> dict | None:
    row = db.query(CalendarToken).filter(
        CalendarToken.user_id == user_id, CalendarToken.provider == "google").first()
    if not row:
        return None
    try:
        return json.loads(decrypt_token(row.encrypted_token))
    except Exception:
        return None


@router.get("/auth-url")
async def start_oauth(current_user: UserModel = Depends(get_current_active_user)):
    if not is_configured():
        return _not_configured()
    try:
        url = auth_url(_redirect_uri(), state=str(current_user.id))
    except CalendarNotConfigured:
        return _not_configured()
    return {"auth_url": url}


@router.get("/callback")
async def oauth_callback(code: str = Query(...), state: str = Query(...),
                         db: Session = Depends(get_db)):
    """OAuth callback. ``state`` carries the user id (no session store)."""
    if not is_configured():
        return _not_configured()
    try:
        user_id = int(state)
    except ValueError:
        raise HTTPException(status_code=400, detail="invalid state")
    try:
        tokens = await exchange_code(code, _redirect_uri())
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"token exchange failed: {e}")
    row = db.query(CalendarToken).filter(
        CalendarToken.user_id == user_id, CalendarToken.provider == "google").first()
    encrypted = encrypt_token(json.dumps(tokens))
    if row:
        row.encrypted_token = encrypted
    else:
        row = CalendarToken(user_id=user_id, provider="google", encrypted_token=encrypted)
        db.add(row)
    db.commit()
    return {"status": "connected", "provider": "google"}


@router.get("/events")
async def upcoming_events(
    max_results: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    if not is_configured():
        return _not_configured()
    tokens = _load_token(db, current_user.id)
    if not tokens:
        return JSONResponse(status_code=503, content={
            "error": "calendar_not_connected",
            "detail": "Google Calendar is not connected. Start OAuth via /calendar/auth-url."})
    access_token = tokens.get("access_token")
    try:
        events = await list_upcoming_events(access_token, max_results=max_results)
    except Exception as e:
        status = getattr(getattr(e, "response", None), "status_code", None)
        if status == 401 and tokens.get("refresh_token"):
            try:
                refreshed = await refresh_access_token(tokens["refresh_token"])
                tokens["access_token"] = refreshed["access_token"]
                row = db.query(CalendarToken).filter(
                    CalendarToken.user_id == current_user.id,
                    CalendarToken.provider == "google").first()
                if row:
                    row.encrypted_token = encrypt_token(json.dumps(tokens))
                    db.commit()
                events = await list_upcoming_events(tokens["access_token"], max_results=max_results)
            except Exception as e2:
                raise HTTPException(status_code=400, detail=f"failed to list events: {e2}")
        else:
            raise HTTPException(status_code=400, detail=f"failed to list events: {e}")
    return {"events": events}
