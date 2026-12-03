"""Auto Answer decider (F9).

Original design built from the gap map's boundary description: given
recent final transcript segments, decide whether the speaker is
addressing the user with a question that should be answered now.

Rules (no model call — deterministic, fast, free):
- a segment counts as a question if it ends with '?' or starts with a
  question word / "can/could/would you" phrasing;
- it is addressed to the user when it uses second-person address
  ("you", "your", the user's name if supplied) or is spoken by a
  non-user speaker (speaker id != user's speaker, when known);
- rhetorical transitions ("so, moving on", "anyway", "let's see") and
  announced lists ("first..., second...") are waited out, not answered;
- back-to-back question segments within MERGE_WINDOW_S are merged into
  one question;
- a per-session cooldown (default 8 s, from settings) blocks repeat
  answers; the frontend's fingerprint guard stays as a second layer.
"""
from __future__ import annotations

import re
import time

MERGE_WINDOW_S = 10.0
DEFAULT_COOLDOWN_S = 8.0

_QUESTION_RE = re.compile(
    r"(\?\s*$|\b(what|why|how|when|where|who|which)\b|"
    r"\b(can|could|would|will|do|did|have|are|is) you\b|"
    r"^tell me\b|^describe\b|^explain\b)", re.I)
_ADDRESSED_RE = re.compile(r"\b(you|your|yours|yourself)\b", re.I)
_WAIT_OUT_RE = re.compile(
    r"\b(moving on|anyway|let'?s (see|move|start with)|first(ly)?,?\s+(second|next)|"
    r"for example|for instance|in other words|that said)\b", re.I)
_RHETORICAL_RE = re.compile(r"^(right|okay|so|well|now)[,.\s]", re.I)

# In-memory per-session cooldown state: {session_key: last_answer_epoch}.
_last_answer_at: dict[str, float] = {}


def _is_question(text: str) -> bool:
    return bool(_QUESTION_RE.search((text or "").strip()))


def _addressed_to_user(text: str, speaker: object, user_speaker: object) -> bool:
    """Heuristic: second-person language, or a speaker other than the user."""
    if _ADDRESSED_RE.search(text or ""):
        return True
    if speaker is not None and user_speaker is not None and speaker != user_speaker:
        return True
    return False


def merge_segments(segments: list[dict], window_s: float = MERGE_WINDOW_S) -> list[dict]:
    """Merge back-to-back question segments within ``window_s`` seconds.

    Segments are dicts {text, speaker?, ts?} (ts = epoch seconds; missing
    ts values are treated as contiguous). Returns merged segments.
    """
    merged: list[dict] = []
    for seg in segments:
        text = (seg.get("text") or "").strip()
        if not text:
            continue
        if merged:
            prev = merged[-1]
            prev_ts = prev.get("ts")
            ts = seg.get("ts")
            contiguous = ts is None or prev_ts is None or (ts - prev_ts) <= window_s
            if contiguous and _is_question(text) and _is_question(prev["text"]):
                prev["text"] = (prev["text"] + " " + text).strip()
                if ts is not None:
                    prev["ts"] = ts
                continue
        merged.append({"text": text, "speaker": seg.get("speaker"), "ts": seg.get("ts")})
    return merged


def decide(segments: list[dict], session_key: str = "default",
           cooldown_s: float = DEFAULT_COOLDOWN_S,
           user_speaker: object = None, user_name: str | None = None,
           now: float | None = None) -> dict:
    """Decide whether to auto-answer the latest transcript segments.

    Returns {should_answer, question_text, confidence, reason}.
    """
    now = now if now is not None else time.time()
    last = _last_answer_at.get(session_key)
    if last is not None and (now - last) < cooldown_s:
        return {"should_answer": False, "question_text": "",
                "confidence": 0.0, "reason": "cooldown"}
    merged = merge_segments(segments)
    if not merged:
        return {"should_answer": False, "question_text": "",
                "confidence": 0.0, "reason": "no_segments"}
    latest = merged[-1]
    text = latest["text"]
    if _WAIT_OUT_RE.search(text) and not text.rstrip().endswith("?"):
        return {"should_answer": False, "question_text": "",
                "confidence": 0.0, "reason": "wait_out_list_or_transition"}
    if not _is_question(text):
        return {"should_answer": False, "question_text": "",
                "confidence": 0.0, "reason": "not_a_question"}
    addressed = _addressed_to_user(text, latest.get("speaker"), user_speaker)
    if user_name and user_name.lower() in text.lower():
        addressed = True
    confidence = 0.9 if (addressed and text.rstrip().endswith("?")) else 0.65
    if not addressed:
        # A clear question from an unknown speaker is still worth
        # answering, but at lower confidence.
        confidence = 0.55
    if confidence < 0.5:
        return {"should_answer": False, "question_text": "",
                "confidence": confidence, "reason": "low_confidence"}
    _last_answer_at[session_key] = now
    return {"should_answer": True, "question_text": text,
            "confidence": confidence, "reason": "question_addressed_to_user"}


def reset_cooldown(session_key: str = "default") -> None:
    _last_answer_at.pop(session_key, None)
