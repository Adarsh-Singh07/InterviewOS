"""Answer pipeline (F5): classify, plan, validate, badge sources.

Pure logic first: the classifier is rules-based (no LLM call) so it is
fast, deterministic and free. The planner assembles prompt context from
mode + RAG hits + profile facts; validators check a finished answer.
"""
from __future__ import annotations

import re

QUESTION_TYPES = ("behavioral", "technical", "system_design", "coding", "small_talk", "general")

_BEHAVIORAL_RE = re.compile(
    r"\b(tell me about a time|describe a (situation|time)|give an example|"
    r"how did you handle|how do you handle|conflict|challenge|difficult|"
    r"strength|weakness|failure|mistake|teamwork|leadership|deadline)\b", re.I)
_SYSTEM_DESIGN_RE = re.compile(
    r"\b(design (a|an|the)|architecture|scale|scalab|system design|"
    r"microservice|load balancer|database design|how would you design|"
    r"trade-?off|throughput|latency at scale)\b", re.I)
_CODING_RE = re.compile(
    r"\b(write (a |the )?function|write code|implement|algorithm|"
    r"reverse (a |the )?|sort (a |the )?|binary search|complexity|"
    r"data structure|leetcode|debug this|fix this code)\b", re.I)
_TECHNICAL_RE = re.compile(
    r"\b(what is|what are|explain|difference between|how does|how do|"
    r"python|java|sql|react|api|database|docker|kubernetes|machine learning|"
    r"cache|index|thread|async)\b", re.I)
_SMALL_TALK_RE = re.compile(
    r"^(hi|hello|hey|good (morning|afternoon|evening)|how are you|"
    r"how('s| is) it going|nice to meet|thanks|thank you)\b", re.I)
_QUESTION_WORDS = re.compile(
    r"\b(what|why|how|when|where|who|which|can you|could you|tell me|"
    r"describe|explain|do you|did you|have you|would you)\b", re.I)


def classify_question(text: str) -> dict:
    """Classify one transcript turn.

    Returns {is_question, question_type, confidence}. Rules first:
    question words / trailing '?' decide is_question; type by keyword
    patterns in priority order coding > system-design > behavioral >
    technical > small-talk > general.
    """
    text = (text or "").strip()
    if not text:
        return {"is_question": False, "question_type": "general", "confidence": 0.0}
    is_question = bool(_QUESTION_WORDS.search(text)) or text.endswith("?")
    if _SMALL_TALK_RE.search(text) and not is_question:
        return {"is_question": False, "question_type": "small_talk", "confidence": 0.8}
    if _CODING_RE.search(text):
        qtype, conf = "coding", 0.85
    elif _SYSTEM_DESIGN_RE.search(text):
        qtype, conf = "system_design", 0.85
    elif _BEHAVIORAL_RE.search(text):
        qtype, conf = "behavioral", 0.8
    elif _TECHNICAL_RE.search(text):
        qtype, conf = "technical", 0.75
    elif _SMALL_TALK_RE.search(text):
        qtype, conf = "small_talk", 0.7
    else:
        qtype, conf = "general", 0.6 if is_question else 0.4
    return {"is_question": is_question, "question_type": qtype, "confidence": conf}


def plan_answer(question: str, classification: dict, mode: dict,
                rag_hits: list[dict] | None, profile_facts: list[dict] | None) -> dict:
    """Decide answer shape + allowed evidence layers for a turn.

    Returns a plan dict the orchestrator prompt assembly consumes.
    """
    qtype = classification.get("question_type", "general")
    evidence_layers = []
    if mode.get("grounding") == "profile only":
        evidence_layers.append("profile")
    else:
        evidence_layers.extend(["reference files", "profile"])
    if rag_hits:
        evidence_layers.append("knowledge_base")
    diagram = qtype == "system_design"
    return {
        "question_type": qtype,
        "evidence_layers": evidence_layers,
        "diagram_requested": diagram,
        "answer_style": mode.get("voice", "adaptive"),
        "notes_recipe": mode.get("notes_recipe", "meeting"),
        "rag_hit_count": len(rag_hits or []),
        "profile_fact_count": len(profile_facts or []),
    }


def build_context_block(mode: dict, rag_hits: list[dict] | None,
                        profile_facts: list[dict] | None,
                        session_history: str = "") -> tuple[str, list[dict]]:
    """Assemble the context string + source badges for the prompt."""
    parts: list[str] = []
    badges: list[dict] = []
    if session_history:
        parts.append(session_history)
    if profile_facts:
        lines = []
        for fact in profile_facts:
            lines.append(f"- {fact.get('text', '')} (source: {fact.get('source', 'profile')})")
            badges.append({"kind": "profile", "label": fact.get("source", "profile")})
        parts.append("PROFILE FACTS (cite these, do not invent others):\n" + "\n".join(lines))
    if rag_hits:
        lines = []
        for hit in rag_hits:
            lines.append(hit.get("text", ""))
            badges.append({"kind": "knowledge_base", "label": hit.get("source", "knowledge_base")})
        parts.append("SEMANTIC KNOWLEDGE BASE HITS:\n" + "\n".join(lines))
    return "\n---\n".join(parts), badges
