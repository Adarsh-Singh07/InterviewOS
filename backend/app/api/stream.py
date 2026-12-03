import asyncio
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Depends, Query, HTTPException, UploadFile, File, Form
from pydantic import BaseModel
from typing import Optional
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.models.user import User as UserModel
from app.services.asr.deepgram_client import ASRClient
from app.services.memory.qdrant_client import search_knowledge_base
from jose import jwt, JWTError
from app.core.config import settings

router = APIRouter()
asr_client = ASRClient()

# Helper to verify token in websocket
def get_user_from_token(token: str, db: Session) -> UserModel:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
        user_id = payload.get("sub")
        if user_id is None:
            return None
        user = db.query(UserModel).filter(UserModel.id == user_id).first()
        return user
    except JWTError:
        return None

@router.websocket("/audio")
async def websocket_audio(websocket: WebSocket, token: str = Query(...),
                          language: str = Query("en")):
    await websocket.accept()
    
    db = SessionLocal()
    user = get_user_from_token(token, db)
    db.close()
    
    if not user or not user.is_active or user.role not in ["admin", "approved", "trial"]:
        await websocket.send_text('{"error": "Unauthorized or pending approval"}')
        await websocket.close()
        return

    # Check monthly transcription limit
    if user.role != "admin" and user.quotas:
        monthly_limit = user.quotas.get("transcription_minutes_monthly", 0)
        used_minutes = user.quotas.get("transcription_minutes_used", 0)
        if monthly_limit > 0 and used_minutes >= monthly_limit:
            await websocket.send_text('{"error": "Transcription limit exceeded. Please contact admin."}')
            await websocket.close()
            return

    import time
    start_time = time.time()
    try:
        # Start ASR processing (language from settings, default "en").
        await asr_client.process_stream(websocket, language=language or "en")
    finally:
        # Calculate session length and update quotas
        duration_sec = time.time() - start_time
        duration_min = duration_sec / 60.0
        
        db = SessionLocal()
        try:
            db_user = db.query(UserModel).filter(UserModel.id == user.id).first()
            if db_user:
                current_quotas = dict(db_user.quotas or {})
                current_quotas["transcription_minutes_used"] = current_quotas.get("transcription_minutes_used", 0) + duration_min
                db_user.quotas = current_quotas
                from sqlalchemy.orm.attributes import flag_modified
                flag_modified(db_user, "quotas")
                db.commit()
        except Exception as e:
            print(f"Error updating user transcription usage: {e}")
        finally:
            db.close()

from app.api.auth import get_current_active_user
from app.core.database import get_db
from app.models.session import InterviewSession
from app.services.llm.orchestrator import AVAILABLE_MODELS, generate_answer_stream


def _is_provider_configured(provider: str) -> bool:
    """True when the provider's API key is present in settings.

    Only a boolean is ever returned; key values are never exposed.
    """
    if provider in ("openai", "openai_responses"):
        return bool(settings.OPENAI_API_KEY)
    if provider == "groq":
        return bool(settings.GROQ_API_KEY)
    if provider == "gemini":
        return bool(settings.GEMINI_API_KEY_1 or settings.GEMINI_API_KEY_2)
    if provider == "agnes":
        return bool(settings.AGNES_API_KEY)
    if provider in ("anthropic", "ollama", "openai_compat"):
        from app.services.llm.providers import is_provider_configured
        return is_provider_configured(provider)
    return False


@router.get("/models")
async def get_models(current_user: UserModel = Depends(get_current_active_user)):
    user_models = current_user.allowed_models
    if user_models is not None:
        filtered = [m for m in AVAILABLE_MODELS if m["id"] in user_models]
    else:
        filtered = AVAILABLE_MODELS
    return {
        "models": [
            {**m, "configured": _is_provider_configured(m["provider"])}
            for m in filtered
        ]
    }


class SearchRequest(BaseModel):
    query: str
    max_results: int = 5


@router.post("/search")
async def web_search(
    data: SearchRequest,
    current_user: UserModel = Depends(get_current_active_user),
):
    """Live web search (F31). 503 {error: search_not_configured} when no
    Tavily key is set, so callers can fall back gracefully."""
    from fastapi.responses import JSONResponse
    from app.services.search.tavily import SearchNotConfigured, search_web

    query = (data.query or "").strip()
    if not query:
        raise HTTPException(status_code=400, detail="query must not be empty")
    try:
        results = await search_web(query, max_results=data.max_results)
    except SearchNotConfigured:
        return JSONResponse(status_code=503, content={
            "error": "search_not_configured",
            "detail": "Web search is not configured (TAVILY_API_KEY)."})
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"search failed: {e}")
    return {"results": results}


