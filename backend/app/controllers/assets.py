"""Images inside editor templates (ROADMAP 14.3 part 2).

Upload (staff who manage templates):  POST /api/templates/{id}/assets   (multipart "file")
Serve  (public — signing page + PDF):  GET  /api/assets/{asset_id}       (random UUID, cached for a year)
Only PNG / JPEG / WEBP / GIF (checked by magic bytes, never SVG — it can carry scripts), max 5 MB.
"""
import hashlib
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile

from app.deps import template_manager
from app.modules import require
from app.models.asset import TemplateAsset
from app.models.content_item import ContentItem
from app.models.template import Template
from app.models.user import User
from app.services import storage

router = APIRouter()
MAX_BYTES = 5 * 1024 * 1024


def _image_type(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return None


@router.post("/templates/{template_id}/assets", dependencies=[Depends(require("editor"))])
async def upload_asset(template_id: UUID, file: UploadFile = File(...), user: User = Depends(template_manager)):
    # Pictures belong to a template or a content library block (same upload, same public link).
    if not await Template.exists(id=template_id) and not await ContentItem.exists(id=template_id):
        raise HTTPException(status_code=404, detail="Template not found")
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="The image is too big (max 5 MB).")
    ctype = _image_type(data)
    if not ctype:
        raise HTTPException(status_code=400, detail="Please upload a PNG, JPG, WEBP or GIF image.")
    ext = ctype.split("/")[1].replace("jpeg", "jpg")
    asset = TemplateAsset(template_id=template_id, storage_key="", content_type=ctype, size=len(data),
                          sha256=hashlib.sha256(data).hexdigest(), created_by=user.name)
    asset.storage_key = storage.new_key(f"template-assets/{asset.id}.{ext}")
    await storage.upload(asset.storage_key, data, ctype)
    await asset.save()
    return {"id": str(asset.id), "url": f"/api/assets/{asset.id}", "content_type": ctype, "size": len(data)}


@router.get("/assets/{asset_id}")
async def get_asset(asset_id: UUID):
    asset = await TemplateAsset.get_or_none(id=asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="Not found")
    data = await storage.download(asset.storage_key)
    return Response(content=data, media_type=asset.content_type, headers={
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
    })
