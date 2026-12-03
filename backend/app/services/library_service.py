"""Folders, template organising (rename / move / duplicate / archive) and the content library (ROADMAP 14.1)."""
import re
import secrets
from datetime import datetime, timezone

from app.models.content_item import ContentItem
from app.models.folder import SECTIONS, Folder
from app.models.form import Form
from app.models.template import Template
from app.services import live

MAX_DEPTH = 10


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _clean_name(name: str, what: str = "Name") -> str:
    name = " ".join((name or "").split())
    if not name:
        raise ValueError(f"{what} can't be empty")
    if len(name) > 255:
        raise ValueError(f"{what} must be 255 characters or less")
    return name


# ---------------------------------------------------------------- folders

async def list_folders(section: str) -> list[Folder]:
    if section not in SECTIONS:
        raise ValueError("Unknown section")
    return await Folder.filter(section=section)


async def _get_folder(folder_id, section: str | None = None) -> Folder:
    folder = await Folder.get_or_none(id=folder_id)
    if not folder or (section and folder.section != section):
        raise ValueError("Folder not found")
    return folder


async def _depth(folder: Folder) -> int:
    depth, cur, seen = 1, folder, set()
    while cur.parent_id and cur.parent_id not in seen:
        seen.add(cur.parent_id)
        cur = await Folder.get_or_none(id=cur.parent_id)
        if not cur:
            break
        depth += 1
    return depth


async def create_folder(section: str, name: str, parent_id, user_name: str) -> Folder:
    if section not in SECTIONS:
        raise ValueError("Unknown section")
    name = _clean_name(name, "Folder name")
    if parent_id:
        parent = await _get_folder(parent_id, section)
        if await _depth(parent) >= MAX_DEPTH:
            raise ValueError(f"Folders can only go {MAX_DEPTH} levels deep")
    folder = await Folder.create(section=section, name=name, parent_id=parent_id or None, created_by=user_name)
    live.templates_changed()
    return folder


async def update_folder(folder_id, name: str | None, parent_id, move: bool) -> Folder:
    folder = await _get_folder(folder_id)
    if name is not None:
        folder.name = _clean_name(name, "Folder name")
    if move:
        if parent_id:
            # A folder can't go inside itself or one of its own subfolders.
            cur = await _get_folder(parent_id, folder.section)
            seen = set()
            while cur:
                if str(cur.id) == str(folder.id):
                    raise ValueError("A folder can't be moved into itself or one of its subfolders")
                if not cur.parent_id or cur.parent_id in seen:
                    break
                seen.add(cur.parent_id)
                cur = await Folder.get_or_none(id=cur.parent_id)
        folder.parent_id = parent_id or None
    await folder.save()
    live.templates_changed()
    return folder


async def delete_folder(folder_id) -> None:
    folder = await _get_folder(folder_id)
    has_sub = await Folder.filter(parent_id=folder.id).exists()
    has_items = (
        await Template.filter(folder_id=folder.id, is_active=True, archived_at__isnull=True).exists()
        or await ContentItem.filter(folder_id=folder.id, archived_at__isnull=True).exists()
        or await Form.filter(folder_id=folder.id).exists()
    )
    if has_sub or has_items:
        raise ValueError("Only empty folders can be deleted. Move or archive what's inside first.")
    await folder.delete()
    live.templates_changed()


async def check_folder(folder_id, section: str):
    if folder_id:
        await _get_folder(folder_id, section)
    return folder_id or None


# ---------------------------------------------------------------- templates

def new_template_key(name: str) -> str:
    """Internal unique key (staff never type it any more)."""
    base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:60] or "template"
    return f"{base}_{secrets.token_hex(3)}"


async def list_templates(archived: bool = False) -> list[Template]:
    return await Template.filter(is_active=True, archived_at__isnull=not archived)


async def _get_template(template_id) -> Template:
    t = await Template.get_or_none(id=template_id, is_active=True)
    if not t:
        raise ValueError("Template not found")
    return t


async def get_template(template_id) -> Template:
    return await _get_template(template_id)


async def create_blank_template(name: str, folder_id, user_name: str) -> Template:
    name = _clean_name(name, "Template name")
    folder_id = await check_folder(folder_id, "templates")
    t = await Template.create(
        name=name, template_key=new_template_key(name), kind="document", engine="own",
        content={"type": "doc", "content": [{"type": "paragraph"}]},
        page_settings={"size": "A4", "orientation": "portrait"},
        folder_id=folder_id, created_by=user_name,
    )
    live.templates_changed()
    return t


