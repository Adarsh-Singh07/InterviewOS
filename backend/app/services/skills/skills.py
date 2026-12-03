"""Named reusable skills (F26): pure helpers, no database access.

A skill is a named instruction block. :func:`render_skills_text` turns
the skills attached to a session into the text appended to that
session's custom instructions at answer time (see
``app.api.stream.manual_generate_answer``). Rows are duck-typed
(``.id`` / ``.name`` / ``.description`` / ``.instructions``) so these
helpers stay testable without a database.
"""
from __future__ import annotations

MAX_NAME_CHARS = 100
MAX_INSTRUCTIONS_CHARS = 8000
MAX_DESCRIPTION_CHARS = 1000


def skill_to_dict(row) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "description": row.description or "",
        "instructions": row.instructions,
    }


def validate_skill_fields(name: str, instructions: str,
                          description: str | None = None) -> list[str]:
    """Return a list of validation errors (empty = valid)."""
    errors: list[str] = []
    if not (name or "").strip():
        errors.append("name is required")
    elif len(name.strip()) > MAX_NAME_CHARS:
        errors.append(f"name is too long (max {MAX_NAME_CHARS} chars)")
    if not (instructions or "").strip():
        errors.append("instructions are required")
    elif len(instructions.strip()) > MAX_INSTRUCTIONS_CHARS:
        errors.append(f"instructions are too long (max {MAX_INSTRUCTIONS_CHARS} chars)")
    if description and len(description) > MAX_DESCRIPTION_CHARS:
        errors.append(f"description is too long (max {MAX_DESCRIPTION_CHARS} chars)")
    return errors


def render_skills_text(rows) -> str:
    """Render attached skills as instruction blocks for the prompt.

    Returns "" when no skills are attached. Each block is labelled with
    the skill name so the model can tell reusable persona instructions
    apart from the session's own custom instructions.
    """
    blocks = []
    for row in rows or []:
        instructions = (row.instructions or "").strip()
        if not instructions:
            continue
        blocks.append(f"Skill '{row.name}':\n{instructions}")
    return "\n\n".join(blocks)
