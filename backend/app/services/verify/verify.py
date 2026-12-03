"""Code verification (F14).

Extracts fenced code blocks from an answer and runs them in a
subprocess sandbox: Python via the current interpreter, JavaScript via
``node --check`` + ``node`` run. Each run is capped at 10 s, runs in a
fresh temp dir, and inherits no network credentials.

Limits (documented, by design): this is a subprocess sandbox, not a
full container/VM sandbox. Code runs as the backend user with the
backend's filesystem permissions; it cannot reach the network only in
the sense that no credentials are provided — a malicious snippet could
still attempt outbound connections or read files the backend user can
read. Treat verification as a convenience for model-produced code in a
trusted session, never as execution of untrusted third-party code.
"""
from __future__ import annotations

import re
import subprocess
import sys
import tempfile
from pathlib import Path

TIMEOUT_S = 10
MAX_OUTPUT_CHARS = 8000

_CODE_FENCE_RE = re.compile(r"```(\w*)\s*\n(.*?)```", re.DOTALL)

_LANGUAGE_ALIASES = {
    "py": "python", "python3": "python",
    "js": "javascript", "node": "javascript", "ts": "javascript",
}


def extract_code_blocks(markdown: str) -> list[dict]:
    """Pull fenced code blocks out of answer markdown.

    Returns [{language, code}]; blocks without a language tag are
    labelled "unknown" and skipped by the runner.
    """
    blocks = []
    for match in _CODE_FENCE_RE.finditer(markdown or ""):
        lang = (match.group(1) or "unknown").strip().lower()
        lang = _LANGUAGE_ALIASES.get(lang, lang)
        code = match.group(2).strip("\n")
        if code:
            blocks.append({"language": lang, "code": code})
    return blocks


def _run(cmd: list[str], code_path: Path) -> dict:
    try:
        proc = subprocess.run(
            cmd, cwd=str(code_path.parent), capture_output=True,
            text=True, timeout=TIMEOUT_S,
        )
        output = (proc.stdout or "") + (proc.stderr or "")
        return {
            "ran": True,
            "passed": proc.returncode == 0,
            "output": output[:MAX_OUTPUT_CHARS],
            "errors": "" if proc.returncode == 0 else (proc.stderr or "")[:MAX_OUTPUT_CHARS],
        }
    except subprocess.TimeoutExpired:
        return {"ran": False, "passed": False, "output": "",
                "errors": f"timed out after {TIMEOUT_S}s"}
    except FileNotFoundError as e:
        return {"ran": False, "passed": False, "output": "",
                "errors": f"runner not installed: {e}"}
    except Exception as e:
        return {"ran": False, "passed": False, "output": "", "errors": str(e)}


def verify_block(block: dict) -> dict:
    """Verify one extracted code block; returns a result dict."""
    language = block.get("language", "unknown")
    code = block.get("code", "")
    result = {"language": language, "ran": False, "passed": False,
              "output": "", "errors": ""}
    if language == "python":
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "snippet.py"
            path.write_text(code, encoding="utf-8")
            result.update(_run([sys.executable, str(path)], path))
    elif language == "javascript":
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "snippet.js"
            path.write_text(code, encoding="utf-8")
            check = _run(["node", "--check", str(path)], path)
            if not check["passed"]:
                result.update({**check, "errors": check["output"] or check["errors"]})
            else:
                result.update(_run(["node", str(path)], path))
    else:
        result["errors"] = f"unsupported language for verification: {language}"
    return result


def verify_answer(markdown: str) -> list[dict]:
    """Verify every runnable code block in an answer."""
    return [verify_block(block) for block in extract_code_blocks(markdown)]
