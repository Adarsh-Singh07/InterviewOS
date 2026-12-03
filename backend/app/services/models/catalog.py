"""Local model management (F37).

A small catalogue (name, purpose, size, local path, sha256) for the
models the backend lazy-loads, plus hashed download verification and a
warm-up function that loads the embedding + fallback STT models on
startup when enabled by settings. No new heavy dependencies.
"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path

CATALOG: list[dict] = [
    {
        "id": "bge-small-en-v1.5",
        "purpose": "embeddings",
        "size": "~130 MB",
        "model_name": "BAAI/bge-small-en-v1.5",
        "sha256": None,  # fastembed verifies its own cache; see notes below.
        "local_path": "~/.cache/fastembed",
    },
    {
        "id": "whisper-tiny",
        "purpose": "stt_fallback",
        "size": "~75 MB",
        "model_name": "tiny",
        "sha256": None,
        "local_path": "~/.cache/huggingface/hub",
    },
]


def list_models() -> list[dict]:
    """Catalogue entries with a best-effort local-presence flag."""
    out = []
    for entry in CATALOG:
        path = Path(os.path.expanduser(entry["local_path"]))
        out.append({**entry, "present_locally": path.exists()})
    return out


def verify_file_hash(path: str, expected_sha256: str) -> bool:
    """SHA-256 verification for a downloaded model file."""
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().lower() == expected_sha256.lower()


def warmup() -> dict:
    """Load the embedding + fallback STT models now (startup warm-up).

    Returns {embeddings: ok/failed, stt: ok/failed}. Never raises: a
    failed load is reported, not fatal, matching the lazy-load pattern.
    """
    status: dict[str, str] = {}
    try:
        from app.services.memory.qdrant_client import _get_embedding_model
        status["embeddings"] = "ok" if _get_embedding_model() is not None else "failed"
    except Exception as e:
        status["embeddings"] = f"failed: {e}"
    try:
        from faster_whisper import WhisperModel
        WhisperModel("tiny", device="cpu", compute_type="int8")
        status["stt"] = "ok"
    except Exception as e:
        status["stt"] = f"failed: {e}"
    return status