async def update_template(template_id, name: str | None, description: str | None, folder_id, move: bool) -> Template:
    t = await _get_template(template_id)
    if name is not None:
        t.name = _clean_name(name, "Template name")
    if description is not None:
        t.description = description.strip()[:2000]
    if move:
        t.folder_id = await check_folder(folder_id, "templates")
    await t.save()
    live.templates_changed()
    return t


async def duplicate_template(template_id, user_name: str) -> Template:
    src = await _get_template(template_id)
    name = f"{src.name} (copy)"[:255]
    # The PDF file in storage is shared (never changed after upload), so the copy can point at it.
    t = await Template.create(
        name=name, template_key=new_template_key(src.name), description=src.description,
        pdf_storage_key=src.pdf_storage_key, fields_json=src.fields_json, kind=src.kind,
        content=src.content, page_settings=src.page_settings, folder_id=src.folder_id,
        engine="own",  # copies always use our own signing (a Documenso template can't be copied there)
        created_by=user_name,
    )
    live.templates_changed()
    return t


async def set_template_archived(template_id, archived: bool) -> Template:
    t = await _get_template(template_id)
    t.archived_at = _now() if archived else None
    if not archived and t.folder_id and not await Folder.filter(id=t.folder_id).exists():
        t.folder_id = None  # its folder was deleted meanwhile → back to the top level
    await t.save()
    live.templates_changed()
    return t


# ---------------------------------------------------------------- content library

async def list_content_items(archived: bool = False) -> list[ContentItem]:
    return await ContentItem.filter(archived_at__isnull=not archived)


async def _get_item(item_id) -> ContentItem:
    item = await ContentItem.get_or_none(id=item_id)
    if not item:
        raise ValueError("Content item not found")
    return item


async def create_content_item(name: str, folder_id, user_name: str) -> ContentItem:
    item = await ContentItem.create(
        name=_clean_name(name), folder_id=await check_folder(folder_id, "content_library"),
        content={"type": "doc", "content": [{"type": "paragraph"}]}, created_by=user_name,
    )
    live.templates_changed()
    return item


async def update_content_item(item_id, name: str | None, folder_id, move: bool, content: dict | None) -> ContentItem:
    item = await _get_item(item_id)
    if name is not None:
        item.name = _clean_name(name)
    if move:
        item.folder_id = await check_folder(folder_id, "content_library")
    if content is not None:
        item.content = content
    await item.save()
    live.templates_changed()
    return item


async def duplicate_content_item(item_id, user_name: str) -> ContentItem:
    src = await _get_item(item_id)
    item = await ContentItem.create(
        name=f"{src.name} (copy)"[:255], folder_id=src.folder_id, content=src.content, created_by=user_name,
    )
    live.templates_changed()
    return item


async def set_content_item_archived(item_id, archived: bool) -> ContentItem:
    item = await _get_item(item_id)
    item.archived_at = _now() if archived else None
    if not archived and item.folder_id and not await Folder.filter(id=item.folder_id).exists():
        item.folder_id = None
    await item.save()
    live.templates_changed()
    return item


# ---------------------------------------------------------------- editor documents (ROADMAP 14.2)

MAX_DOC_BYTES = 8 * 1024 * 1024
PAGE_SIZES = {"A4", "Letter", "Legal"}


def _clean_design(d, depth: int = 0):
    """Keep only plain values (text ≤ 2000 chars, numbers, true/false) in a small nested object."""
    if depth > 3:
        return {}
    out = {}
    for k, v in list(d.items())[:80]:
        k = str(k)[:40]
        if isinstance(v, bool) or isinstance(v, (int, float)) and abs(v) < 1e6:
            out[k] = v
        elif isinstance(v, str):
            out[k] = v[:2000]
        elif isinstance(v, dict):
            out[k] = _clean_design(v, depth + 1)
    return out


def _check_automations(rules) -> list[dict]:
    """Automations panel: when <event> → notify these people / email them the signed copy."""
    out = []
    for a in (rules or [])[:20]:
        if not isinstance(a, dict) or a.get("when") not in ("sent", "viewed", "completed", "declined"):
            continue
        action = a.get("action")
        if action not in ("notify", "email_copy") or (action == "email_copy" and a["when"] != "completed"):
            continue  # a signed copy only exists when everyone has signed
        emails = []
        for e in (a.get("emails") or [])[:10]:
            e = str(e).strip().lower()[:254]
            if re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", e) and e not in emails:
                emails.append(e)
        out.append({"id": str(a.get("id") or len(out))[:40], "when": a["when"], "action": action, "emails": emails})
    return out


