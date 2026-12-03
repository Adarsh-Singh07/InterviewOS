"""Minimal extension system (F35): registry + permissions broker +
webhook dispatch. Original code, no third-party extension host.

What this is: a user registers a named extension with a webhook URL
and a list of granted events. When that event happens, the backend
POSTs ``{"event", "extension", "payload"}`` to the URL. The
permissions broker is the allowlist below: an extension receives an
event only if the event is in its stored ``permissions`` and the
extension is enabled.

What this deliberately is NOT: a code-execution host. Extensions run
no code in this process — no dynamic imports, no eval, no subprocess.
Arbitrary extension code would need sandboxing (isolated workers,
resource limits, capability confinement) that this backend does not
have; a webhook-only model is the safe minimum that is still useful
(send notes to another tool, log sessions externally).

Failure modes: delivery never raises and never fails the triggering
request — a down/slow webhook is recorded as ``delivered: False``
with the error, and the caller proceeds. Webhook URLs are
user-configured (the user points the extension at their own service),
so no SSRF guard is applied here, matching the F24 webhook behaviour.
"""
from __future__ import annotations

import re

import httpx

# The only events an extension may subscribe to. Keep this list small:
# every new event is a new data flow out of the backend and must be
# reviewed before it is added here.
ALLOWED_EVENTS: tuple[str, ...] = ("notes.generated", "session.created")

_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _\-]{0,63}$")
_VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
_MAX_DESCRIPTION_CHARS = 1000
_DISPATCH_TIMEOUT_S = 5.0


def extension_to_dict(row) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "version": row.version,
        "description": row.description or "",
        "webhook_url": row.webhook_url,
        "permissions": list(row.permissions or []),
        "enabled": bool(row.enabled),
    }


def validate_manifest(name: str, version: str, webhook_url: str,
                      permissions) -> list[str]:
    """Validate an extension registration. Returns errors (empty = valid)."""
    errors: list[str] = []
    if not (name or "").strip() or not _NAME_RE.match(name.strip()):
        errors.append(
            "name must start with a letter or digit and contain only "
            "letters, digits, spaces, '-' or '_' (max 64 chars)")
    if not (version or "").strip() or not _VERSION_RE.match(version.strip()):
        errors.append("version must be semantic (e.g. 1.0.0)")
    url = (webhook_url or "").strip()
    if not url.startswith(("http://", "https://")):
        errors.append("webhook_url must be an http(s) URL")
    perms = permissions or []
    if not isinstance(perms, list) or not all(isinstance(p, str) for p in perms):
        errors.append("permissions must be a list of event names")
    else:
        unknown = sorted(set(perms) - set(ALLOWED_EVENTS))
        if unknown:
            errors.append(f"unknown permissions: {unknown} (allowed: {list(ALLOWED_EVENTS)})")
    return errors


async def dispatch_event(db, user_id: int, event: str, payload: dict,
                         timeout: float = _DISPATCH_TIMEOUT_S) -> list[dict]:
    """Deliver ``event`` to the user's enabled extensions granted it.

    Returns one result per attempted delivery:
    {extension_id, name, delivered, status? | error?}. Never raises:
    a failed delivery is a result, not an exception, so event dispatch
    can never break the request that triggered it.
    """
    if event not in ALLOWED_EVENTS:
        return []
    try:
        from app.models.extension import Extension

        rows = db.query(Extension).filter(
            Extension.user_id == user_id,
            Extension.enabled == True).all()  # noqa: E712 (SQLAlchemy)
    except Exception as e:
        print(f"Warning: extension dispatch could not load registry: {e}")
        return []
    results: list[dict] = []
    for row in rows:
        # Enforced in Python as well as in the query above, so the broker
        # holds even if the query filter is ever bypassed.
        if not row.enabled:
            continue
        if event not in (row.permissions or []):
            continue
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(row.webhook_url, json={
                    "event": event,
                    "extension": row.name,
                    "payload": payload,
                })
                resp.raise_for_status()
            results.append({"extension_id": row.id, "name": row.name,
                            "delivered": True, "status": resp.status_code})
        except Exception as e:
            results.append({"extension_id": row.id, "name": row.name,
                            "delivered": False, "error": str(e)})
    return results
