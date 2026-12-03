from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from app.config import settings
from app.utils.device import request_meta
from app import modules
from app.deps import current_user
from app.modules import require
from app.models.contract import Contract
from app.models.user import User
from app.services.auth_service import can_access_contract, sees_all_contracts
from app.schemas.contract import (
    CreateContractRequest, SendContractRequest, ContractSummary, ContractDetail,
    RecipientIn, RecipientPatch, CopyLinkRequest,
)
from app.models.recipient import Recipient, Upload
import re
from app.models.file import ContractFile, FileKind
from app.services import contract_service, doc_contract_service, notify_service, signing_service, storage

router = APIRouter()


@router.post("/", status_code=201, dependencies=[Depends(require("new_contract"))])
async def create_contract(body: CreateContractRequest, user: User = Depends(current_user)):
    try:
        contract = await contract_service.create_contract(body, owner=user)
    except ValueError as e:  # a staff answer doesn't match the template
        raise HTTPException(status_code=400, detail=str(e))
    return {"id": str(contract.id), "status": contract.status}


# ---------------- editor templates (ROADMAP 14.8) ----------------
class _Person(BaseModel):
    role_id: str = Field(max_length=40)
    name: str = Field(default="", max_length=255)
    email: str = Field(default="", max_length=254)


class _Viewer(BaseModel):
    name: str = Field(default="", max_length=255)
    email: str = Field(max_length=254)


class CreateDocumentContract(BaseModel):
    template_id: str
    title: str | None = Field(default=None, max_length=255)
    people: list[_Person] = Field(default=[], max_length=20)
    viewers: list[_Viewer] = Field(default=[], max_length=20)
    variables: dict[str, str | None] = {}


class DocumentIn(BaseModel):
    content: dict
    page_settings: dict | None = None


class DraftPatch(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    variables: dict[str, str | None] | None = None


class ApprovalRequestIn(BaseModel):
    send_after: bool = False  # staff pressed Send: goes out by itself once approved
    email_subject: str | None = Field(default=None, max_length=255)
    email_message: str | None = Field(default=None, max_length=2000)


class ApprovalIn(BaseModel):
    approve: bool
    direct: bool = False  # "Approve & send" in the editor: no request needed
    note: str | None = Field(default=None, max_length=1000)


@router.post("/document", status_code=201, dependencies=[Depends(require("editor_sending"))])
async def create_document_contract(body: CreateDocumentContract, user: User = Depends(current_user)):
    try:
        c = await doc_contract_service.create(user, body.template_id, body.title, [p.model_dump() for p in body.people],
                                              [v.model_dump() for v in body.viewers], body.variables)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"id": str(c.id), "status": c.status.value, "approval_required": doc_contract_service.needs_approval(c)}


@router.get("/{contract_id}/document", dependencies=[Depends(require("editor_sending"))])
async def get_contract_document(contract_id: str, user: User = Depends(current_user)):
    c = await _get_or_404(contract_id, user)
    if not c.doc:
        raise HTTPException(status_code=404, detail="This contract wasn't made from an editor template.")
    recipients = await Recipient.filter(contract=c).order_by("sign_order", "role", "slot")
    return {
        "id": str(c.id), "name": c.title or "", "kind": "document", "folder_id": None,
        "template_id": str(c.template_id) if c.template_id else None,
        "content": c.doc.get("content"), "page_settings": c.doc.get("page_settings") or {},
        "updated_at": c.updated_at, "status": c.status.value, "reference": c.reference,
        "variables": c.variables or {}, "approval_status": c.approval_status,
        "approval_required": bool(doc_contract_service.workflow(c).get("approvalRequired")),
        "can_approve": doc_contract_service.can_approve(c, user),
        "values": doc_contract_service.variable_values(c, recipients),
        "recipients": [contract_service.recipient_dict(r) for r in recipients],
        "workflow": {k: v for k, v in doc_contract_service.workflow(c).items() if k in ("emailSubject", "emailMessage", "signingOrder", "approvalRequired")},
    }


@router.put("/{contract_id}/document", dependencies=[Depends(require("editor_sending"))])
async def save_contract_document(contract_id: str, body: DocumentIn, user: User = Depends(current_user)):
    c = await _get_or_404(contract_id, user)
    try:
        c = await doc_contract_service.save_document(c, body.content, body.page_settings, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"id": str(c.id), "updated_at": c.updated_at, "approval_status": c.approval_status}


