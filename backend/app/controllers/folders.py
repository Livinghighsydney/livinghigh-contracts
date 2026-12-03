from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.deps import current_user, template_manager
from app.models.user import User
from app.services import library_service

router = APIRouter()

Section = Literal["templates", "content_library", "forms"]


class FolderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    section: str
    name: str
    parent_id: UUID | None
    created_by: str
    created_at: datetime
    updated_at: datetime


class FolderCreate(BaseModel):
    section: Section = "templates"
    name: str = Field(min_length=1, max_length=255)
    parent_id: UUID | None = None


class FolderUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    parent_id: UUID | None = None  # send null to move to the top level


@router.get("/", response_model=list[FolderOut])
async def list_folders(section: Section = "templates", user: User = Depends(current_user)):
    return await library_service.list_folders(section)


@router.post("/", response_model=FolderOut, status_code=201)
async def create_folder(body: FolderCreate, user: User = Depends(template_manager)):
    try:
        return await library_service.create_folder(body.section, body.name, body.parent_id, user.name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.patch("/{folder_id}", response_model=FolderOut)
async def update_folder(folder_id: UUID, body: FolderUpdate, user: User = Depends(template_manager)):
    """Rename and/or move (parent_id) a folder."""
    try:
        return await library_service.update_folder(
            folder_id, body.name, body.parent_id, "parent_id" in body.model_fields_set
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{folder_id}", status_code=204)
async def delete_folder(folder_id: UUID, user: User = Depends(template_manager)):
    try:
        await library_service.delete_folder(folder_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
