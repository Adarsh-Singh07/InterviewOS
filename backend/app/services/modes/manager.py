"""Mode resolution and prompt assembly (F15).

Built-in modes come from ``builtin.py``; custom modes are rows in the
``custom_modes`` table (see app.models.custom_mode). The orchestrator
calls :func:`build_system_prompt` with the active mode id; unknown ids
fall back to the technical-interview default.
"""
from __future__ import annotations

from app.services.modes.builtin import BUILTIN_MODES, DEFAULT_MODE_ID, get_builtin_mode


def custom_mode_to_dict(row) -> dict:
    return {
        "id": f"custom:{row.id}",
        "name": row.name,
        "description": "Custom mode.",
        "user_role": "user",
        "system_channel": "speaker",
        "voice": row.voice or "first-person script",
        "grounding": "reference files",
        "silence_text": row.silence_text or "",
        "notes_recipe": "meeting",
        "system_prompt": row.system_prompt,
        "grounding_notes": row.grounding_notes or "",
        "custom": True,
    }


def resolve_mode(mode_id: str | None, custom_rows=None) -> dict:
    """Resolve a mode id to its definition dict.

    ``custom:<id>`` ids are looked up in ``custom_rows`` (CustomMode rows
    for the current user); anything else is a built-in id.
    """
    if mode_id and mode_id.startswith("custom:"):
        for row in (custom_rows or []):
            if f"custom:{row.id}" == mode_id:
                return custom_mode_to_dict(row)
        return dict(BUILTIN_MODES[DEFAULT_MODE_ID])
    return dict(get_builtin_mode(mode_id))


def build_system_prompt(mode_id: str | None, context: str = "",
                        custom_instructions: str = "",
                        custom_rows=None) -> str:
    """Assemble the full system prompt for the active mode."""
    mode = resolve_mode(mode_id, custom_rows)
    parts = [mode["system_prompt"]]
    grounding_notes = mode.get("grounding_notes")
    if grounding_notes:
        parts.append(f"\nMode grounding notes:\n{grounding_notes}")
    parts.append(
        f"\nContext/Resume/Previous Memory:\n{context}\n\n"
        f"Custom Instructions:\n{custom_instructions}"
    )
    # Product-wide answer format contract (F5): plain text only, so the
    # answer reads cleanly on the overlay, on the phone mirror, and aloud.
    # Applies to every mode, including custom modes.
    parts.append(
        "\nANSWER FORMAT (applies to every answer): Write the answer in plain "
        "text only. No hashtags, no asterisks, no markdown headings, no bold "
        "or italic markers, no backticks, no emoji, and no leading label such "
        "as 'Answer:'. Use short paragraphs of two to three lines. If a list "
        "helps, use plain numbered lines like '1. First point.' If a diagram "
        "would help for a system design question, put a single ```mermaid "
        "fenced block at the very end, after the plain-text answer."
        "\nANSWER VOICE (applies to every answer): Answer like a human in "
        "the interview, not like a textbook. Speak in the first person, as "
        "the candidate, in simple everyday words. Keep it short enough to "
        "say aloud in one breath — a few sentences, not an essay — and "
        "match the length the user asked for. Say only what fits the "
        "question; do not pad, do not lecture, and do not repeat the "
        "question back. Ground every claim in the provided context "
        "(resume, job description, notes, screen context): use the user's "
        "real projects, numbers and experience. Never invent experience, "
        "skills or stories that are not in the context. If the facts do "
        "not cover the question, say what you do know in one line and "
        "stop — do not fill the gap with made-up detail."
    )
    return "\n".join(parts)


def notes_recipe_for_mode(mode_id: str | None, custom_rows=None) -> str:
    return resolve_mode(mode_id, custom_rows).get("notes_recipe", "meeting")
