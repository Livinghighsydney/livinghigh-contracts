from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, UploadFile, File, Form, HTTPException, Response
from pydantic import BaseModel, Field
from app import modules
from app.deps import current_user, template_manager
from app.modules import require
from app.models.user import User
from app.schemas.template import TemplateSummary, FieldSaveRequest
from app.services import library_service, template_service

router = APIRouter()


@router.post("/", response_model=TemplateSummary, status_code=201)
async def upload_template(
    name: str = Form(...),
    template_key: str = Form(""),  # optional — made from the name when empty
    description: str = Form(""),
    folder_id: str = Form(""),
    created_by: str = Form("staff"),  # ignored — set from the signed-in user
    file: UploadFile = File(...),
    user: User = Depends(template_manager),
):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are accepted")

    pdf_bytes = await file.read()
    try:
        folder = await library_service.check_folder(folder_id or None, "templates")
        template = await template_service.create_template(
            name=" ".join(name.split()),
            template_key=template_key.strip() or library_service.new_template_key(name),
            description=description,
            created_by=user.name,
            pdf_bytes=pdf_bytes,
            filename=file.filename,
            # While Living High signing is "Coming soon", uploads are set up in Documenso like before.
            engine="own" if modules.is_on("own_signing") else "documenso",
        )
        if folder:
            template.folder_id = folder
            await template.save(update_fields=["folder_id"])
        return template
    except ValueError as e:  # bad PDF or Documenso rejected it
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/", response_model=list[TemplateSummary])
async def list_templates(archived: bool = False, user: User = Depends(current_user)):
    """Active templates, or the Archived section with `?archived=true`."""
    items = await library_service.list_templates(archived)
    for t in items:
        if t.kind == "document":
            t.doc_field_count = sum(len((n.get("attrs") or {}).get("fields") or [])
                                    for n in ((t.content or {}).get("content") or []) if isinstance(n, dict))
    return items


class BlankTemplateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    folder_id: UUID | None = None


@router.post("/blank", response_model=TemplateSummary, status_code=201, dependencies=[Depends(require("editor"))])
async def create_blank_template(body: BlankTemplateRequest, user: User = Depends(template_manager)):
    """"Create template": an empty document built in our editor (no PDF)."""
    try:
        return await library_service.create_blank_template(body.name, body.folder_id, user.name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class TemplateUpdateRequest(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    folder_id: UUID | None = None  # send null to move to the top level


@router.patch("/{template_id}", response_model=TemplateSummary)
async def update_template(template_id: UUID, body: TemplateUpdateRequest, user: User = Depends(template_manager)):
    """Rename / change description / move to a folder."""
    try:
        return await library_service.update_template(
            template_id, body.name, body.description, body.folder_id, "folder_id" in body.model_fields_set
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/{template_id}/duplicate", response_model=TemplateSummary, status_code=201)
async def duplicate_template(template_id: UUID, user: User = Depends(template_manager)):
    try:
        # A copied PDF template uses our own signing (it can't be copied inside Documenso).
        src = await library_service.get_template(template_id)
        if src.kind == "pdf" and not modules.is_on("own_signing"):
            raise HTTPException(status_code=403, detail="Duplicating PDF templates is coming soon.")
        return await library_service.duplicate_template(template_id, user.name)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/{template_id}/archive", response_model=TemplateSummary)
async def archive_template(template_id: UUID, user: User = Depends(template_manager)):
    try:
        return await library_service.set_template_archived(template_id, True)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/{template_id}/restore", response_model=TemplateSummary)
async def restore_template(template_id: UUID, user: User = Depends(template_manager)):
    try:
        return await library_service.set_template_archived(template_id, False)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.get("/{template_id}/pdf")
async def get_template_pdf(template_id: str, user: User = Depends(current_user)):
    """The template's PDF, served through the backend so the editor/preview have a stable URL."""
    try:
        data = await template_service.get_pdf_bytes(template_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return Response(content=data, media_type="application/pdf", headers={"Cache-Control": "private, max-age=300"})


@router.get("/{template_id}/pdf-url")
async def get_template_pdf_url(template_id: str, user: User = Depends(current_user)):
    try:
        url = await template_service.get_pdf_url(template_id)
        return {"url": url}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/{template_id}/fields", response_model=TemplateSummary)
async def save_template_fields(template_id: str, body: FieldSaveRequest, user: User = Depends(template_manager)):
    try:
        return await template_service.save_template_fields(
            template_id, [f.model_dump(exclude_none=True) for f in body.fields]
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class EngineRequest(BaseModel):
    engine: Literal["own", "documenso"]


@router.post("/{template_id}/engine", response_model=TemplateSummary, dependencies=[Depends(require("own_signing"))])
async def set_template_engine(template_id: str, body: EngineRequest, user: User = Depends(template_manager)):
    """Switch a template to our own signing (or back). New contracts from it use that engine."""
    try:
        return await template_service.set_engine(template_id, body.engine)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/{template_id}", status_code=204)
async def deactivate_template(template_id: UUID, user: User = Depends(template_manager)):
    """Remove = move to Archived (can be restored). Contracts already made from it keep working."""
    try:
        await library_service.set_template_archived(template_id, True)
    except ValueError:
        pass  # already gone


class DocumentOut(BaseModel):
    id: UUID
    name: str
    kind: str
    folder_id: UUID | None
    content: dict
    page_settings: dict
    updated_at: datetime


class DocumentSave(BaseModel):
    content: dict
    page_settings: dict | None = None
    base_updated_at: datetime | None = None  # the version the editor started from (conflict check)


def _doc_out(t) -> DocumentOut:
    return DocumentOut(
        id=t.id, name=t.name, kind=t.kind, folder_id=t.folder_id, content=t.content or {},
        page_settings=t.page_settings or {}, updated_at=t.document_saved_at or t.updated_at,
    )


# Looking at a document template is always allowed; changing it needs the "editor" module.
@router.get("/{template_id}/document", response_model=DocumentOut)
async def get_document(template_id: UUID, user: User = Depends(current_user)):
    """Editor template body (TipTap JSON) + page settings."""
    try:
        return _doc_out(await library_service.get_document(template_id))
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.put("/{template_id}/document", response_model=DocumentOut, dependencies=[Depends(require("editor"))])
async def save_document(template_id: UUID, body: DocumentSave, user: User = Depends(template_manager)):
    try:
        return _doc_out(
            await library_service.save_document(template_id, body.content, body.page_settings, body.base_updated_at)
        )
    except PermissionError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
