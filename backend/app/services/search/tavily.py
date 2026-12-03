"""Web search via Tavily (F31).

Resolution order: Tavily when TAVILY_API_KEY is set; otherwise the
service reports itself as not configured and callers fall back (the
endpoint returns a 503-style {error: "search_not_configured"} body).
The key is read from env only and never logged or returned.
"""
from __future__ import annotations

import httpx

from app.core.config import settings

TAVILY_SEARCH_URL = "https://api.tavily.com/search"


class SearchNotConfigured(Exception):
    """Raised when no search provider is configured."""


def is_configured() -> bool:
    return bool(settings.TAVILY_API_KEY)


async def search_web(query: str, max_results: int = 5) -> list[dict]:
    """Search the web; returns [{title, url, snippet, published_date?}]."""
    query = (query or "").strip()
    if not query:
        return []
    if not is_configured():
        raise SearchNotConfigured("TAVILY_API_KEY is not set")
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            TAVILY_SEARCH_URL,
            json={
                "api_key": settings.TAVILY_API_KEY,
                "query": query,
                "max_results": max(1, min(max_results, 10)),
                "search_depth": "basic",
            },
        )
        resp.raise_for_status()
        data = resp.json()
    results = []
    for item in data.get("results", []) or []:
        results.append({
            "title": item.get("title", ""),
            "url": item.get("url", ""),
            "snippet": item.get("content", "")[:500],
            "published_date": item.get("published_date"),
        })
    return results
