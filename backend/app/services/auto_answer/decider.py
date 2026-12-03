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
  answers;
- a new-content fingerprint (hash of the normalised question text)
  blocks answering the same question twice in a session, even after
  the cooldown expires — the server-side counterpart of the frontend's
  fingerprint guard, so the gate holds for every client, not just the
  web UI.
"""
from __future__ import annotations

import hashlib
import re
import time

MERGE_WINDOW_S = 10.0
DEFAULT_COOLDOWN_S = 8.0
MAX_FINGERPRINTS_PER_SESSION = 100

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

# In-memory per-session fingerprints of answered questions:
# {session_key: {fingerprint_hex: answered_epoch}}. Bounded per session
# (oldest evicted) so a long session cannot grow this without limit.
# Like the cooldown, this state is process-local: a restart clears it,
# and it is not shared across workers. The frontend keeps its own
# fingerprint guard as a second layer.
_seen_fingerprints: dict[str, dict[str, float]] = {}


def question_fingerprint(text: str) -> str:
    """New-content fingerprint for a question: sha256 of the normalised
    text (lowercased, punctuation/whitespace collapsed). Two wordings
    that differ only in case, punctuation or spacing share a fingerprint;
    a genuinely different question does not."""
    normalised = re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).strip()
    normalised = re.sub(r"\s+", " ", normalised)
    return hashlib.sha256(normalised.encode("utf-8")).hexdigest()


def _remember_fingerprint(session_key: str, fingerprint: str, now: float) -> None:
    seen = _seen_fingerprints.setdefault(session_key, {})
    seen[fingerprint] = now
    while len(seen) > MAX_FINGERPRINTS_PER_SESSION:
        oldest = min(seen, key=seen.get)
        del seen[oldest]


def _already_answered(session_key: str, fingerprint: str) -> bool:
    return fingerprint in _seen_fingerprints.get(session_key, {})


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
    # New-content gate: the same question (same fingerprint) is never
    # answered twice in one session, even after the cooldown expires.
    fingerprint = question_fingerprint(text)
    if _already_answered(session_key, fingerprint):
        return {"should_answer": False, "question_text": text,
                "confidence": confidence, "reason": "duplicate_question"}
    _last_answer_at[session_key] = now
    _remember_fingerprint(session_key, fingerprint, now)
    return {"should_answer": True, "question_text": text,
            "confidence": confidence, "reason": "question_addressed_to_user"}


def reset_cooldown(session_key: str = "default") -> None:
    _last_answer_at.pop(session_key, None)
    _seen_fingerprints.pop(session_key, None)
