"""Post-call workflow + dynamic actions (F30).

Suggested next actions for a session, computed from its notes:
send a thank-you, review weak answers, schedule a follow-up, or
revisit decisions. Each action carries the data the frontend needs to
perform it. A lightweight transcript detector also flags live action
moments ("schedule a follow-up", "send the doc", "note this decision").
"""
from __future__ import annotations

import re

_LIVE_ACTION_PATTERNS = (
    (r"\b(schedule|book|set up) (a )?follow[- ]?up\b", "schedule_follow_up", "Schedule a follow-up"),
    (r"\b(send|share|email) (me |us |the )?(the )?doc(ument)?\b", "send_document", "Send the document"),
    (r"\b(note|remember|write down) (this )?decision\b", "note_decision", "Note this decision"),
    (r"\b(send|email) (me |us )?the (details|link|offer)\b", "send_follow_up", "Send the follow-up"),
)


def detect_live_actions(text: str) -> list[dict]:
    """Detect actionable moments in a final transcript segment."""
    actions = []
    for pattern, action_id, label in _LIVE_ACTION_PATTERNS:
        if re.search(pattern, text or "", flags=re.I):
            actions.append({"id": action_id, "label": label, "text": text.strip()[:200]})
    return actions


def suggested_actions(session, notes: dict | None) -> list[dict]:
    """Suggested next actions for a finished session."""
    notes = notes or {}
    actions: list[dict] = []
    actions.append({
        "id": "send_thank_you",
        "label": "Send thank-you",
        "needs": {"company": getattr(session, "company", ""), "notes": notes},
    })
    if notes.get("action_items"):
        actions.append({
            "id": "review_action_items",
            "label": "Review action items",
            "needs": {"action_items": notes["action_items"]},
        })
    # Weak answers: key points phrased as improvement areas are a proxy.
    summary = (notes.get("summary") or "").lower()
    if "improve" in summary or "weak" in summary or "unclear" in summary:
        actions.append({
            "id": "review_weak_answers",
            "label": "Review weak answers",
            "needs": {"summary": notes.get("summary", "")},
        })
    actions.append({
        "id": "schedule_follow_up",
        "label": "Schedule follow-up",
        "needs": {"company": getattr(session, "company", "")},
    })
    if notes.get("decisions"):
        actions.append({
            "id": "revisit_decisions",
            "label": "Revisit decisions",
            "needs": {"decisions": notes["decisions"]},
        })
    return actions
