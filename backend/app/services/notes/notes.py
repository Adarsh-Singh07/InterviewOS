"""Meeting notes (F6): templates, chunking/map-reduce, follow-up drafts.

Templates change the notes recipe per mode: interview, meeting
(team), lecture (study notes). Long transcripts are chunked, each chunk
is summarised via the LLM, then a reducer merges chunk notes with
deduplication. The service takes a ``collect`` callable (the
orchestrator's generate_answer_stream collector) so it stays testable
without an LLM.
"""
from __future__ import annotations

import json
import re

TEMPLATES: dict[str, dict] = {
    "interview": {
        "id": "interview",
        "name": "Interview",
        "extra_sections": ("strengths", "improvement_areas"),
        "instruction": (
            "Focus on the candidate's answers: topics discussed, strengths "
            "demonstrated, and improvement areas. Decisions and action items "
            "are the next steps agreed with the interviewer."
        ),
    },
    "meeting": {
        "id": "meeting",
        "name": "Team Meeting",
        "extra_sections": ("risks",),
        "instruction": (
            "Capture the meeting faithfully: key points, decisions with "
            "owners where stated, action items, and risks raised."
        ),
    },
    "lecture": {
        "id": "lecture",
        "name": "Lecture / Study Notes",
        "extra_sections": ("key_definitions", "revision_points"),
        "instruction": (
            "Produce study notes: definitions, formulas and key ideas, in "
            "clear order, with anything the lecturer flagged as important. "
            "Decisions/action items are study tasks for the student."
        ),
    },
}

NOTE_KEYS = ("summary", "key_points", "decisions", "action_items")

CHUNK_CHARS = 6000
CHUNK_OVERLAP_CHARS = 500


def chunk_transcript(transcript: str, chunk_chars: int = CHUNK_CHARS,
                     overlap: int = CHUNK_OVERLAP_CHARS) -> list[str]:
    """Split a transcript into overlapping chunks for map-reduce."""
    text = transcript or ""
    if len(text) <= chunk_chars:
        return [text] if text else []
    chunks: list[str] = []
    start = 0
    while start < len(text):
        end = start + chunk_chars
        chunks.append(text[start:end])
        if end >= len(text):
            break
        start = end - overlap
    return chunks


def notes_prompt_for_chunk(chunk: str, template_id: str = "interview") -> str:
    template = TEMPLATES.get(template_id, TEMPLATES["interview"])
    return (
        "You are an expert meeting-notes assistant. Read the transcript "
        f"chunk below and return STRICT JSON only, with exactly these keys "
        "and no other text:\n"
        '{"summary": "one-paragraph summary string", '
        '"key_points": ["list of key points discussed"], '
        '"decisions": ["list of decisions made"], '
        '"action_items": ["list of action items"]}\n'
        f"Recipe: {template['instruction']}\n"
        "Return ONLY the raw JSON object, no markdown fences, no commentary.\n\n"
        f"Transcript chunk:\n{chunk}"
    )


