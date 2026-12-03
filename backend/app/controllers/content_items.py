from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app import modules
from app.deps import current_user, template_manager
from app.modules import require
from app.models.user import User
from app.services import library_service

router = APIRouter()


class ContentItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    folder_id: UUID | None
    archived_at: datetime | None
    created_by: str
    created_at: datetime
    updated_at: datetime


class ContentItemDetail(ContentItemOut):
    content: dict


class ContentItemCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    folder_id: UUID | None = None


class ContentItemUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    folder_id: UUID | None = None
    content: dict | None = None


@router.get("/", response_model=list[ContentItemOut])
async def list_items(archived: bool = False, user: User = Depends(current_user)):
    return await library_service.list_content_items(archived)


@router.get("/{item_id}", response_model=ContentItemDetail)
async def get_item(item_id: UUID, user: User = Depends(current_user)):
    try:
        return await library_service._get_item(item_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/", response_model=ContentItemOut, status_code=201, dependencies=[Depends(require("editor"))])
async def create_item(body: ContentItemCreate, user: User = Depends(template_manager)):
    try:
        return await library_service.create_content_item(body.name, body.folder_id, user.name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.patch("/{item_id}", response_model=ContentItemOut)
async def update_item(item_id: UUID, body: ContentItemUpdate, user: User = Depends(template_manager)):
    if body.content is not None and not modules.is_on("editor"):
        raise HTTPException(status_code=403, detail="Editing content blocks is coming soon.")
    try:
        return await library_service.update_content_item(
            item_id, body.name, body.folder_id, "folder_id" in body.model_fields_set, body.content
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/{item_id}/duplicate", response_model=ContentItemOut, status_code=201)
async def duplicate_item(item_id: UUID, user: User = Depends(template_manager)):
    try:
        return await library_service.duplicate_content_item(item_id, user.name)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/{item_id}/archive", response_model=ContentItemOut)
async def archive_item(item_id: UUID, user: User = Depends(template_manager)):
    try:
        return await library_service.set_content_item_archived(item_id, True)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/{item_id}/restore", response_model=ContentItemOut)
async def restore_item(item_id: UUID, user: User = Depends(template_manager)):
    try:
        return await library_service.set_content_item_archived(item_id, False)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