class AutoAnswerDecideRequest(BaseModel):
    segments: list[dict]
    session_id: Optional[int] = None
    user_speaker: Optional[int] = None
    user_name: Optional[str] = None


@router.post("/auto-answer-decide")
async def auto_answer_decide(
    data: AutoAnswerDecideRequest,
    current_user: UserModel = Depends(get_current_active_user),
):
    """Auto Answer decider (F9). Returns {should_answer, question_text,
    confidence, reason}. Gates on three things: the question heuristic,
    a per-session cooldown (default 8 s, from settings), and a
    new-content fingerprint of the answered question — the same question
    is never answered twice in one session, even after the cooldown.
    The frontend's silence trigger + its own cooldown/fingerprint stay
    as a second layer; this endpoint is the server-side gate for any
    client that calls it."""
    from app.services.auto_answer.decider import decide
    from app.services.settings_store import get_settings

    cooldown = get_settings(current_user.settings_json).get(
        "auto_answer_cooldown_seconds", 8)
    session_key = f"user:{current_user.id}:session:{data.session_id or 'none'}"
    return decide(
        data.segments, session_key=session_key, cooldown_s=float(cooldown),
        user_speaker=data.user_speaker, user_name=data.user_name,
    )


class VisionRequest(BaseModel):
    image_base64: Optional[str] = None
    image_url: Optional[str] = None
    question: Optional[str] = None
    session_id: Optional[int] = None


@router.post("/vision")
async def vision_answer(
    data: VisionRequest,
    current_user: UserModel = Depends(get_current_active_user),
):
    """Screen understanding (F13): OCR + vision-model answer for an image.
    No image is stored on disk."""
    from app.services.vision.vision import answer_image, decode_image

    try:
        image_bytes = decode_image(data.image_base64, data.image_url)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"could not load image: {e}")
    try:
        result = await answer_image(image_bytes, question=data.question)
    except ValueError as e:
        raise HTTPException(status_code=_vision_error_status(e), detail=str(e))
    return result


def _vision_error_status(exc: ValueError) -> int:
    """Map a vision failure to HTTP status: no provider configured is a
    server-side 503; anything else (undecodable image, bad URL, provider
    call rejected the image) is a client-side 400."""
    if "No vision provider available" in str(exc):
        return 503
    return 400


