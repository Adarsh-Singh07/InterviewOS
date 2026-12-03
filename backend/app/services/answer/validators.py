"""Answer validators (F5).

Checks a finished answer before it is shown/stored: non-empty, within
length bounds, and free of leaked system-prompt text.

Also owns answer formatting hygiene: models sometimes emit markdown even
when the prompt says plain text, so :func:`sanitize_answer` strips any
residual markdown from the finished answer (headings, bold/italic markers,
hashtags, backticks, emoji labels, em-dashes) while preserving fenced code
blocks — including ```mermaid diagrams, which the frontend renders as
diagrams. The sanitized text is what gets stored and shown, so the overlay,
the phone mirror and any read-aloud path all see clean plain text.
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

_FENCE_RE = re.compile(r"```(\w*)\n([\s\S]*?)```")
_HEADING_RE = re.compile(r"^#{1,6}\s+", re.M)
_HASHTAG_RE = re.compile(r"(?<![\w#])#(?=[A-Za-z])")
_BOLD_RE = re.compile(r"(\*\*|__)(.+?)\1")
_ITALIC_ASTERISK_RE = re.compile(r"(?<![\w*])\*([^*\n]+?)\*(?![\w*])")
_ITALIC_UNDERSCORE_RE = re.compile(r"(?<![\w_])_([^_\n]+?)_(?![\w_])")
_STRIKE_RE = re.compile(r"~~(.+?)~~")
_INLINE_CODE_RE = re.compile(r"`([^`\n]+?)`")
_LINK_RE = re.compile(r"\[([^\]\n]+)\]\([^)\n]*\)")
_ANSWER_LABEL_RE = re.compile(
    r"^\s*(?:⭐\s*)?(?:\*\*Answer:\*\*|__Answer:__|Answer:)\s*", re.M)
_LEADING_LABEL_RE = re.compile(r"^\s*⭐\s*", re.M)
_BLOCKQUOTE_RE = re.compile(r"^>\s?", re.M)
_HRULE_RE = re.compile(r"^\s*(---+|\*\*\*+|___+)\s*$", re.M)
_ASTERISK_BULLET_RE = re.compile(r"^(\s*)[*+]\s+", re.M)
_EMDASH_RE = re.compile(r"\s—\s")
_ENDASH_RE = re.compile(r"\s–\s")


def _sanitize_prose(text: str) -> str:
    """Strip markdown from a prose chunk (no fenced blocks inside)."""
    text = _ANSWER_LABEL_RE.sub("", text)
    text = _LEADING_LABEL_RE.sub("", text)
    text = _HEADING_RE.sub("", text)
    text = _HASHTAG_RE.sub("", text)
    text = _HRULE_RE.sub("", text)
    text = _BLOCKQUOTE_RE.sub("", text)
    text = _ASTERISK_BULLET_RE.sub(r"\1- ", text)
    text = _STRIKE_RE.sub(r"\1", text)
    text = _BOLD_RE.sub(r"\2", text)
    text = _ITALIC_ASTERISK_RE.sub(r"\1", text)
    text = _ITALIC_UNDERSCORE_RE.sub(r"\1", text)
    text = _INLINE_CODE_RE.sub(r"\1", text)
    text = _LINK_RE.sub(r"\1", text)
    text = _EMDASH_RE.sub(", ", text)
    text = _ENDASH_RE.sub(", ", text)
    # Collapse runs of blank lines; trim trailing space per line.
    lines = [line.rstrip() for line in text.split("\n")]
    out: list[str] = []
    blank_run = 0
    for line in lines:
        if line.strip() == "":
            blank_run += 1
            if blank_run > 1:
                continue
        else:
            blank_run = 0
        out.append(line)
    return "\n".join(out).strip()


def sanitize_answer(answer: str) -> str:
    """Return the answer with residual markdown stripped from its prose.

    Fenced code blocks (```mermaid diagrams and ```code samples) are kept
    verbatim; only the prose around them is cleaned. Idempotent: running
    it twice changes nothing the second time.
    """
    text = answer or ""
    if not text.strip():
        return ""
    parts: list[tuple[str, str]] = []
    last = 0
    for m in _FENCE_RE.finditer(text):
        if m.start() > last:
            parts.append(("prose", text[last:m.start()]))
        parts.append(("fence", m.group(0)))
        last = m.end()
    if last < len(text):
        parts.append(("prose", text[last:]))
    cleaned = [
        _sanitize_prose(content) if kind == "prose" else content
        for kind, content in parts
    ]
    # Drop empty prose parts left behind by the cleaning, keep fences.
    return "\n\n".join(p for p in cleaned if p.strip()).strip()


def find_markdown_leaks(answer: str) -> list[str]:
    """Return issue codes for markdown still visible in an answer."""
    issues: list[str] = []
    text = answer or ""
    prose = _FENCE_RE.sub("", text)
    if re.search(r"^#{1,6}\s+\S", prose, re.M):
        issues.append("markdown_heading")
    if re.search(r"(?<![\w#])#[A-Za-z]", prose):
        issues.append("markdown_hashtag")
    if "**" in prose or "__" in prose:
        issues.append("markdown_bold")
    if _ITALIC_ASTERISK_RE.search(prose):
        issues.append("markdown_italic")
    if "`" in prose:
        issues.append("markdown_backticks")
    if "⭐" in prose or re.search(r"^\s*Answer:", prose, re.M):
        issues.append("answer_label_leak")
    return issues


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
    issues.extend(find_markdown_leaks(text))
    return {"valid": not issues, "issues": issues}
