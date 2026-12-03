"""Skills API (F26). Auth required.

CRUD for named reusable skills. Skill names are unique per user.
Attach skills to a session via PATCH /sessions/{id}/skills; the
attached skills are appended to the session's custom instructions
whenever an answer is generated for that session.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.auth import get_current_active_user
from app.core.database import get_db
from app.models.skill import Skill
from app.models.user import User as UserModel
from app.services.skills.skills import skill_to_dict, validate_skill_fields

router = APIRouter()


class SkillCreate(BaseModel):
    name: str
    instructions: str
    description: str | None = ""


class SkillUpdate(BaseModel):
    name: str | None = None
    instructions: str | None = None
    description: str | None = None


def _get_skill(skill_id: int, db: Session, user: UserModel) -> Skill:
    row = db.query(Skill).filter(
        Skill.id == skill_id, Skill.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Skill not found")
    return row


def _name_taken(name: str, db: Session, user: UserModel, exclude_id: int | None = None) -> bool:
    query = db.query(Skill).filter(
        Skill.user_id == user.id, Skill.name == name.strip())
    if exclude_id is not None:
        query = query.filter(Skill.id != exclude_id)
    return query.first() is not None


@router.get("")
async def list_skills(
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    rows = db.query(Skill).filter(
        Skill.user_id == current_user.id).order_by(Skill.name.asc()).all()
    return {"skills": [skill_to_dict(row) for row in rows]}


@router.get("/{skill_id}")
async def get_skill(
    skill_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    return skill_to_dict(_get_skill(skill_id, db, current_user))


@router.post("")
async def create_skill(
    data: SkillCreate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    errors = validate_skill_fields(data.name, data.instructions, data.description)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))
    if _name_taken(data.name, db, current_user):
        raise HTTPException(status_code=400, detail=f"a skill named '{data.name.strip()}' already exists")
    row = Skill(
        user_id=current_user.id,
        name=data.name.strip(),
        instructions=data.instructions.strip(),
        description=(data.description or "").strip(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return skill_to_dict(row)


@router.patch("/{skill_id}")
async def update_skill(
    skill_id: int,
    data: SkillUpdate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    row = _get_skill(skill_id, db, current_user)
    name = data.name.strip() if data.name is not None else row.name
    instructions = data.instructions.strip() if data.instructions is not None else row.instructions
    description = data.description.strip() if data.description is not None else (row.description or "")
    errors = validate_skill_fields(name, instructions, description)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))
    if _name_taken(name, db, current_user, exclude_id=row.id):
        raise HTTPException(status_code=400, detail=f"a skill named '{name}' already exists")
    row.name = name
    row.instructions = instructions
    row.description = description
    db.commit()
    db.refresh(row)
    return skill_to_dict(row)


@router.delete("/{skill_id}")
async def delete_skill(
    skill_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    row = _get_skill(skill_id, db, current_user)
    db.delete(row)
    db.commit()
    return {"status": "success", "message": "Skill deleted"}
