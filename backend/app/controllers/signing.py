"""Public signing API — no staff login. The link token is the key; the email code adds a browser session.

    GET    /api/sign/{token}                  what the signing page shows
    GET    /api/sign/{token}/pdf              the agreement (template PDF)
    POST   /api/sign/{token}/code             email a 6-digit code
    POST   /api/sign/{token}/code/verify      {code} → sets the signing cookie
    POST   /api/sign/{token}/consent          agree to sign electronically
    PUT    /api/sign/{token}/values           autosave own answers {field id: value}
    POST   /api/sign/{token}/upload           multipart: field_id, file, capture?, signature_kind?
    DELETE /api/sign/{token}/upload/{id}      remove an uploaded file
    POST   /api/sign/{token}/finish           sign
    POST   /api/sign/{token}/decline          {reason}
    GET    /api/verify/{reference}            public verify page data (QR on the certificate)
"""
from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field

from app.config import settings
from app.models.contract import Contract, ContractStatus
from app.models.file import ContractFile, FileKind
from app.models.recipient import Recipient
from app.models.template import Template
from app.services import signing_service as svc
from app.services import storage
from app.utils.device import request_meta

router = APIRouter()


class CodeIn(BaseModel):
    code: str = Field(min_length=4, max_length=10)


class DeclineIn(BaseModel):
    reason: str = Field(default="", max_length=1000)


class ValuesIn(BaseModel):
    values: dict[str, str | bool | list[str] | float | int | None]


def _cookie_name(r: Recipient) -> str:
    return f"lh_sign_{r.id.hex[:16]}"


async def _load(token: str, request: Request):
    try:
        r, contract = await svc.by_token(token)
    except svc.SigningError as e:
        raise HTTPException(status_code=e.code, detail=str(e))
    tmpl = await Template.get_or_none(template_key=contract.template_key)
    if not tmpl and contract.doc:
        tmpl = Template(fields_json=[])  # editor contracts carry their own copy of the document
    if not tmpl:
        raise HTTPException(status_code=404, detail="This agreement isn't available.")
    return r, contract, tmpl, request.cookies.get(_cookie_name(r))


def _err(e: svc.SigningError):
    return HTTPException(status_code=e.code, detail=str(e))


@router.get("/sign/{token}")
async def page(token: str, request: Request):
    r, contract, tmpl, cookie = await _load(token, request)
    ip, device = request_meta(request)
    if svc.stage(r, contract) in ("sign", "signed", "view", "waiting"):
        await svc.mark_opened(r, contract, ip, device)
    return await svc.page_data(r, contract, tmpl, cookie)


@router.get("/sign/{token}/pdf")
async def pdf(token: str, request: Request):
    r, contract, tmpl, cookie = await _load(token, request)
    if svc.stage(r, contract) == "closed" or (svc.stage(r, contract) in ("sign", "signed") and not svc.session_ok(r, cookie)):
        raise HTTPException(status_code=401, detail="Please confirm the code we emailed you first.")
    if contract.status == ContractStatus.ARCHIVED:  # finished: show the signed copy
        f = await ContractFile.filter(contract=contract, kind=FileKind.SIGNED_PDF).first()
        if f:
            return Response(await storage.download(f.storage_key), media_type="application/pdf",
                            headers={"Cache-Control": "private, no-store"})
    data = await storage.download(tmpl.pdf_storage_key)
    return Response(data, media_type="application/pdf", headers={"Cache-Control": "private, no-store"})