def _check_page_settings(ps: dict) -> dict:
    out = {
        "size": ps.get("size") if ps.get("size") in PAGE_SIZES else "A4",
        "orientation": "landscape" if ps.get("orientation") == "landscape" else "portrait",
    }
    margins = ps.get("margins") or {}
    out["margins"] = {k: max(0, min(60, float(margins.get(k, 20)))) for k in ("top", "right", "bottom", "left")}  # mm
    for k in ("fontFamily", "fontSize", "color", "lineHeight", "background"):
        if ps.get(k) not in (None, ""):
            out[k] = ps[k]
    # Roles (PandaDoc): who takes part; fields point at a role id.
    roles = []
    for r in (ps.get("roles") or [])[:20]:
        if not isinstance(r, dict) or not str(r.get("id") or "").strip():
            continue
        roles.append({
            "id": str(r["id"])[:40],
            "name": (str(r.get("name") or "Role").strip() or "Role")[:60],
            "color": str(r.get("color") or "#7c3aed")[:20],
            "kind": r.get("kind") if r.get("kind") in ("staff", "signer", "viewer") else "signer",
            "order": max(1, min(99, int(r.get("order") or 1))),
        })
        # Pre-assigned person (PandaDoc): "" = picked when sending, "sender" = whoever sends it, or a fixed person.
        assign = r.get("assign")
        if assign == "sender":
            roles[-1]["assign"] = "sender"
        elif isinstance(assign, dict) and "@" in str(assign.get("email") or ""):
            roles[-1]["assign"] = {"email": str(assign["email"]).strip()[:254], "name": str(assign.get("name") or "").strip()[:120]}
    if roles:
        out["roles"] = roles
    # Custom variables (PandaDoc "[Tenant.Outstanding]") + default values.
    variables = []
    for v in (ps.get("variables") or [])[:200]:
        if isinstance(v, dict) and str(v.get("name") or "").strip():
            variables.append({"name": str(v["name"]).strip()[:80], "value": str(v.get("value") or "")[:500]})
    if variables:
        out["variables"] = variables
    # Workflow (PandaDoc): signing order, redirect after completion, reminders, expiry, default email.
    wf = ps.get("workflow")
    if isinstance(wf, dict):
        url = str(wf.get("redirectUrl") or "").strip()[:500]
        out["workflow"] = {
            "signingOrder": bool(wf.get("signingOrder", True)),
            "redirectUrl": url if url.startswith("https://") else "",
            "reminderDays": max(0, min(30, int(wf.get("reminderDays") or 0))),
            "expiryDays": max(1, min(180, int(wf.get("expiryDays") or 30))),
            "emailSubject": str(wf.get("emailSubject") or "")[:200],
            "emailMessage": str(wf.get("emailMessage") or "")[:2000],
            # PandaDoc "Manage" settings + recipient permissions
            "approvalRequired": bool(wf.get("approvalRequired", False)),
            "approvers": [str(x)[:254] for x in (wf.get("approvers") or [])[:10] if "@" in str(x)],
            "documentForwarding": bool(wf.get("documentForwarding", False)),
            "signatureForwarding": bool(wf.get("signatureForwarding", False)),
            "suggestEdits": bool(wf.get("suggestEdits", False)),
            "resolveSuggestedEdits": bool(wf.get("resolveSuggestedEdits", False)),
            "download": bool(wf.get("download", True)),
            "attachPdf": bool(wf.get("attachPdf", True)),
            "automations": _check_automations(wf.get("automations")),
        }
    # Design (PandaDoc "Design" panel): theme colour, typography, table / pricing / contents styles,
    # background, header and footer. Plain values only, size-limited.
    if isinstance(ps.get("design"), dict):
        out["design"] = _clean_design(ps["design"])
    return out


async def get_document(template_id) -> Template:
    t = await _get_template(template_id)
    if t.kind != "document":
        raise ValueError("This template is a PDF template")
    return t


async def save_document(template_id, content: dict, page_settings: dict | None, base_updated_at: datetime | None) -> Template:
    import json
    t = await get_document(template_id)
    if content.get("type") != "doc" or not isinstance(content.get("content"), list):
        raise ValueError("The document couldn't be read. Reload the page and try again.")
    if len(json.dumps(content)) > MAX_DOC_BYTES:
        raise ValueError("The document is too big to save (images should be uploaded, not pasted).")
    # Someone else saved meanwhile → don't silently overwrite their work.
    # Compared with the last *document* save only — renaming or moving the template doesn't count.
    last = t.document_saved_at or t.updated_at
    if base_updated_at and last and abs((last - base_updated_at).total_seconds()) > 0.001:
        raise PermissionError("Someone else saved this template meanwhile. Reload to see their changes.")
    t.content = content
    t.document_saved_at = datetime.now(timezone.utc)
    if page_settings is not None:
        t.page_settings = _check_page_settings(page_settings)
    await t.save()
    live.templates_changed()
    return t
