"""Meeting notes package (F6)."""
from app.services.notes.notes import (
    TEMPLATES,
    chunk_transcript,
    draft_follow_up,
    generate_notes,
    notes_prompt_for_chunk,
    notes_to_markdown,
    parse_notes_json,
    reduce_chunk_notes,
)

__all__ = [
    "TEMPLATES", "chunk_transcript", "draft_follow_up", "generate_notes",
    "notes_prompt_for_chunk", "notes_to_markdown", "parse_notes_json",
    "reduce_chunk_notes",
]