@router.patch("/{contract_id}/draft", dependencies=[Depends(require("editor_sending"))])
async def update_draft(contract_id: str, body: DraftPatch, user: User = Depends(current_user)):
    c = await _get_or_404(contract_id, user)
    try:
        c = await doc_contract_service.update_draft(c, title=body.title, variables=body.variables, actor=user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"id": str(c.id), "title": c.title, "variables": c.variables}


@router.post("/{contract_id}/approval/request", dependencies=[Depends(require("editor_sending"))])
async def request_approval(contract_id: str, body: ApprovalRequestIn | None = None, user: User = Depends(current_user)):
    c = await _get_or_404(contract_id, user)
    body = body or ApprovalRequestIn()
    try:
        c = await doc_contract_service.request_approval(c, user, send_after=body.send_after, subject=body.email_subject,
                                                        message=body.email_message)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    contract_service._notify(c)
    notify_service.approval_requested(c, user)
    return {"approval_status": c.approval_status}


@router.post("/{contract_id}/approval", dependencies=[Depends(require("editor_sending"))])
async def decide_approval(contract_id: str, body: ApprovalIn, user: User = Depends(current_user)):
    c = await _get_or_404(contract_id, user)
    try:
        c = await doc_contract_service.decide_approval(c, user, body.approve, body.note, direct=body.direct)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    problem = None
    if body.approve and c.send_on_approval:
        try:
            c = await signing_service.send(c, user, subject=c.send_subject, message=c.send_message)
        except ValueError as e:  # approved, but not sent: staff can press Send
            problem = str(e)
    contract_service._notify(c)
    notify_service.approval_decided(c, user, problem)
    return {"approval_status": c.approval_status, "status": c.status.value, "send_problem": problem}


@router.post("/{contract_id}/reopen", dependencies=[Depends(require("editor_sending"))])
async def reopen_contract(contract_id: str, user: User = Depends(current_user)):
    """"Edit & resend": back to a draft so the document can be changed (only while nobody has signed)."""
    c = await _get_or_404(contract_id, user)
    try:
        c = await signing_service.reopen(c, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"id": str(c.id), "status": c.status.value}


@router.get("/{contract_id}/private-answers")
async def private_answers(contract_id: str, user: User = Depends(current_user)):
    """Answers to "masked" fields — everyone else (and the shared PDF) only sees dots."""
    c = await _get_or_404(contract_id, user)
    return await doc_contract_service.private_answers(c) if c.doc else []


@router.post("/{contract_id}/suggestions/{suggestion_id}/resolve", dependencies=[Depends(require("editor_sending"))])
async def resolve_suggestion(contract_id: str, suggestion_id: str, user: User = Depends(current_user)):
    c = await _get_or_404(contract_id, user)
    try:
        await signing_service.resolve_suggestion(c, suggestion_id, user.name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"ok": True}


@router.get("/{contract_id}/preview.pdf", dependencies=[Depends(require("editor_sending"))])
async def preview_pdf(contract_id: str, user: User = Depends(current_user)):
    """The document as it would print right now (answers so far, not sealed)."""
    from app.services import render_service
    c = await _get_or_404(contract_id, user)
    if not c.doc:
        raise HTTPException(status_code=404, detail="Only editor-template contracts have a preview.")
    pdf = await render_service.render_pdf(c, preview=True)
    return Response(pdf, media_type="application/pdf", headers={"Cache-Control": "private, no-store",
                    "Content-Disposition": f'inline; filename="{c.reference or "preview"}.pdf"'})