@router.post("/screenshot")
async def screenshot_answer(
    image: UploadFile = File(...),
    session_id: Optional[int] = Form(None),
    question: Optional[str] = Form(None),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Screen understanding via multipart upload (F13): same pipeline as
    /vision, for clients that POST an image file instead of base64 JSON.
    Accepts the frontend capture flow's FormData (image + session_id).
    Uploads over the 8 MB image limit are rejected before decoding.
    No image is stored on disk."""
    from app.services.vision.vision import MAX_IMAGE_BYTES, answer_image

    if image.content_type and not image.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="upload must be an image file")
    image_bytes = await image.read(MAX_IMAGE_BYTES + 1)
    if not image_bytes:
        raise HTTPException(status_code=400, detail="empty image upload")
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="image exceeds 8 MB limit")
    try:
        result = await answer_image(image_bytes, question=question)
    except ValueError as e:
        raise HTTPException(status_code=_vision_error_status(e), detail=str(e))
    if session_id is not None:
        result = {**result, "session_id": session_id}
    return result


class VerifyCodeRequest(BaseModel):
    answer: Optional[str] = None
    code: Optional[str] = None
    language: Optional[str] = None


@router.post("/verify-code")
async def verify_code(
    data: VerifyCodeRequest,
    current_user: UserModel = Depends(get_current_active_user),
):
    """Code verification (F14): run extracted code blocks in subprocesses."""
    from app.services.verify.verify import verify_answer, verify_block

    if data.code:
        results = [verify_block({"language": data.language or "python", "code": data.code})]
    elif data.answer:
        results = verify_answer(data.answer)
    else:
        raise HTTPException(status_code=400, detail="provide answer or code")
    return {"results": results}


class MatchSessionRequest(BaseModel):
    title: str
    start_time: Optional[str] = None


@router.post("/match-session")
async def match_session_endpoint(
    data: MatchSessionRequest,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Match a calendar event / meeting title to the best session (F23)."""
    from app.services.calendar.matching import match_session

    sessions = db.query(InterviewSession).filter(
        InterviewSession.user_id == current_user.id).all()
    return {"match": match_session(data.title, data.start_time, sessions)}


class AgentRequest(BaseModel):
    cli: str
    prompt: str


@router.post("/agent")
async def agent_cli(
    data: AgentRequest,
    current_user: UserModel = Depends(get_current_active_user),
):
    """Agent CLI router (F36, experimental, gated, desktop-context only)."""
    from app.services.agents.router import run_agent_cli
    from app.services.settings_store import get_settings

    enabled = get_settings(current_user.settings_json).get("agent_cli_enabled", False)
    return run_agent_cli(data.cli, data.prompt, enabled=enabled)


@router.get("/models/local")
async def local_models(
    current_user: UserModel = Depends(get_current_active_user),
):
    """Local model catalogue status (F37)."""
    from app.services.models.catalog import list_models

    return {"models": list_models()}


class GitHubContextRequest(BaseModel):
    github_username: str
    session_id: Optional[int] = None


@router.post("/github-context")
async def index_github_context_endpoint(
    data: GitHubContextRequest,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Index a GitHub user's public repos into the knowledge base.

    Without GITHUB_TOKEN only public repos are reachable (60 req/hour
    unauthenticated limit); with a token the limit rises and private repos
    the token can see become indexable. Returns the indexing summary.
    """
    username = (data.github_username or "").strip()
    if not username:
        raise HTTPException(status_code=400, detail="github_username must not be empty")
    if data.session_id is not None:
        session = db.query(InterviewSession).filter(
            InterviewSession.id == data.session_id,
            InterviewSession.user_id == current_user.id,
        ).first()
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")

    from app.services.github_context import index_github_context

    return await index_github_context(
        github_username=username,
        user_id=current_user.id,
        session_id=data.session_id,
    )


class CompanyResearchRequest(BaseModel):
    company_name: str
    model_id: Optional[str] = None
    job_description: Optional[str] = ""


async def _collect_answer(
    question: str,
    context: str = "",
    custom_instructions: str = "",
    preferred_model_id: str = None,
) -> str:
    """Collect the text chunks from generate_answer_stream into one string."""
    text = ""
    async for chunk in generate_answer_stream(
        question, context, custom_instructions, preferred_model_id=preferred_model_id
    ):
        if chunk.startswith("data: ") and chunk != "data: [DONE]\n\n":
            try:
                data = json.loads(chunk[6:])
                if "answer" in data:
                    text += data["answer"]
            except Exception:
                pass
    return text


@router.post("/company-research")
async def company_research(
    data: CompanyResearchRequest,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    """Structured company dossier (F12).

    With Tavily configured, live search results feed the dossier and are
    cited as sources; without it, the brief falls back to the model's
    training data and the response says so explicitly.
    """
    from app.services.profile.extractor import extract_facts
    from app.services.research.dossier import build_dossier, split_brief_into_sections
    from app.services.search.tavily import SearchNotConfigured, search_web
    from app.models.document import Document

    company = (data.company_name or "").strip()
    if not company:
        raise HTTPException(status_code=400, detail="company_name must not be empty")
    if data.model_id:
        user_models = current_user.allowed_models
        if user_models is not None and data.model_id not in user_models:
            raise HTTPException(status_code=403, detail="You do not have permission to use this model.")

    # Profile facts (F11) for JD coverage scoring.
    profile_facts: list[dict] = []
    try:
        resumes = db.query(Document).filter(
            Document.user_id == current_user.id, Document.file_type == "resume").all()
        for doc in resumes:
            profile_facts.extend(extract_facts(doc.extracted_text or "", f"resume:{doc.filename}"))
    except Exception:
        profile_facts = []

    search_results: list[dict] = []
    try:
        search_results = await search_web(
            f"{company} company overview products tech stack", max_results=5)
    except SearchNotConfigured:
        search_results = []
    except Exception:
        search_results = []

    prompt = (
        f"Research the company '{company}' and write a concise interview-preparation brief. "
        "Cover: (1) what the company does and its main products or services, "
        "(2) its likely tech stack and engineering culture, "
        "(3) interview focus areas for a software/data/AI engineering candidate, "
        "(4) specific questions the candidate should prepare for, and "
        "(5) anything notable about recent news or direction, if you know it. "
        "Write in clear plain language with short sections."
    )
    brief = await _collect_answer(prompt, preferred_model_id=data.model_id)
    if not brief:
        raise HTTPException(status_code=400, detail="Failed to generate company research brief.")
    sections = split_brief_into_sections(brief)
    dossier = build_dossier(
        company, brief, search_results,
        job_description=data.job_description or "",
        profile_facts=profile_facts,
    )
    dossier.update({k: sections.get(k, "") or dossier.get(k, "") for k in
                    ("overview", "products", "tech_stack", "interview_focus")})
    dossier["brief"] = brief
    dossier["sources_label"] = (
        "Built from live web search results (see sources)."
        if search_results else
        "Generated from the AI model's knowledge as of its training data, not from live web search."
    )
    return dossier

from fastapi.responses import StreamingResponse
import json

@router.post("/generate")
async def manual_generate_answer(
    question: str,
    model_id: str = Query(None),
    custom_instructions: str = "",
    session_id: int = Query(None),
    mode_id: str = Query(None),
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    user_id = current_user.id

    # Check model permissions
    if model_id:
        user_models = current_user.allowed_models
        if user_models is not None and model_id not in user_models:
            raise HTTPException(status_code=403, detail="You do not have permission to use this model.")

    # F5: classify the question; F15: resolve the active mode.
    from app.services.answer.classifier import build_context_block, classify_question, plan_answer
    from app.services.modes.manager import resolve_mode

    classification = classify_question(question)
    active_mode_id = mode_id
    session_mode = None
    # Check attached documents from the session
    attached_doc_ids = []
    if session_id:
        session = db.query(InterviewSession).filter(
            InterviewSession.id == session_id,
            InterviewSession.user_id == user_id
        ).first()
        if session:
            attached_doc_ids = [d.id for d in session.attached_documents]
            if hasattr(session, 'custom_instructions') and session.custom_instructions:
                custom_instructions = session.custom_instructions + "\n" + custom_instructions
            # F26: append the instructions of the session's attached
            # named skills, so a reusable skill behaves like extra
            # custom instructions for this session only.
            skill_ids = getattr(session, 'skill_ids', None) or []
            if skill_ids:
                from app.models.skill import Skill as SkillModel
                from app.services.skills.skills import render_skills_text
                skill_rows = db.query(SkillModel).filter(
                    SkillModel.user_id == user_id,
                    SkillModel.id.in_(skill_ids),
                ).all()
                skills_text = render_skills_text(skill_rows)
                if skills_text:
                    custom_instructions = (
                        (custom_instructions + "\n\n" if custom_instructions else "")
                        + "Active named skills:\n" + skills_text
                    )
            session_mode = getattr(session, 'mode', None)
            if session_mode and not active_mode_id:
                active_mode_id = session_mode
    # Fetch chronological session chat history for memory
    session_history = ""
    if session_id:
        try:
            from app.models.session import SessionMessage
            messages = db.query(SessionMessage).filter(SessionMessage.session_id == session_id).order_by(SessionMessage.created_at.asc()).all()
            if messages:
                session_history = "ACTIVE CHAT HISTORY FOR THIS SESSION (CHRONOLOGICAL):\n"
                for msg in messages:
                    role_label = "Interviewer Question" if msg.role == "interviewer" else "Candidate Copilot Answer"
                    session_history += f"[{role_label}]: {msg.text}\n\n"
        except Exception as db_err:
            print(f"Error fetching session chat history: {db_err}")

    # RAG search isolated by session_id and attached documents (async offload)
    try:
        context_hits = await asyncio.to_thread(
            search_knowledge_base,
            user_id=user_id,
            query=question,
            session_id=session_id,
            attached_doc_ids=attached_doc_ids
        )
    except Exception as e:
        print(f"Warning: Failed to fetch context from Qdrant: {e}")
        context_hits = []
    context_text = "\n".join([hit["text"] for hit in context_hits])

    # F5: plan + source badges from the active mode and RAG hits.
    mode = resolve_mode(active_mode_id)
    plan = plan_answer(question, classification, mode, context_hits, None)
    combined_context, sources = build_context_block(mode, context_hits, None, session_history)
    if not combined_context:
        combined_context = ""
    metadata_event = json.dumps({
        "type": "metadata",
        "classification": classification,
        "plan": plan,
        "sources": sources,
        "mode": mode["id"],
        "diagram_prompt": "diagram requested" if plan.get("diagram_requested") else None,
    })

    # LLM generation wrapper
    async def stream_wrapper():
        full_answer = ""
        # Metadata event first: classification + sources, SSE format kept.
        yield f"data: {metadata_event}\n\n"
        from app.services.llm.orchestrator import generate_answer_stream
        async for chunk_data in generate_answer_stream(
                question, combined_context, custom_instructions,
                preferred_model_id=model_id, mode_id=active_mode_id):
            yield chunk_data
            if chunk_data.startswith("data: ") and chunk_data != "data: [DONE]\n\n":
                try:
                    data = json.loads(chunk_data[6:])
                    if "answer" in data:
                        full_answer += data["answer"]
                except:
                    pass
        
        # Save the interaction to memory with session_id
        if full_answer:
            # F5: strip any residual markdown first, so what is stored and
            # shown (overlay, phone mirror, history) is clean plain text.
            from app.services.answer.validators import sanitize_answer
            full_answer = sanitize_answer(full_answer)
            # F5: validate the finished answer (issues are logged, not fatal).
            from app.services.answer.validators import validate_answer
            validation = validate_answer(full_answer)
            if not validation["valid"]:
                print(f"Warning: answer validation issues: {validation['issues']}")
            from app.services.memory.qdrant_client import ingest_document
            interaction = f"Interview Question: {question}\nCopilot Answer: {full_answer}"
            await asyncio.to_thread(
                ingest_document, 
                user_id=user_id, 
                text=interaction, 
                source=f"session_{session_id}_interaction",
                session_id=session_id
            )
            
            # Save interaction to DB transcripts table
            if session_id:
                try:
                    from app.models.session import SessionMessage
                    db_local = SessionLocal()
                    msg_q = SessionMessage(session_id=session_id, role="interviewer", text=question)
                    msg_a = SessionMessage(session_id=session_id, role="copilot", text=full_answer)
                    db_local.add(msg_q)
                    db_local.add(msg_a)
                    db_local.commit()
                    db_local.close()
                except Exception as db_err:
                    print(f"Error saving SessionMessage: {db_err}")
            
    return StreamingResponse(stream_wrapper(), media_type="text/event-stream")

@router.delete("/memory")
async def clear_memory(
    session_id: int = Query(None),
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user)
):
    user_id = current_user.id
    from app.services.memory.qdrant_client import client
    from qdrant_client.http import models as qmodels
    try:
        # Build filter to delete memory for this user (and optionally specific session)
        filter_conditions = [qmodels.FieldCondition(key="user_id", match=qmodels.MatchValue(value=user_id))]
        if session_id:
            filter_conditions.append(qmodels.FieldCondition(key="session_id", match=qmodels.MatchValue(value=session_id)))
            
        client.delete(
            collection_name="knowledge_base", # Ensure collection name matches COLLECTION_NAME
            points_selector=qmodels.FilterSelector(
                filter=qmodels.Filter(must=filter_conditions)
            )
        )
        return {"status": "success", "message": "Memory cleared"}
    except Exception as e:
        print(f"Error clearing memory: {e}")
        raise HTTPException(status_code=400, detail=f"Failed to clear memory: {str(e)}")


@router.delete("/memory/dummy-vectors")
async def purge_dummy_vectors_endpoint(
    current_user: UserModel = Depends(get_current_active_user),
):
    """Delete knowledge-base points stored under the old dummy constant
    vector (F7). Before the fix, every chunk ingested while the embedding
    model was unavailable was stored as [0.1] * 384, which poisons vector
    search. This removes exactly those points; real embeddings never
    equal the constant. Scoped to the whole collection because dummy
    points carry no usable signal for any user."""
    from app.services.memory.qdrant_client import purge_dummy_vectors

    try:
        deleted = await asyncio.to_thread(purge_dummy_vectors)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to purge dummy vectors: {e}")
    return {"status": "success", "deleted": deleted}
