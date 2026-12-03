"""Outputs API (F24). Auth required.

Markdown export and webhook delivery for session notes; Gmail sending
is OAuth-gated (Google creds + stored token required, else
not-configured). No Gmail credentials are stored in plaintext.
"""
import json
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse, Response
from sqlalchemy.orm import Session

from app.api.auth import get_current_active_user
from app.core.database import get_db
from app.models.session import InterviewSession
from app.models.user import User as UserModel
from app.services.notes.notes import draft_follow_up, notes_to_markdown
from app.services.outputs.outputs import send_gmail, send_webhook
from app.services.settings_store import get_settings

router = APIRouter()

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _load_notes(session: InterviewSession) -> dict:
    raw = getattr(session, "meeting_notes", None) or session.summary
    if not raw:
        raise HTTPException(status_code=404, detail="No meeting notes found for this session.")
    try:
        notes = json.loads(raw)
    except Exception:
        raise HTTPException(status_code=404, detail="No structured meeting notes found for this session.")
    if not isinstance(notes, dict) or "summary" not in notes:
        raise HTTPException(status_code=404, detail="No structured meeting notes found for this session.")
    return notes


def _get_session(session_id: int, db: Session, user: UserModel) -> InterviewSession:
    session = db.query(InterviewSession).filter(
        InterviewSession.id == session_id, InterviewSession.user_id == user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.get("/sessions/{session_id}/notes/export")
async def export_notes_markdown(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    session = _get_session(session_id, db, current_user)
    notes = _load_notes(session)
    md = notes_to_markdown(notes, title=f"Meeting Notes — {session.company}")
    return Response(
        content=md, media_type="text/markdown",
        headers={"Content-Disposition": f'attachment; filename="notes-{session_id}.md"'},
    )


@router.post("/sessions/{session_id}/notes/webhook")
async def deliver_notes_webhook(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    session = _get_session(session_id, db, current_user)
    notes = _load_notes(session)
    webhook_url = get_settings(current_user.settings_json).get("webhook_url", "")
    if not webhook_url:
        return JSONResponse(status_code=503, content={
            "error": "webhook_not_configured",
            "detail": "No webhook_url set in settings."})
    payload = {"session_id": session_id, "company": session.company, "notes": notes}
    try:
        result = await send_webhook(webhook_url, payload)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"webhook delivery failed: {e}")
    return result


@router.post("/sessions/{session_id}/notes/send-gmail")
async def send_notes_gmail(
    session_id: int,
    to: str,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    from app.services.calendar.google import is_configured as calendar_configured
    from app.services.calendar.google import refresh_access_token
    from app.services.calendar.tokens import encrypt_token
    from app.models.calendar_token import CalendarToken
    from app.api.calendar import _load_token

    if not _EMAIL_RE.match((to or "").strip()):
        raise HTTPException(status_code=400, detail="to must be a valid email address")
    session = _get_session(session_id, db, current_user)
    notes = _load_notes(session)
    if not calendar_configured():
        return JSONResponse(status_code=503, content={
            "error": "gmail_not_configured",
            "detail": "Google OAuth credentials are not configured."})
    tokens = _load_token(db, current_user.id)
    if not tokens or not tokens.get("access_token"):
        return JSONResponse(status_code=503, content={
            "error": "gmail_not_connected",
            "detail": "Google account is not connected. Start OAuth via /calendar/auth-url."})
    draft = draft_follow_up(notes, company=session.company)
    body = notes_to_markdown(notes, title=f"Meeting Notes — {session.company}") + "\n\n" + draft["body"]
    try:
        result = await send_gmail(tokens["access_token"], to, draft["subject"], body)
    except Exception as e:
        # Google access tokens live ~1h, so a stored token is usually
        # expired by send time. Mirror the calendar /events pattern:
        # refresh once with the stored refresh token, persist the new
        # access token encrypted, and retry the send once.
        status = getattr(getattr(e, "response", None), "status_code", None)
        if status != 401 or not tokens.get("refresh_token"):
            raise HTTPException(status_code=400, detail=f"Gmail send failed: {e}")
        try:
            refreshed = await refresh_access_token(tokens["refresh_token"])
            tokens["access_token"] = refreshed["access_token"]
            row = db.query(CalendarToken).filter(
                CalendarToken.user_id == current_user.id,
                CalendarToken.provider == "google").first()
            if row:
                row.encrypted_token = encrypt_token(json.dumps(tokens))
                db.commit()
            result = await send_gmail(tokens["access_token"], to, draft["subject"], body)
        except HTTPException:
            raise
        except Exception as e2:
            raise HTTPException(
                status_code=400,
                detail=f"Gmail send failed after token refresh ({e2}); reconnect the Google account.")
    return {"status": "sent", "gmail_id": result.get("id")}
