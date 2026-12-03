"""Cloud Whisper STT engines (F3): OpenAI + Groq.

Both speak the OpenAI-compatible ``/audio/transcriptions`` API over
httpx, so no extra SDK surface is needed at import time. The Groq SDK
is not imported here; the HTTP endpoint is equivalent for file uploads.
Audio arrives as the frontend's MediaRecorder webm bytes.
"""
from __future__ import annotations

import httpx

from app.core.config import settings

OPENAI_TRANSCRIBE_URL = "https://api.openai.com/v1/audio/transcriptions"
GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions"


async def _transcribe_via_http(url: str, api_key: str, audio_bytes: bytes,
                               language: str = "en") -> str:
    if not api_key:
        raise ValueError("API key not configured for transcription")
    files = {"file": ("audio.webm", audio_bytes, "audio/webm")}
    data = {"model": "whisper-large-v3-turbo", "language": language,
            "response_format": "text"}
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(url, headers={"Authorization": f"Bearer {api_key}"},
                                 files=files, data=data)
        resp.raise_for_status()
        text = resp.text.strip()
    # Groq with response_format=text returns plain text; OpenAI the same.
    return text


async def transcribe_openai_whisper(audio_bytes: bytes, language: str = "en") -> str:
    """Transcribe with OpenAI Whisper API (uses OPENAI_API_KEY)."""
    return await _transcribe_via_http(
        OPENAI_TRANSCRIBE_URL, settings.OPENAI_API_KEY or "", audio_bytes, language)


async def transcribe_groq_whisper(audio_bytes: bytes, language: str = "en") -> str:
    """Transcribe with Groq Whisper API (uses GROQ_API_KEY)."""
    return await _transcribe_via_http(
        GROQ_TRANSCRIBE_URL, settings.GROQ_API_KEY or "", audio_bytes, language)


# Failover ladder order (F3): Deepgram -> Groq Whisper -> OpenAI Whisper
# -> local faster-whisper. The ladder is exercised in deepgram_client.py.
CLOUD_ENGINES = ("groq", "openai")
