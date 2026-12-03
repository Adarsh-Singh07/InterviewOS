"""LLM provider registry (F8).

One streaming function per provider behind a common signature
``stream(model_id, prompt, system_prompt) -> async iterator[str]``.
Providers added in phase 2: Anthropic Claude, local Ollama, and a
generic OpenAI-compatible endpoint (covers DeepSeek/OpenRouter/LiteLLM/
NVIDIA NIM-style APIs in one stroke). Keys come from env vars only.
"""
from __future__ import annotations

import json

import httpx

from app.core.config import settings

ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages"
ANTHROPIC_VERSION = "2023-06-01"

# model_id -> (provider, display name)
NEW_MODELS = [
    {"id": "claude-sonnet-4-5", "name": "Claude Sonnet 4.5 (Anthropic)", "provider": "anthropic"},
    {"id": "llama3.1:8b", "name": "Llama 3.1 8B (Ollama, local)", "provider": "ollama"},
    {"id": "openai-compat-default", "name": "Custom OpenAI-compatible", "provider": "openai_compat"},
]

PROVIDER_CONFIGURED = {
    "anthropic": lambda: bool(settings.ANTHROPIC_API_KEY),
    "ollama": lambda: bool(settings.OLLAMA_BASE_URL),
    "openai_compat": lambda: bool(settings.OPENAI_COMPAT_BASE_URL),
}


def is_provider_configured(provider: str) -> bool:
    check = PROVIDER_CONFIGURED.get(provider)
    return bool(check()) if check else False


async def stream_with_anthropic(model_id: str, prompt: str, system_prompt: str):
    if not settings.ANTHROPIC_API_KEY:
        raise ValueError("Anthropic API key not configured")
    headers = {
        "Content-Type": "application/json",
        "x-api-key": settings.ANTHROPIC_API_KEY,
        "anthropic-version": ANTHROPIC_VERSION,
    }
    payload = {
        "model": model_id,
        "max_tokens": 1024,
        "system": system_prompt,
        "messages": [{"role": "user", "content": prompt}],
        "stream": True,
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        async with client.stream("POST", ANTHROPIC_API_URL, json=payload, headers=headers) as r:
            r.raise_for_status()
            async for line in r.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data_str = line[6:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    event = json.loads(data_str)
                except Exception:
                    continue
                if event.get("type") == "content_block_delta":
                    delta = event.get("delta", {})
                    if delta.get("type") == "text_delta" and delta.get("text"):
                        yield delta["text"]


async def stream_with_ollama(model_id: str, prompt: str, system_prompt: str):
    base = (settings.OLLAMA_BASE_URL or "http://localhost:11434").rstrip("/")
    payload = {
        "model": model_id,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": prompt},
        ],
        "stream": True,
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        async with client.stream("POST", f"{base}/api/chat", json=payload) as r:
            r.raise_for_status()
            async for line in r.aiter_lines():
                if not line.strip():
                    continue
                try:
                    chunk = json.loads(line)
                except Exception:
                    continue
                content = (chunk.get("message") or {}).get("content")
                if content:
                    yield content
                if chunk.get("done"):
                    break


async def stream_with_openai_compat(model_id: str, prompt: str, system_prompt: str):
    """Generic OpenAI-compatible chat-completions endpoint."""
    base = (settings.OPENAI_COMPAT_BASE_URL or "").rstrip("/")
    if not base:
        raise ValueError("OpenAI-compatible base URL not configured")
    headers = {"Content-Type": "application/json"}
    if settings.OPENAI_COMPAT_API_KEY:
        headers["Authorization"] = f"Bearer {settings.OPENAI_COMPAT_API_KEY}"
    # "openai-compat-default" is the registry alias; the real model name
    # comes from OPENAI_COMPAT_MODEL.
    real_model = settings.OPENAI_COMPAT_MODEL if model_id == "openai-compat-default" else model_id
    payload = {
        "model": real_model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.4,
        "max_tokens": 1024,
        "stream": True,
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        async with client.stream("POST", f"{base}/chat/completions", json=payload, headers=headers) as r:
            r.raise_for_status()
            async for line in r.aiter_lines():
                if line.startswith("data: "):
                    data_str = line[6:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                        content = chunk["choices"][0]["delta"].get("content")
                        if content:
                            yield content
                    except Exception:
                        pass
