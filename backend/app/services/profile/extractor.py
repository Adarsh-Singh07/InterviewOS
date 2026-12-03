"""Profile intelligence (F11): extractor, evidence linking, validator.

The extractor is rules-based (section headings + skill lexicon) so it
works without an LLM call; the LLM resume parser in the orchestrator
can feed it richer text. Every fact cites its source document, and the
validator flags claims with no supporting document.
"""
from __future__ import annotations

import re

SKILL_LEXICON = (
    "Python|Java|JavaScript|TypeScript|React|Node.js|FastAPI|Django|Flask|"
    "SQL|PostgreSQL|MySQL|MongoDB|Redis|Kafka|Spark|PySpark|Airflow|Databricks|"
    "AWS|Azure|GCP|Docker|Kubernetes|Terraform|Git|Linux|TensorFlow|PyTorch|"
    "scikit-learn|Pandas|NumPy|LLM|RAG|LangChain|GraphQL|REST|CI/CD|Snowflake"
)

_SECTION_RE = re.compile(
    r"(?im)^\s*(skills|experience|work experience|projects|education)\s*[:\-]?\s*$")


def _split_sections(text: str) -> dict[str, str]:
    sections: dict[str, str] = {}
    matches = list(_SECTION_RE.finditer(text or ""))
    for i, m in enumerate(matches):
        key = m.group(1).lower().replace("work experience", "experience")
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        sections[key] = text[start:end].strip()
    return sections


def extract_facts(resume_text: str, source: str) -> list[dict]:
    """Parse resume text into structured facts with source citations.

    Each fact: {kind, text, source}. Kinds: skill, experience, project,
    education, summary.
    """
    facts: list[dict] = []
    text = resume_text or ""
    sections = _split_sections(text)
    skills = sorted(set(re.findall(rf"\b({SKILL_LEXICON})\b", text, flags=re.I)),
                    key=str.lower)
    for skill in skills:
        facts.append({"kind": "skill", "text": skill, "source": source})
    for kind in ("experience", "projects", "education"):
        body = sections.get(kind, "")
        if not body:
            continue
        # One fact per non-empty line/bullet, capped for sanity.
        lines = [ln.strip(" -•\t") for ln in body.splitlines() if ln.strip()]
        for line in lines[:20]:
            facts.append({"kind": kind.rstrip("s"), "text": line[:300], "source": source})
    if not sections and text.strip():
        facts.append({"kind": "summary", "text": text.strip()[:500], "source": source})
    return facts


def facts_for_question(facts: list[dict], question: str, limit: int = 8) -> list[dict]:
    """Return the profile facts most relevant to a question (term overlap)."""
    words = set(re.findall(r"[a-z0-9+#.]+", (question or "").lower()))
    if not words:
        return facts[:limit]
    scored = []
    for fact in facts:
        fact_words = set(re.findall(r"[a-z0-9+#.]+", fact["text"].lower()))
        scored.append((len(words & fact_words), fact))
    scored.sort(key=lambda pair: -pair[0])
    return [fact for score, fact in scored if score > 0][:limit] or facts[:limit]


def validate_claims(claims: list[str], facts: list[dict]) -> list[dict]:
    """Flag claims with no supporting document fact.

    Returns [{claim, supported, evidence}]; a claim is supported when
    its distinctive words (length >= 4) overlap a fact's text.
    """
    results = []
    for claim in claims:
        claim_words = {w for w in re.findall(r"[a-z0-9+#.]+", (claim or "").lower()) if len(w) >= 4}
        evidence = ""
        for fact in facts:
            fact_words = set(re.findall(r"[a-z0-9+#.]+", fact["text"].lower()))
            if claim_words and claim_words & fact_words:
                evidence = fact["source"]
                break
        results.append({"claim": claim, "supported": bool(evidence), "evidence": evidence})
    return results
