"""Template attachments (PandaDoc "Attachments" panel) and saved design themes.

  GET    /api/templates/{id}/attachments                 list (any staff)
  POST   /api/templates/{id}/attachments                 upload (multipart "file"; Admin/Manager)
  PATCH  /api/templates/{id}/attachments/{att}           rename / reorder
  DELETE /api/templates/{id}/attachments/{att}
  GET    /api/templates/{id}/attachments/{att}/download  short-lived signed link (any staff)
  GET    /api/design-themes   ·   PUT /api/design-themes  (saved "Design" themes, shared by the team)

Files: PDF, JPG/PNG/WEBP, Word/Excel/PowerPoint (checked by their first bytes, never by name), max 15 MB each,
max 10 per template, kept in private storage. Personal data never goes here (templates are the same for everyone).
"""
import hashlib
import json
import re
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.config import settings
from app.deps import current_user, template_manager
from app.models.asset import TemplateAttachment
from app.models.template import Template
from app.models.user import User
from app.services import live, settings_service, storage

router = APIRouter()
MAX_FILES = 10
OFFICE = {
    "word/": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
    "xl/": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
    "ppt/": ("application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"),
}


def _max_bytes() -> int:
    return int(getattr(settings, "max_upload_mb", 15) or 15) * 1024 * 1024


def file_type(data: bytes) -> tuple[str, str] | None:
    if data.startswith(b"%PDF-"):
        return "application/pdf", "pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", "webp"
    if data.startswith(b"PK\x03\x04"):
        import io
        import zipfile
        try:
            names = zipfile.ZipFile(io.BytesIO(data)).namelist()
        except zipfile.BadZipFile:
            return None
        if "[Content_Types].xml" in names:
            for prefix, t in OFFICE.items():
                if any(n.startswith(prefix) for n in names):
                    return t
    return None


def _clean_name(name: str, ext: str) -> str:
    name = re.sub(r"[\\/:*?\"<>|\x00-\x1f]", "", (name or "").strip())[:200] or f"attachment.{ext}"
    if not name.lower().endswith("." + ext):
        name = f"{name.rsplit('.', 1)[0] if '.' in name else name}.{ext}"
    return name


def _out(a: TemplateAttachment) -> dict:
    return {"id": str(a.id), "name": a.name, "content_type": a.content_type, "size": a.size,
            "position": a.position, "created_by": a.created_by, "created_at": a.created_at.isoformat()}


async def _template(template_id: UUID) -> Template:
    t = await Template.get_or_none(id=template_id, is_active=True)
    if not t:
        raise HTTPException(status_code=404, detail="Template not found")
    return t


@router.get("/templates/{template_id}/attachments")
async def list_attachments(template_id: UUID, user: User = Depends(current_user)):
    await _template(template_id)
    return [_out(a) for a in await TemplateAttachment.filter(template_id=template_id).order_by("position", "created_at")]


@router.post("/templates/{template_id}/attachments")
async def upload_attachment(template_id: UUID, file: UploadFile = File(...), user: User = Depends(template_manager)):
    await _template(template_id)
    if await TemplateAttachment.filter(template_id=template_id).count() >= MAX_FILES:
        raise HTTPException(status_code=400, detail=f"A template can have up to {MAX_FILES} attachments.")
    limit = _max_bytes()
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status_code=413, detail=f"The file is too big (max {limit // (1024 * 1024)} MB).")
    t = file_type(data)
    if not t:
        raise HTTPException(status_code=400, detail="Please attach a PDF, a picture (JPG, PNG, WEBP) or a Word, Excel or PowerPoint file.")
    ctype, ext = t
    last = await TemplateAttachment.filter(template_id=template_id).order_by("-position").first()
    att = TemplateAttachment(template_id=template_id, name=_clean_name(file.filename or "", ext), storage_key="",
                             content_type=ctype, size=len(data), sha256=hashlib.sha256(data).hexdigest(),
                             position=(last.position + 1) if last else 0, created_by=user.name)
    att.storage_key = storage.new_key(f"template-attachments/{att.id}.{ext}")
    await storage.upload(att.storage_key, data, ctype)
    await att.save()
    live.templates_changed()
    return _out(att)


class AttachmentPatch(BaseModel):
    name: str | None = Field(default=None, max_length=255)
    position: int | None = Field(default=None, ge=0, le=1000)


async def _attachment(template_id: UUID, att_id: UUID) -> TemplateAttachment:
    att = await TemplateAttachment.get_or_none(id=att_id, template_id=template_id)
    if not att:
        raise HTTPException(status_code=404, detail="Attachment not found")
    return att


@router.patch("/templates/{template_id}/attachments/{att_id}")
async def update_attachment(template_id: UUID, att_id: UUID, body: AttachmentPatch, user: User = Depends(template_manager)):
    att = await _attachment(template_id, att_id)
    if body.name is not None:
        ext = att.storage_key.rsplit(".", 1)[-1]
        att.name = _clean_name(body.name, ext)
    if body.position is not None:
        att.position = body.position
    await att.save()
    live.templates_changed()
    return _out(att)


@router.delete("/templates/{template_id}/attachments/{att_id}")
async def delete_attachment(template_id: UUID, att_id: UUID, user: User = Depends(template_manager)):
    att = await _attachment(template_id, att_id)
    await att.delete()
    # The stored file stays: documents already sent may list it (they keep their own copy of the list).
    live.templates_changed()
    return {"ok": True}


@router.get("/templates/{template_id}/attachments/{att_id}/download")
async def download_attachment(template_id: UUID, att_id: UUID, user: User = Depends(current_user)):
    att = await _attachment(template_id, att_id)
    return {"url": await storage.signed_url(att.storage_key, expires_in=300, download=att.name)}


# ------------------------------------------------------------------ saved design themes

THEMES_KEY = "design_themes"
MAX_THEMES = 30


class ThemesIn(BaseModel):
    themes: list[dict] = Field(default_factory=list, max_length=MAX_THEMES)


@router.get("/design-themes")
async def get_themes(user: User = Depends(current_user)):
    try:
        return {"themes": json.loads(settings_service.get(THEMES_KEY) or "[]")}
    except ValueError:
        return {"themes": []}


@router.put("/design-themes")
async def put_themes(body: ThemesIn, user: User = Depends(template_manager)):
    themes = []
    for t in body.themes[:MAX_THEMES]:
        name = " ".join(str(t.get("name") or "").split())[:60]
        design = t.get("design") if isinstance(t.get("design"), dict) else {}
        if name:
            themes.append({"id": str(t.get("id") or name)[:40], "name": name, "design": design})
    raw = json.dumps(themes)
    if len(raw) > 200_000:
        raise HTTPException(status_code=400, detail="Too many themes to save.")
    await settings_service.update({THEMES_KEY: raw}, by=user.name)
    return {"themes": themes}