def parse_notes_json(raw_text: str) -> dict:
    """Tolerant strict-JSON parser shared with the sessions endpoints."""
    fallback = {"summary": (raw_text or "").strip(), "key_points": [],
                "decisions": [], "action_items": []}
    text = (raw_text or "").strip()
    if not text:
        return {"summary": "", "key_points": [], "decisions": [], "action_items": []}
    fenced = re.search(r"```(?:json)?\s*(.*?)\s*```", text, flags=re.DOTALL | re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    try:
        parsed = json.loads(text)
    except Exception:
        match = re.search(r"\{.*\}", text, flags=re.DOTALL)
        if not match:
            return fallback
        try:
            parsed = json.loads(match.group(0))
        except Exception:
            return fallback
    if not isinstance(parsed, dict):
        return fallback
    notes = {
        "summary": parsed.get("summary") or "",
        "key_points": parsed.get("key_points") or [],
        "decisions": parsed.get("decisions") or [],
        "action_items": parsed.get("action_items") or [],
    }
    if not isinstance(notes["summary"], str):
        notes["summary"] = str(notes["summary"])
    for key in ("key_points", "decisions", "action_items"):
        if not isinstance(notes[key], list):
            notes[key] = [str(notes[key])] if notes[key] else []
        else:
            notes[key] = [str(item) for item in notes[key]]
    if not notes["summary"]:
        notes["summary"] = (raw_text or "").strip()
    return notes


def reduce_chunk_notes(chunk_notes: list[dict]) -> dict:
    """Merge per-chunk notes, deduping list items (case-insensitive)."""
    merged = {"summary": "", "key_points": [], "decisions": [], "action_items": []}
    summaries = []
    seen: dict[str, set[str]] = {k: set() for k in ("key_points", "decisions", "action_items")}
    for notes in chunk_notes:
        if notes.get("summary"):
            summaries.append(notes["summary"])
        for key in ("key_points", "decisions", "action_items"):
            for item in notes.get(key) or []:
                item = str(item).strip()
                if item and item.lower() not in seen[key]:
                    seen[key].add(item.lower())
                    merged[key].append(item)
    merged["summary"] = " ".join(summaries)
    return merged


async def generate_notes(transcript: str, template_id: str = "interview",
                         collect=None, model_id: str | None = None) -> dict:
    """Map-reduce notes generation.

    Short transcripts take the direct path (one LLM call); long ones are
    chunked, summarised per chunk, then reduced. ``collect`` is an async
    callable (prompt, model_id) -> str; without it, a local fallback
    returns extractive notes from the transcript itself.
    """
    chunks = chunk_transcript(transcript)
    if not chunks:
        return {"summary": "", "key_points": [], "decisions": [], "action_items": []}
    if collect is None:
        # Local fallback: first lines as key points, no LLM needed.
        lines = [ln.strip() for ln in transcript.splitlines() if ln.strip()]
        return {
            "summary": lines[0][:500] if lines else "",
            "key_points": lines[1:9],
            "decisions": [],
            "action_items": [],
        }
    chunk_notes = []
    for chunk in chunks:
        raw = await collect(notes_prompt_for_chunk(chunk, template_id), model_id)
        chunk_notes.append(parse_notes_json(raw))
    if len(chunk_notes) == 1:
        return chunk_notes[0]
    return reduce_chunk_notes(chunk_notes)


def notes_to_markdown(notes: dict, title: str = "Meeting Notes") -> str:
    """Render structured notes as Markdown (F24 export)."""
    lines = [f"# {title}", ""]
    if notes.get("summary"):
        lines += [notes["summary"], ""]
    for heading, key in (("Key Points", "key_points"), ("Decisions", "decisions"),
                         ("Action Items", "action_items")):
        items = notes.get(key) or []
        if items:
            lines.append(f"## {heading}")
            lines += [f"- {item}" for item in items]
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def draft_follow_up(notes: dict, company: str = "", candidate_name: str = "") -> dict:
    """Draft a thank-you / follow-up email from notes (F6 + F30)."""
    summary = notes.get("summary", "")
    actions = notes.get("action_items") or []
    body_lines = [
        f"Dear {company or 'Hiring Team'},",
        "",
        "Thank you for taking the time to speak with me"
        + (f" about the opportunity at {company}" if company else "")
        + ". I enjoyed learning more about the role and the team.",
        "",
    ]
    if summary:
        body_lines += [summary, ""]
    if actions:
        body_lines += ["As a next step, I will:", ""]
        body_lines += [f"- {item}" for item in actions]
        body_lines.append("")
    body_lines += [
        "Please let me know if there is anything else I can share.",
        "",
        "Best regards,",
        candidate_name or "[Your Name]",
    ]
    return {
        "subject": f"Thank you — {company}" if company else "Thank you for your time",
        "body": "\n".join(body_lines),
    }
