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
    return "\n".join(parts)


def notes_recipe_for_mode(mode_id: str | None, custom_rows=None) -> str:
    return resolve_mode(mode_id, custom_rows).get("notes_recipe", "meeting")
