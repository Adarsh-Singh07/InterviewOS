"""RAG reranker (F7).

Lightweight, dependency-free reranking: blend the vector score with a
term-overlap score between the query and each hit's text. A cross-encoder
is attempted only if ``sentence_transformers`` happens to be installed;
it is never required and never downloaded by this module.
"""
from __future__ import annotations

import re

_WORD_RE = re.compile(r"[a-z0-9+#.]{3,}")


def _term_overlap(query: str, text: str) -> float:
    q = set(_WORD_RE.findall((query or "").lower()))
    if not q:
        return 0.0
    t = set(_WORD_RE.findall((text or "").lower()))
    return len(q & t) / len(q)


def rerank(query: str, hits: list[dict], top_n: int = 5) -> list[dict]:
    """Rerank vector hits; returns the top ``top_n`` with a combined score.

    Each hit keeps its original keys plus ``rerank_score``. Vector score
    (0-1) counts 70%, term overlap 30%.
    """
    scored = []
    for hit in hits:
        vector_score = float(hit.get("score") or 0.0)
        overlap = _term_overlap(query, hit.get("text", ""))
        combined = 0.7 * vector_score + 0.3 * overlap
        scored.append({**hit, "rerank_score": combined})
    scored.sort(key=lambda h: -h["rerank_score"])
    return scored[:top_n]


def keyword_fallback(query: str, candidates: list[dict], top_n: int = 5) -> list[dict]:
    """Pure term-overlap ranking over candidate payloads.

    Used when every vector score is low: returns candidates ranked by
    query-term overlap, each with ``score`` set to the overlap value.
    """
    scored = []
    for cand in candidates:
        overlap = _term_overlap(query, cand.get("text", ""))
        if overlap > 0:
            scored.append({**cand, "score": overlap})
    scored.sort(key=lambda h: -h["score"])
    return scored[:top_n]
