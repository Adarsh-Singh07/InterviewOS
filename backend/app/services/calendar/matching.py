"""Session <-> calendar-event matching (F23, backend half).

Scores a calendar event (or meeting title) against the user's sessions
by company/title word overlap and start-time proximity, and returns the
best match. Pure logic; the endpoint supplies the sessions.
"""
from __future__ import annotations

import re
from datetime import datetime

_WORD_RE = re.compile(r"[a-z0-9]+")
STOPWORDS = {"meeting", "interview", "call", "sync", "chat", "with", "the", "a", "an", "and"}


def _words(text: str) -> set[str]:
    return {w for w in _WORD_RE.findall((text or "").lower()) if w not in STOPWORDS and len(w) > 2}


def _parse_time(value) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except Exception:
        return None


def score_match(title: str, start_time, session) -> float:
    """Score one session against an event: 0-1, higher is better."""
    title_words = _words(title)
    session_words = _words(getattr(session, "company", "") or "") | _words(
        getattr(session, "job_description", "") or "")
    overlap = len(title_words & session_words)
    score = 0.0
    if title_words and overlap:
        score += 0.6 * (overlap / len(title_words))
    event_time = _parse_time(start_time)
    created = _parse_time(getattr(session, "created_at", None))
    if event_time and created:
        # Sessions are created around the meeting; proximity within a
        # day is a strong signal, within a week a weak one.
        delta_hours = abs((event_time - created).total_seconds()) / 3600
        if delta_hours <= 24:
            score += 0.4
        elif delta_hours <= 24 * 7:
            score += 0.15
    return score


def match_session(title: str, start_time, sessions: list) -> dict | None:
    """Return {session_id, company, score} for the best match, or None."""
    best = None
    best_score = 0.0
    for session in sessions:
        score = score_match(title, start_time, session)
        if score > best_score:
            best_score = score
            best = session
    if best is None or best_score < 0.2:
        return None
    return {"session_id": best.id, "company": best.company, "score": round(best_score, 3)}