@router.post("/sign/{token}/code")
async def send_code(token: str, request: Request):
    r, contract, _, _ = await _load(token, request)
    try:
        await svc.send_code(r, contract, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    return {"sent": True, "email_hint": svc.mask_email(r.email)}


@router.post("/sign/{token}/code/verify")
async def verify_code(token: str, body: CodeIn, request: Request, response: Response):
    r, contract, _, _ = await _load(token, request)
    try:
        session = await svc.verify_code(r, contract, body.code, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    response.set_cookie(
        _cookie_name(r), session, max_age=svc.SESSION_HOURS * 3600, httponly=True,
        secure=settings.cookie_secure, samesite=settings.cookie_samesite, path="/api/sign",  # type: ignore[arg-type]
    )
    return {"verified": True}


@router.post("/sign/{token}/consent")
async def consent(token: str, request: Request):
    r, contract, _, cookie = await _load(token, request)
    try:
        await svc.consent(r, contract, cookie, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    return {"consented": True}


@router.put("/sign/{token}/values")
async def save_values(token: str, body: ValuesIn, request: Request):
    r, contract, tmpl, cookie = await _load(token, request)
    try:
        values = await svc.save_values(r, contract, tmpl, body.values, cookie)
    except svc.SigningError as e:
        raise _err(e)
    except ValueError as e:  # field_rules messages are safe to show
        raise HTTPException(status_code=400, detail=str(e))
    await contract.refresh_from_db()
    return {"values": values, "custom_values": contract.custom_values if r.role == "operator" else None}


@router.post("/sign/{token}/upload")
async def upload(
    token: str, request: Request, field_id: str = Form(...), file: UploadFile = File(...),
    capture: str | None = Form(None), signature_kind: str | None = Form(None),
):
    r, contract, tmpl, cookie = await _load(token, request)
    data = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    try:
        up = await svc.add_upload(r, contract, tmpl, field_id, data, file.filename or "", cookie,
                                  *request_meta(request), capture=capture, signature_kind=signature_kind)
    except svc.SigningError as e:
        raise _err(e)
    return {"id": str(up.id), "filename": up.filename, "content_type": up.content_type,
            "url": await storage.signed_url(up.storage_key, expires_in=600), "values": r.values}


@router.delete("/sign/{token}/upload/{upload_id}")
async def remove_upload(token: str, upload_id: str, request: Request):
    r, contract, _, cookie = await _load(token, request)
    try:
        values = await svc.remove_upload(r, contract, upload_id, cookie)
    except svc.SigningError as e:
        raise _err(e)
    return {"values": values}


@router.post("/sign/{token}/finish")
async def finish(token: str, request: Request):
    r, contract, tmpl, cookie = await _load(token, request)
    try:
        completed = await svc.finish(r, contract, tmpl, cookie, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    return {"signed": True, "completed": completed}


@router.post("/sign/{token}/decline")
async def decline(token: str, body: DeclineIn, request: Request):
    r, contract, _, cookie = await _load(token, request)
    try:
        await svc.decline(r, contract, body.reason, cookie, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    return {"declined": True}


# ---------------- editor templates ----------------
class ForwardIn(BaseModel):
    name: str = Field(default="", max_length=255)
    email: str = Field(min_length=3, max_length=254)
    reason: str = Field(default="", max_length=1000)


class SuggestIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    quote: str = Field(default="", max_length=500)


def _email_ok(v: str) -> str:
    import re
    v = v.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    return v


@router.get("/sign/{token}/document.pdf")
async def document_pdf(token: str, request: Request):
    """Signed copy once finished (always allowed when the PDF isn't emailed); before that a preview
    of the document if the template allows downloading."""
    from app.services import doc_contract_service, render_service
    r, contract, tmpl, cookie = await _load(token, request)
    if not contract.doc:
        raise HTTPException(status_code=404, detail="Not available.")
    st = svc.stage(r, contract)
    if st == "closed" or (st in ("sign", "signed") and not svc.session_ok(r, cookie)):
        raise HTTPException(status_code=401, detail="Please confirm the code we emailed you first.")
    wf = doc_contract_service.workflow(contract)
    if contract.status == ContractStatus.ARCHIVED:
        f = await ContractFile.filter(contract=contract, kind=FileKind.SIGNED_PDF).first()
        if f and (wf.get("download") or not wf.get("attachPdf")):
            return Response(await storage.download(f.storage_key), media_type="application/pdf",
                            headers={"Cache-Control": "private, no-store",
                                     "Content-Disposition": f'attachment; filename="{contract.reference}-signed.pdf"'})
        raise HTTPException(status_code=403, detail="Downloading isn't allowed for this document.")
    if not wf.get("download"):
        raise HTTPException(status_code=403, detail="Downloading isn't allowed for this document.")
    pdf = await render_service.render_pdf(contract, preview=True)
    return Response(pdf, media_type="application/pdf", headers={"Cache-Control": "private, no-store",
                    "Content-Disposition": f'attachment; filename="{contract.reference}.pdf"'})


@router.get("/sign/{token}/attachments/{att_id}")
async def attachment(token: str, att_id: str, request: Request):
    r, contract, _, cookie = await _load(token, request)
    st = svc.stage(r, contract)
    if st == "closed" or (st in ("sign", "signed") and not svc.session_ok(r, cookie)):
        raise HTTPException(status_code=401, detail="Please confirm the code we emailed you first.")
    a = next((x for x in contract.attachments or [] if x.get("id") == att_id), None)
    if not a:
        raise HTTPException(status_code=404, detail="Attachment not found.")
    return {"url": await storage.signed_url(a["storage_key"], expires_in=300, download=a["name"])}


@router.post("/sign/{token}/forward")
async def forward(token: str, body: ForwardIn, request: Request):
    r, contract, _, cookie = await _load(token, request)
    try:
        await svc.forward_copy(r, contract, body.name, _email_ok(body.email), cookie, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    return {"forwarded": True}


@router.post("/sign/{token}/reassign")
async def reassign(token: str, body: ForwardIn, request: Request):
    r, contract, _, cookie = await _load(token, request)
    try:
        await svc.reassign(r, contract, body.name, _email_ok(body.email), body.reason, cookie, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    return {"reassigned": True}


@router.post("/sign/{token}/suggestions")
async def suggest(token: str, body: SuggestIn, request: Request):
    r, contract, _, cookie = await _load(token, request)
    try:
        item = await svc.suggest_edit(r, contract, body.text, body.quote, cookie, *request_meta(request))
    except svc.SigningError as e:
        raise _err(e)
    return {k: item.get(k) for k in ("id", "by", "text", "quote", "at")}


@router.post("/sign/{token}/suggestions/{suggestion_id}/resolve")
async def resolve(token: str, suggestion_id: str, request: Request):
    r, contract, _, cookie = await _load(token, request)
    try:
        await svc.resolve_suggestion(contract, suggestion_id, r.name, recipient=r, cookie=cookie)
    except svc.SigningError as e:
        raise _err(e)
    return {"ok": True}


@router.get("/render/{contract_id}")
async def render_data(contract_id: str, key: str):
    """Data for the print page Chromium turns into the PDF. Needs the short-lived key from render_service."""
    from app.services import render_service
    try:
        render_service.check_key(contract_id, key)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    contract = await Contract.get_or_none(id=contract_id)
    if not contract or not contract.doc:
        raise HTTPException(status_code=404, detail="Not found.")
    return await render_service.payload(contract)


@router.get("/verify/{reference}")
async def verify(reference: str):
    """Public: is this a genuine Living High document? Names are shortened (Jane S.); no emails, no answers."""
    contract = await Contract.get_or_none(reference=reference.strip().upper())
    if not contract or contract.engine != "own":
        raise HTTPException(status_code=404, detail="We couldn't find a document with this ID.")
    signed = await ContractFile.filter(contract=contract, kind=FileKind.SIGNED_PDF).first()
    people = await Recipient.filter(contract=contract, role__in=["operator", "tenant"]).exclude(status="viewer").order_by("role", "slot")

    def short(name: str) -> str:
        parts = name.split()
        return f"{parts[0]} {parts[-1][0]}." if len(parts) > 1 else (parts[0] if parts else "Signer")

    return {
        "reference": contract.reference,
        "status": contract.status.value,
        "completed_at": contract.completed_at,
        "signers": [{"name": short(p.name), "role": p.role_name or ("Living High" if p.role == "operator" else f"Tenant {p.slot}"),
                     "signed_at": p.signed_at} for p in people],
        "signed_sha256": signed.sha256 if signed else None,
    }
