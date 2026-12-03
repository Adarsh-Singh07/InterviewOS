"""Extensions API (F35). Auth required.

CRUD for webhook extensions plus enable/disable. An extension is a
named webhook subscriber: it declares the events it may receive and
the backend POSTs those events to its webhook URL. No extension code
ever runs in this backend. See app.services.extensions.registry.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.auth import get_current_active_user
from app.core.database import get_db
from app.models.extension import Extension
from app.models.user import User as UserModel
from app.services.extensions.registry import extension_to_dict, validate_manifest

router = APIRouter()


class ExtensionCreate(BaseModel):
    name: str
    version: str = "1.0.0"
    description: str | None = ""
    webhook_url: str
    permissions: list[str] = []


class ExtensionUpdate(BaseModel):
    name: str | None = None
    version: str | None = None
    description: str | None = None
    webhook_url: str | None = None
    permissions: list[str] | None = None
    enabled: bool | None = None


def _get_extension(extension_id: int, db: Session, user: UserModel) -> Extension:
    row = db.query(Extension).filter(
        Extension.id == extension_id, Extension.user_id == user.id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Extension not found")
    return row


@router.get("")
async def list_extensions(
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    rows = db.query(Extension).filter(
        Extension.user_id == current_user.id).order_by(Extension.name.asc()).all()
    return {"extensions": [extension_to_dict(row) for row in rows]}


@router.get("/{extension_id}")
async def get_extension(
    extension_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    return extension_to_dict(_get_extension(extension_id, db, current_user))


@router.post("")
async def create_extension(
    data: ExtensionCreate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    errors = validate_manifest(data.name, data.version, data.webhook_url, data.permissions)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))
    if len((data.description or "")) > 1000:
        raise HTTPException(status_code=400, detail="description is too long (max 1000 chars)")
    row = Extension(
        user_id=current_user.id,
        name=data.name.strip(),
        version=data.version.strip(),
        description=(data.description or "").strip(),
        webhook_url=data.webhook_url.strip(),
        permissions=list(data.permissions or []),
        enabled=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return extension_to_dict(row)


@router.patch("/{extension_id}")
async def update_extension(
    extension_id: int,
    data: ExtensionUpdate,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    row = _get_extension(extension_id, db, current_user)
    name = data.name.strip() if data.name is not None else row.name
    version = data.version.strip() if data.version is not None else row.version
    webhook_url = data.webhook_url.strip() if data.webhook_url is not None else row.webhook_url
    permissions = data.permissions if data.permissions is not None else (row.permissions or [])
    errors = validate_manifest(name, version, webhook_url, permissions)
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))
    description = data.description.strip() if data.description is not None else (row.description or "")
    if len(description) > 1000:
        raise HTTPException(status_code=400, detail="description is too long (max 1000 chars)")
    row.name = name
    row.version = version
    row.webhook_url = webhook_url
    row.permissions = list(permissions)
    row.description = description
    if data.enabled is not None:
        row.enabled = data.enabled
    db.commit()
    db.refresh(row)
    return extension_to_dict(row)


@router.delete("/{extension_id}")
async def delete_extension(
    extension_id: int,
    db: Session = Depends(get_db),
    current_user: UserModel = Depends(get_current_active_user),
):
    row = _get_extension(extension_id, db, current_user)
    db.delete(row)
    db.commit()
    return {"status": "success", "message": "Extension deleted"}