@router.post("/{contract_id}/send")
async def send_contract(contract_id: str, body: SendContractRequest | None = None, user: User = Depends(current_user)):
    contract = await _get_or_404(contract_id, user)
    if contract.status.value != "draft":
        raise HTTPException(status_code=400, detail="Only draft contracts can be sent")
    if contract.engine == "own" and not modules.is_on("editor_sending" if contract.doc else "own_signing"):
        raise HTTPException(status_code=403, detail="Sending this kind of contract is coming soon.")
    body = body or SendContractRequest()
    if contract.engine == "own":
        try:
            contract = await signing_service.send(contract, user, subject=body.email_subject, message=body.email_message)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        return {"id": str(contract.id), "status": contract.status, "next_send_at": None}
    try:
        contract = await contract_service.send_contract(
            contract, subject=body.email_subject, message=body.email_message
        )
    except ValueError as e:  # includes DocumensoError — message is safe to show staff
        raise HTTPException(status_code=400, detail=str(e))
    return {
        "id": str(contract.id),
        "status": contract.status,
        "next_send_at": contract.next_send_at,  # set when queued (Documenso rate limit)
    }


@router.post("/{contract_id}/resend-email")
async def resend_email(contract_id: str, user: User = Depends(current_user)):
    contract = await _get_or_404(contract_id, user)
    try:
        kind = await contract_service.resend_email(contract)
    except ValueError as e:  # includes EmailError — message is safe to show staff
        raise HTTPException(status_code=400, detail=str(e))
    return {"sent": kind}


@router.post("/{contract_id}/cancel")
async def cancel_contract(contract_id: str, user: User = Depends(current_user)):
    contract = await _get_or_404(contract_id, user)
    try:
        contract = await contract_service.cancel_contract(contract, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"id": str(contract.id), "status": contract.status}


@router.post("/{contract_id}/sync")
async def sync_contract(contract_id: str, user: User = Depends(current_user)):
    """'Check status now': ask Documenso and catch up on anything missed."""
    contract = await _get_or_404(contract_id, user)
    try:
        changed = await contract_service.sync_contract(contract)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await contract.refresh_from_db()
    return {"id": str(contract.id), "status": contract.status, "changed": changed}


# ---------------- people on an own-engine contract ----------------
async def _recipient(contract, recipient_id: str) -> Recipient:
    try:
        r = await Recipient.get_or_none(id=recipient_id, contract=contract)
    except Exception:
        r = None
    if not r or contract.engine != "own":
        raise HTTPException(status_code=404, detail="Recipient not found")
    return r


@router.get("/{contract_id}/recipients")
async def list_recipients(contract_id: str, user: User = Depends(current_user)):
    contract = await _get_or_404(contract_id, user)
    people = await Recipient.filter(contract=contract).order_by("role", "slot")
    return [contract_service.recipient_dict(r) for r in people]


@router.post("/{contract_id}/recipients", status_code=201)
async def add_recipient(contract_id: str, body: RecipientIn, user: User = Depends(current_user)):
    """Add another tenant, operator or viewer (CC) — before or after sending."""
    contract = await _get_or_404(contract_id, user)
    if contract.engine != "own":
        raise HTTPException(status_code=400, detail="People can only be added to contracts that use our own signing.")
    try:
        r = await signing_service.add_recipient(contract, user, body.role, body.name, str(body.email))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return contract_service.recipient_dict(r)


@router.patch("/{contract_id}/recipients/{recipient_id}")
async def update_recipient(contract_id: str, recipient_id: str, body: RecipientPatch, user: User = Depends(current_user)):
    """Fix a name or email (a new link is emailed; the old one stops working), or turn the email code on/off."""
    contract = await _get_or_404(contract_id, user)
    r = await _recipient(contract, recipient_id)
    try:
        r = await signing_service.update_recipient(contract, r, user, name=body.name,
                                                   email=str(body.email) if body.email else None,
                                                   require_code=body.require_code)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return contract_service.recipient_dict(r)


@router.delete("/{contract_id}/recipients/{recipient_id}", status_code=204)
async def remove_recipient(contract_id: str, recipient_id: str, user: User = Depends(current_user)):
    contract = await _get_or_404(contract_id, user)
    r = await _recipient(contract, recipient_id)
    try:
        await signing_service.remove_recipient(contract, r, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/{contract_id}/recipients/{recipient_id}/link")
async def copy_link(contract_id: str, recipient_id: str, body: CopyLinkRequest | None = None,
                    user: User = Depends(current_user)):
    """The person's personal link, to send another way (WhatsApp, SMS…). Every copy is in the audit log."""
    contract = await _get_or_404(contract_id, user)
    r = await _recipient(contract, recipient_id)
    try:
        url = await signing_service.copy_link(contract, r, user, skip_code=bool(body and body.skip_code))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"url": url, "require_code": r.require_code}


