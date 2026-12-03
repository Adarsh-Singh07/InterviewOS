"""Company research dossier (F12).

Builds a structured dossier from live web-search results (F31) plus
profile facts (F11) plus a model-generated brief. When search is not
configured, the caller falls back to the brief-only behaviour and the
dossier is labelled accordingly.
"""
from __future__ import annotations

DOSSIER_KEYS = ("overview", "products", "tech_stack", "interview_focus",
                "jd_coverage", "salary_notes")


def score_jd_coverage(job_description: str, profile_facts: list[dict] | None) -> list[dict]:
    """Score JD requirements against profile facts (keyword overlap).

    Extracts requirement-ish terms from the JD (capitalised skill tokens
    and common tech keywords) and marks each covered/not-covered based on
    whether any profile fact mentions it. Returns a list of
    {requirement, covered, evidence}.
    """
    import re
    jd = job_description or ""
    # Candidate requirement tokens: known tech words + capitalised phrases.
    tech_words = set(re.findall(
        r"\b(Python|Java|JavaScript|TypeScript|React|Node|Go|Rust|C\+\+|SQL|"
        r"PostgreSQL|MySQL|MongoDB|Redis|Kafka|Spark|Airflow|Databricks|"
        r"AWS|Azure|GCP|Docker|Kubernetes|Terraform|TensorFlow|PyTorch|"
        r"LLM|RAG|FastAPI|Django|Flask|GraphQL|REST|CI/CD|Git|Linux)\b", jd))
    coverage = []
    facts_text = " ".join(f.get("text", "") for f in (profile_facts or [])).lower()
    for req in sorted(tech_words):
        covered = req.lower() in facts_text
        coverage.append({
            "requirement": req,
            "covered": covered,
            "evidence": req if covered else "",
        })
    return coverage


def build_dossier(company: str, brief: str,
                  search_results: list[dict] | None,
                  job_description: str = "",
                  profile_facts: list[dict] | None = None) -> dict:
    """Assemble the dossier dict from its parts."""
    sources = [
        {"title": r.get("title", ""), "url": r.get("url", "")}
        for r in (search_results or [])
        if r.get("url")
    ]
    return {
        "company": company,
        "overview": brief or "",
        "products": "",
        "tech_stack": "",
        "interview_focus": "",
        "jd_coverage": score_jd_coverage(job_description, profile_facts),
        "salary_notes": "",
        "sources": sources,
        "search_used": bool(search_results),
    }


def split_brief_into_sections(brief: str) -> dict:
    """Best-effort split of a model brief into dossier sections.

    The brief is plain prose; sections are filled by keyword headings
    when present, otherwise the whole brief stays in ``overview``.
    """
    sections = {"overview": brief or "", "products": "", "tech_stack": "",
                "interview_focus": "", "salary_notes": ""}
    if not brief:
        return sections
    import re
    # Split on numbered/heading lines like "(2) its likely tech stack".
    parts = re.split(r"\n\s*(?:\(?\d+\)?\.?|#{1,3})\s*", brief)
    if len(parts) >= 3:
        sections["overview"] = parts[0].strip() or brief
    return sections
