"""Settings API (F17). Auth required. Secrets are never stored here."""
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.api.auth import get_current_active_user
from app.core.database import get_db
from app.models.user import User as UserModel
from app.services.settings_store import apply_update, get_settings

router = APIRouter()


class SettingsUpdate(BaseModel):
    theme: str | None = None
    default_model_id: str | None = None
    stt_language: str | None = None
    stt_engine: str | None = None
    auto_answer_enabled: bool | None = None
    auto_answer_cooldown_seconds: int | None = None
    auto_answer_share_transcripts: bool | None = None
    stealth_undetectable: bool | None = None
    shortcuts: dict | None = None
    agent_cli_enabled: bool | None = None
    model_warmup_enabled: bool | None = None
    webhook_url: str | None = None
    gmail_enabled: bool | None = None


@router.get("")
async def get_user_settings(current_user: UserModel = Depends(get_current_active_user)):
    return get_settings(current_user.settings_json)


@router.put("")
async def update_user_settings(
    data: SettingsUpdate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    update = {k: v for k, v in data.model_dump().items() if v is not None}
    new_stored = apply_update(current_user.settings_json, update)
    user = db.query(UserModel).filter(UserModel.id == current_user.id).first()
    user.settings_json = new_stored
    flag_modified(user, "settings_json")
    db.commit()
    return get_settings(new_stored)
