"""Profile API (F11). Auth required.

GET /api/v1/profile returns the extracted profile facts (from the
user's resume documents), claim validation, and indexed-repo status
(best-effort Qdrant scroll for github: sources).
"""
from fastapi import APIRouter, Depends

from app.api.auth import get_current_active_user
from app.core.database import get_db
from app.models.document import Document
from app.models.user import User as UserModel
from app.services.profile.extractor import extract_facts, validate_claims
from sqlalchemy.orm import Session

router = APIRouter()


@router.get("")
async def get_profile(
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    docs = db.query(Document).filter(
        Document.user_id == current_user.id,
        Document.file_type == "resume",
    ).all()
    facts: list[dict] = []
    documents_info = []
    for doc in docs:
        text = doc.extracted_text or ""
        source = f"resume:{doc.filename}"
        facts.extend(extract_facts(text, source))
        documents_info.append({"id": doc.id, "filename": doc.filename})
    # Claim validation: each distinct fact text is a claim; supported
    # when another document corroborates it, or it is the only source.
    claims = sorted({f["text"] for f in facts if f["kind"] in ("experience", "project")})
    validation = validate_claims(claims, facts)
    indexed_repos: list[str] = []
    try:
        from app.services.memory.qdrant_client import client, COLLECTION_NAME
        from qdrant_client.http import models as qmodels

        scrolled, _ = client.scroll(
            collection_name=COLLECTION_NAME,
            scroll_filter=qmodels.Filter(must=[
                qmodels.FieldCondition(key="user_id", match=qmodels.MatchValue(value=current_user.id)),
            ]),
            limit=200,
            with_payload=True,
        )
        indexed_repos = sorted({
            p.payload.get("source", "") for p in scrolled
            if str(p.payload.get("source", "")).startswith("github:")
        })
    except Exception:
        indexed_repos = []
    return {
        "facts": facts,
        "documents": documents_info,
        "claim_validation": validation,
        "indexed_repos": indexed_repos,
    }
