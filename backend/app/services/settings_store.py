"""Per-user settings (F17).

Settings live in the ``users.settings_json`` JSON column (added via the
init pattern in app.main). Secrets are never stored here — provider keys
stay in server env vars. Only known keys are accepted on update; unknown
keys are dropped so a bad client cannot smuggle arbitrary data in.
"""
from __future__ import annotations

DEFAULT_SETTINGS: dict = {
    "theme": "dark",
    "default_model_id": "gemini-2.5-flash-lite",
    "stt_language": "en",
    "stt_engine": "deepgram",
    "auto_answer_enabled": False,
    "auto_answer_cooldown_seconds": 8,
    "auto_answer_share_transcripts": False,
    "stealth_undetectable": False,
    "shortcuts": {
        "toggle_overlay": "CommandOrControl+Alt+I",
        "focus_ask": "CommandOrControl+Alt+A",
        "capture_screen_ask": "CommandOrControl+Shift+Enter",
        "dictate": "CommandOrControl+Shift+D",
        "reset_cancel": "CommandOrControl+R",
    },
    "agent_cli_enabled": False,
    "model_warmup_enabled": False,
    "webhook_url": "",
    "gmail_enabled": False,
}

# Key -> expected type (bool/str/int/dict). Used to validate updates.
_KNOWN_KEYS: dict[str, type] = {
    "theme": str,
    "default_model_id": str,
    "stt_language": str,
    "stt_engine": str,
    "auto_answer_enabled": bool,
    "auto_answer_cooldown_seconds": int,
    "auto_answer_share_transcripts": bool,
    "stealth_undetectable": bool,
    "shortcuts": dict,
    "agent_cli_enabled": bool,
    "model_warmup_enabled": bool,
    "webhook_url": str,
    "gmail_enabled": bool,
}

_ALLOWED_THEMES = {"dark", "light", "system"}
_ALLOWED_STT_ENGINES = {"deepgram", "groq", "openai", "local"}


def get_settings(stored: dict | None) -> dict:
    """Merge stored settings over defaults; unknown stored keys dropped."""
    merged = dict(DEFAULT_SETTINGS)
    merged["shortcuts"] = dict(DEFAULT_SETTINGS["shortcuts"])
    for key, value in (stored or {}).items():
        if key not in _KNOWN_KEYS:
            continue
        if key == "shortcuts" and isinstance(value, dict):
            merged["shortcuts"].update(value)
        elif isinstance(value, _KNOWN_KEYS[key]):
            merged[key] = value
    return merged


def apply_update(stored: dict | None, update: dict) -> dict:
    """Validate an update dict and return the new stored settings dict."""
    current = dict(stored or {})
    for key, value in (update or {}).items():
        if key not in _KNOWN_KEYS or not isinstance(value, _KNOWN_KEYS[key]):
            continue
        if key == "theme" and value not in _ALLOWED_THEMES:
            continue
        if key == "stt_engine" and value not in _ALLOWED_STT_ENGINES:
            continue
        if key == "auto_answer_cooldown_seconds" and not (0 <= value <= 120):
            continue
        if key == "shortcuts":
            merged_shortcuts = dict(current.get("shortcuts") or {})
            merged_shortcuts.update({k: v for k, v in value.items() if isinstance(v, str)})
            current["shortcuts"] = merged_shortcuts
            continue
        current[key] = value
    return current
