"""Local agent CLI router (F36) — experimental, desktop-context only.

Routes a coding prompt to a locally installed agent CLI (codex or
opencode) behind a settings flag that defaults OFF. Strict command
allowlisting: only the two CLI names, no shell, fixed argument list,
60 s timeout. If the flag is off or no CLI is installed, the caller
gets a clear not-available result — nothing is executed.

This is experimental: it shells out to a local tool the user installed,
so it only makes sense on a machine where those CLIs exist (primarily
the desktop context, not a hosted backend).
"""
from __future__ import annotations

import shutil
import subprocess

ALLOWED_CLIS = {"codex", "opencode"}
TIMEOUT_S = 60


def is_available(cli: str, enabled: bool) -> bool:
    return bool(enabled) and cli in ALLOWED_CLIS and shutil.which(cli) is not None


def run_agent_cli(cli: str, prompt: str, enabled: bool = False,
                  timeout_s: int = TIMEOUT_S) -> dict:
    """Invoke an agent CLI with a prompt; returns {available, output, ...}."""
    if not enabled:
        return {"available": False, "reason": "agent_cli_disabled",
                "output": "", "errors": "Agent CLI routing is disabled in settings."}
    if cli not in ALLOWED_CLIS:
        return {"available": False, "reason": "cli_not_allowlisted",
                "output": "", "errors": f"CLI '{cli}' is not allowlisted."}
    if shutil.which(cli) is None:
        return {"available": False, "reason": "cli_not_installed",
                "output": "", "errors": f"CLI '{cli}' is not installed on this machine."}
    try:
        proc = subprocess.run(
            [cli, prompt], capture_output=True, text=True, timeout=timeout_s,
        )
        return {
            "available": True,
            "reason": "ok",
            "output": (proc.stdout or "")[:8000],
            "errors": (proc.stderr or "")[:2000],
            "returncode": proc.returncode,
        }
    except subprocess.TimeoutExpired:
        return {"available": True, "reason": "timeout", "output": "",
                "errors": f"agent CLI timed out after {timeout_s}s"}
    except Exception as e:
        return {"available": True, "reason": "error", "output": "", "errors": str(e)}
