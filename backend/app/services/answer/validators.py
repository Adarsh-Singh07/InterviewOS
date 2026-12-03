"""Answer validators (F5).

Checks a finished answer before it is shown/stored: non-empty, within
length bounds, and free of leaked system-prompt text.
"""
from __future__ import annotations

import re

MAX_ANSWER_CHARS = 12000
MIN_ANSWER_CHARS = 1

# Phrases that only ever appear in system prompts, never in a good answer.
_LEAKED_SYSTEM_MARKERS = (
    "SYSTEM PROMPT",
    "You are an elite software engineer undergoing",
    "CRITICAL INSTRUCTIONS FOR HUMAN TONE",
    "IDENTITY ADOPTION & CONTEXT INTEGRATION",
    "Context/Resume/Previous Memory:",
)


def validate_answer(answer: str) -> dict:
    """Return {valid, issues: [...]} for a generated answer."""
    issues: list[str] = []
    text = (answer or "").strip()
    if len(text) < MIN_ANSWER_CHARS:
        issues.append("answer_empty")
    if len(text) > MAX_ANSWER_CHARS:
        issues.append("answer_too_long")
    upper = text.upper()
    for marker in _LEAKED_SYSTEM_MARKERS:
        if marker.upper() in upper:
            issues.append("leaked_system_text")
            break
    # Repetition guard: same sentence 3+ times.
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]
    if sentences:
        from collections import Counter
        most_common = Counter(sentences).most_common(1)[0]
        if most_common[1] >= 3 and len(most_common[0]) > 20:
            issues.append("repeated_sentence")
    return {"valid": not issues, "issues": issues}
