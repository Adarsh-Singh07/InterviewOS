from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from pydantic import BaseModel
from typing import List, Optional

from app.core.database import get_db
from app.api.auth import get_current_active_user
from app.models.user import User as UserModel
from app.models.session import InterviewSession
from app.models.document import Document

router = APIRouter()

class SessionCreate(BaseModel):
    company: str
    job_description: Optional[str] = ""
    custom_instructions: Optional[str] = ""
    attached_doc_ids: Optional[List[int]] = []
    mode: Optional[str] = "technical_interview"
    skill_ids: Optional[List[int]] = []


def _validate_skill_ids(skill_ids: List[int], db: Session, user: UserModel) -> List[int]:
    """Return the ids if every one names a skill owned by the user,
    else 400 naming the unknown ids. Deleted/foreign ids are rejected
    rather than silently dropped, so the caller knows the attach failed."""
    from app.models.skill import Skill

    ids = [int(i) for i in (skill_ids or [])]
    if not ids:
        return []
    found = {row.id for row in db.query(Skill).filter(
        Skill.user_id == user.id, Skill.id.in_(ids)).all()}
    unknown = sorted(set(ids) - found)
    if unknown:
        raise HTTPException(status_code=400, detail=f"unknown skill ids: {unknown}")
    return ids

@router.get("")
async def get_sessions(
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    sessions = db.query(InterviewSession).filter(InterviewSession.user_id == current_user.id).order_by(InterviewSession.created_at.desc()).all()
    result = []
    for s in sessions:
        result.append({
            "id": s.id,
            "company": s.company,
            "job_description": s.job_description,
            "custom_instructions": s.custom_instructions,
            "summary": s.summary,
            "mode": getattr(s, "mode", None) or "technical_interview",
            "skill_ids": getattr(s, "skill_ids", None) or [],
            "created_at": s.created_at,
            "attached_documents": [{"id": d.id, "filename": d.filename, "file_type": d.file_type} for d in s.attached_documents]
        })
    return result

@router.get("/{session_id}")
async def get_session(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return {
        "id": session.id,
        "company": session.company,
        "job_description": session.job_description,
        "custom_instructions": session.custom_instructions,
        "summary": session.summary,
        "mode": getattr(session, "mode", None) or "technical_interview",
        "skill_ids": getattr(session, "skill_ids", None) or [],
        "created_at": session.created_at,
        "attached_documents": [{"id": d.id, "filename": d.filename, "file_type": d.file_type} for d in session.attached_documents]
    }

class SessionSkillsUpdate(BaseModel):
    skill_ids: List[int] = []

@router.patch("/{session_id}/skills")
async def update_session_skills(
    session_id: int,
    data: SessionSkillsUpdate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Attach named reusable skills to a session (F26). The attached
    skills' instructions are appended to the session's custom
    instructions whenever an answer is generated for the session."""
    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    session.skill_ids = _validate_skill_ids(data.skill_ids, db, current_user)
    db.commit()
    db.refresh(session)
    return {"id": session.id, "skill_ids": session.skill_ids or []}

class SessionModeUpdate(BaseModel):
    mode: str

@router.patch("/{session_id}/mode")
async def update_session_mode(
    session_id: int,
    data: SessionModeUpdate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Switch a session's mode mid-session (F15)."""
    from app.services.modes.builtin import BUILTIN_MODES

    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    mode_id = (data.mode or "").strip()
    if mode_id not in BUILTIN_MODES and not mode_id.startswith("custom:"):
        raise HTTPException(status_code=400, detail=f"unknown mode: {mode_id}")
    session.mode = mode_id
    db.commit()
    db.refresh(session)
    return {"id": session.id, "mode": session.mode}

@router.post("")
async def create_session(
    data: SessionCreate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    docs = db.query(Document).filter(Document.id.in_(data.attached_doc_ids), Document.user_id == current_user.id).all()
    skill_ids = _validate_skill_ids(data.skill_ids, db, current_user)

    new_session = InterviewSession(
        user_id=current_user.id,
        company=data.company,
        job_description=data.job_description,
        custom_instructions=data.custom_instructions,
        mode=data.mode or "technical_interview",
        skill_ids=skill_ids,
        attached_documents=docs
    )
    db.add(new_session)
    db.commit()
    db.refresh(new_session)

    # F35: notify extensions granted "session.created" (best-effort;
    # dispatch never raises and never fails this request).
    try:
        from app.services.extensions.registry import dispatch_event
        await dispatch_event(db, current_user.id, "session.created",
                             {"session_id": new_session.id, "company": new_session.company})
    except Exception as e:
        print(f"Warning: extension dispatch failed: {e}")

    return {
        "id": new_session.id,
        "company": new_session.company,
        "job_description": new_session.job_description,
        "custom_instructions": new_session.custom_instructions,
        "mode": new_session.mode,
        "skill_ids": new_session.skill_ids or [],
        "created_at": new_session.created_at,
        "attached_documents": [{"id": d.id, "filename": d.filename} for d in new_session.attached_documents]
    }

@router.delete("/{session_id}")
async def delete_session(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
        
    try:
        db.delete(session)
        db.commit()
        
        from app.services.memory.qdrant_client import client as qclient, COLLECTION_NAME
        from qdrant_client.http import models as qmodels
        qclient.delete(
            collection_name=COLLECTION_NAME,
            points_selector=qmodels.FilterSelector(
                filter=qmodels.Filter(
                    must=[
                        qmodels.FieldCondition(key="user_id", match=qmodels.MatchValue(value=current_user.id)),
                        qmodels.FieldCondition(key="session_id", match=qmodels.MatchValue(value=session_id))
                    ]
                )
            )
        )
        return {"status": "success", "message": "Session deleted"}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to delete session: {str(e)}")

# Get session messages transcript
@router.get("/{session_id}/transcript")
async def get_session_transcript(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
        
    from app.models.session import SessionMessage
    messages = db.query(SessionMessage).filter(SessionMessage.session_id == session_id).order_by(SessionMessage.created_at.asc()).all()
    
    return [
        {
            "id": m.id,
            "role": m.role,
            "text": m.text,
            "created_at": m.created_at
        } for m in messages
    ]

import json
# Generate summary for session transcript
@router.post("/{session_id}/summary")
async def generate_session_summary(
    session_id: int,
    model_id: str = Query("gpt-5.4-mini"),
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
        
    from app.models.session import SessionMessage
    messages = db.query(SessionMessage).filter(SessionMessage.session_id == session_id).order_by(SessionMessage.created_at.asc()).all()
    if not messages:
        raise HTTPException(status_code=400, detail="No transcript messages recorded for this session.")
        
    # Build transcript text for the prompt
    transcript_text = ""
    for msg in messages:
        role_label = "Interviewer" if msg.role == "interviewer" else "Candidate Copilot"
        transcript_text += f"{role_label}: {msg.text}\n\n"
        
    summary_prompt = (
        "You are an expert interviewer coach. Analyze the following interview transcription between the Interviewer and the Candidate's AI Copilot. "
        "Provide a comprehensive, professional summary of the interview. Highlight: \n"
        "1. Core topics discussed.\n"
        "2. Key strengths demonstrated in the answers.\n"
        "3. Key improvement areas or topics that could be clarified further.\n"
        "Keep the tone encouraging, constructive, and highly professional.\n\n"
        f"Interview Transcript:\n{transcript_text}"
    )
    
    from app.services.llm.orchestrator import generate_answer_stream
    summary_text = ""
    try:
        async for chunk in generate_answer_stream(summary_prompt, context="", custom_instructions="", preferred_model_id=model_id):
            if chunk.startswith("data: ") and chunk != "data: [DONE]\n\n":
                try:
                    data = json.loads(chunk[6:])
                    if "answer" in data:
                        summary_text += data["answer"]
                except:
                    pass
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to generate summary: {str(e)}")
        
    if not summary_text:
        summary_text = "Failed to compile summary. Check that models are properly configured."
    else:
        session.summary = summary_text
        db.commit()
        db.refresh(session)
        
    return {"summary": summary_text}


def _parse_meeting_notes(raw_text: str) -> dict:
    """Parse model output into structured meeting notes (delegates to F6 service)."""
    from app.services.notes.notes import parse_notes_json
    return parse_notes_json(raw_text)


def _read_stored_notes(session) -> dict | None:
    """Read structured notes: dedicated meeting_notes column first (F6),
    then the legacy summary column for backward compatibility."""
    raw = getattr(session, "meeting_notes", None) or session.summary
    if not raw:
        return None
    try:
        notes = json.loads(raw)
    except Exception:
        return None
    if not isinstance(notes, dict) or "summary" not in notes:
        return None
    return notes


# Generate structured meeting notes for a session transcript.
# F6: notes now live in the dedicated meeting_notes column (no longer
# sharing the summary column), use chunking/map-reduce for long
# transcripts, and honour the session mode's notes recipe/template.
@router.post("/{session_id}/notes")
async def generate_session_notes(
    session_id: int,
    model_id: str = Query("gpt-5.4-mini"),
    template: str = Query(None),
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    from app.models.session import SessionMessage
    messages = db.query(SessionMessage).filter(SessionMessage.session_id == session_id).order_by(SessionMessage.created_at.asc()).all()
    if not messages:
        raise HTTPException(status_code=400, detail="No transcript messages recorded for this session.")

    transcript_text = ""
    for msg in messages:
        role_label = "Interviewer" if msg.role == "interviewer" else "Candidate Copilot"
        transcript_text += f"{role_label}: {msg.text}\n\n"

    # Template: explicit query param wins, else the session mode's recipe.
    template_id = template
    if not template_id:
        from app.services.modes.manager import notes_recipe_for_mode
        template_id = notes_recipe_for_mode(getattr(session, "mode", None))

    from app.services.llm.orchestrator import generate_answer_stream
    from app.services.notes.notes import generate_notes

    async def collect(prompt: str, preferred_model_id: str | None):
        text = ""
        async for chunk in generate_answer_stream(prompt, context="", custom_instructions="", preferred_model_id=preferred_model_id or model_id):
            if chunk.startswith("data: ") and chunk != "data: [DONE]\n\n":
                try:
                    data = json.loads(chunk[6:])
                    if "answer" in data:
                        text += data["answer"]
                except Exception:
                    pass
        return text

    try:
        notes = await generate_notes(transcript_text, template_id=template_id, collect=collect, model_id=model_id)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to generate meeting notes: {str(e)}")

    if not notes.get("summary"):
        raise HTTPException(status_code=400, detail="Failed to generate meeting notes: empty response from model.")

    session.meeting_notes = json.dumps(notes)
    db.commit()
    db.refresh(session)
    # F35: notify extensions granted "notes.generated" (best-effort;
    # dispatch never raises and never fails this request).
    try:
        from app.services.extensions.registry import dispatch_event
        await dispatch_event(db, current_user.id, "notes.generated",
                             {"session_id": session_id, "company": session.company, "notes": notes})
    except Exception as e:
        print(f"Warning: extension dispatch failed: {e}")
    return notes


@router.get("/{session_id}/notes")
async def get_session_notes(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    notes = _read_stored_notes(session)
    if notes is None:
        raise HTTPException(status_code=404, detail="No meeting notes found for this session.")
    return notes


@router.post("/{session_id}/follow-up")
async def generate_follow_up(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Draft a thank-you / follow-up email from the session notes (F6/F30)."""
    from app.services.notes.notes import draft_follow_up

    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    notes = _read_stored_notes(session)
    if notes is None:
        raise HTTPException(status_code=404, detail="No meeting notes found for this session.")
    return draft_follow_up(notes, company=session.company)


@router.get("/{session_id}/actions")
async def get_session_actions(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Suggested next actions for a session (F30)."""
    from app.services.postcall.actions import suggested_actions

    session = db.query(InterviewSession).filter(InterviewSession.id == session_id, InterviewSession.user_id == current_user.id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    notes = _read_stored_notes(session)
    return {"actions": suggested_actions(session, notes)}