@router.post("/{contract_id}/recipients/{recipient_id}/resend")
async def resend_to(contract_id: str, recipient_id: str, user: User = Depends(current_user)):
    contract = await _get_or_404(contract_id, user)
    r = await _recipient(contract, recipient_id)
    try:
        await signing_service.resend(contract, r, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"sent": True}


@router.post("/{contract_id}/sign-now")
async def sign_now(contract_id: str, request: Request, response: Response, user: User = Depends(current_user)):
    """"Fill in & sign now" for the Operator who is signed in to the staff app."""
    contract = await _get_or_404(contract_id, user)
    try:
        r, url, session = await signing_service.sign_now(contract, user, *request_meta(request))
    except ValueError as e:
        raise HTTPException(status_code=getattr(e, "code", 400), detail=str(e))
    response.set_cookie(
        f"lh_sign_{r.id.hex[:16]}", session, max_age=signing_service.SESSION_HOURS * 3600, httponly=True,
        secure=settings.cookie_secure, samesite=settings.cookie_samesite, path="/api/sign",  # type: ignore[arg-type]
    )
    return {"url": url, "path": "/sign/" + url.rsplit("/sign/", 1)[1]}


@router.get("/{contract_id}/uploads")
async def list_uploads(contract_id: str, user: User = Depends(current_user)):
    """ID files and live photos the signers gave (short-lived links). Same access as the contract."""
    contract = await _get_or_404(contract_id, user)
    people = {str(r.id): r for r in await Recipient.filter(contract=contract)}
    out = []
    for u in await Upload.filter(contract=contract, replaced=False, kind__in=["attachment", "photo"]).order_by("created_at"):
        who = people.get(str(u.recipient_id))
        out.append({"id": str(u.id), "kind": u.kind, "filename": u.filename, "content_type": u.content_type,
                    "size": u.size, "capture": u.capture, "created_at": u.created_at,
                    "who": who.name if who else None, "role": who.role if who else None, "slot": who.slot if who else None,
                    "url": await storage.signed_url(u.storage_key, expires_in=300)})
    return out


@router.get("/overview")
async def contracts_overview(user: User = Depends(current_user)):
    """Contracts with their timelines. Admins/Managers see all; Members see their own."""
    return await contract_service.overview(None if sees_all_contracts(user) else user)


@router.get("/{contract_id}/files/{kind}")
async def download_file(contract_id: str, kind: FileKind, user: User = Depends(current_user)):
    """Short-lived download link for the signed PDF or the certificate from our own storage."""
    contract = await _get_or_404(contract_id, user)
    f = await ContractFile.filter(contract=contract, kind=kind).first()
    if not f and kind == FileKind.AUDIT_LOG:
        f = await contract_service.ensure_audit_log(contract)  # older contracts: fetch it now
    if not f:
        raise HTTPException(status_code=404, detail="This file isn't available yet. It appears once the tenant has signed.")
    safe = re.sub(r"[^A-Za-z0-9 _-]", "", contract.tenant_name).strip().replace(" ", "-").lower() or "contract"
    names = {FileKind.SIGNED_PDF: "signed-agreement", FileKind.CERTIFICATE: "certificate", FileKind.AUDIT_LOG: "audit-log"}
    filename = f"{safe}-{names[kind]}.pdf"
    return {"url": await storage.signed_url(f.storage_key, expires_in=300, download=filename)}


@router.get("/", response_model=list[ContractSummary])
async def list_contracts(user: User = Depends(current_user)):
    q = Contract.all() if sees_all_contracts(user) else Contract.filter(owner_id=user.id)
    return await q


@router.get("/{contract_id}", response_model=ContractDetail)
async def get_contract(contract_id: str, user: User = Depends(current_user)):
    return await _get_or_404(contract_id, user)


async def _get_or_404(contract_id: str, user: User) -> Contract:
    try:
        contract = await Contract.get_or_none(id=contract_id)
    except Exception:  # malformed id
        contract = None
    # Same answer for "doesn't exist" and "not yours" — don't reveal other people's contracts.
    if not contract or not can_access_contract(user, contract):
        raise HTTPException(status_code=404, detail="Contract not found")
    return contract
