"""Modes API (F15). Auth required."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.auth import get_current_active_user
from app.core.database import get_db
from app.models.custom_mode import CustomMode
from app.models.user import User as UserModel
from app.services.modes.builtin import list_builtin_modes
from app.services.modes.manager import custom_mode_to_dict, resolve_mode

router = APIRouter()


class CustomModeCreate(BaseModel):
    name: str
    system_prompt: str
    grounding_notes: str | None = ""
    voice: str | None = "first-person script"
    silence_text: str | None = ""


@router.get("")
async def list_modes(
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    modes = list_builtin_modes()
    custom_rows = db.query(CustomMode).filter(CustomMode.user_id == current_user.id).all()
    modes.extend(custom_mode_to_dict(row) for row in custom_rows)
    return {"modes": modes}


@router.get("/{mode_id}")
async def get_mode(
    mode_id: str,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    custom_rows = db.query(CustomMode).filter(CustomMode.user_id == current_user.id).all()
    mode = resolve_mode(mode_id, custom_rows)
    if mode_id.startswith("custom:") and not mode.get("custom"):
        raise HTTPException(status_code=404, detail="Custom mode not found")
    return mode


@router.post("/custom")
async def create_custom_mode(
    data: CustomModeCreate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    if not data.name.strip() or not data.system_prompt.strip():
        raise HTTPException(status_code=400, detail="name and system_prompt are required")
    if len(data.system_prompt) > 8000:
        raise HTTPException(status_code=400, detail="system_prompt is too long (max 8000 chars)")
    row = CustomMode(
        user_id=current_user.id,
        name=data.name.strip(),
        system_prompt=data.system_prompt.strip(),
        grounding_notes=(data.grounding_notes or "").strip(),
        voice=(data.voice or "first-person script").strip(),
        silence_text=(data.silence_text or "").strip(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return custom_mode_to_dict(row)
