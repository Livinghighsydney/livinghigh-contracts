"""When everyone has signed: build the signed PDF, certificate and audit log, seal, store, email.

Steps (safe to repeat — files that already exist are reused):
 1. Draw every answer + signature onto the template PDF (pdf_fill), add "Additional tenant" pages.
 2. Certificate of Completion + Audit Log (certificate_pdf) from our own records.
 3. Signed PDF = agreement pages + certificate, digitally sealed (utils/seal).
 4. Store signed PDF, certificate, audit log in Supabase with SHA-256 → status "archived".
 5. Email the signed copy to every operator, tenant and viewer.
"""
import asyncio
import logging
from datetime import datetime, timedelta, timezone

from app.config import settings
from app.models.contract import Contract, ContractStatus
from app.models.event import Event
from app.models.file import ContractFile, FileKind
from app.models.recipient import Recipient, Upload
from app.models.template import Template
from app.services import audit, certificate_pdf as cert, email_service, field_rules, notify_service, pdf_fill, storage
from app.services.certificate_pdf import SYDNEY
from app.utils import seal
from app.utils.hashing import sha256_hex

logger = logging.getLogger(__name__)
_locks: dict[str, asyncio.Lock] = {}


async def finalise_safely(contract_id: str) -> None:
    try:
        await finalise(contract_id)
    except Exception:
        logger.exception("Finalising contract %s failed", contract_id)
        await audit.log(contract_id, "contract.finalise_failed", {})


async def finalise(contract_id: str) -> None:
    from app.services import contract_service

    lock = _locks.setdefault(contract_id, asyncio.Lock())
    async with lock:
        contract = await Contract.get_or_none(id=contract_id)
        if not contract or contract.engine != "own":
            return
        if contract.status not in (ContractStatus.COMPLETED, ContractStatus.ARCHIVED):
            return
        signed = await ContractFile.filter(contract=contract, kind=FileKind.SIGNED_PDF).first()
        if signed:
            signed_pdf = await storage.download(signed.storage_key)
        else:
            signed_pdf = await _build_and_store(contract)
        if contract.status != ContractStatus.ARCHIVED:
            contract.status = ContractStatus.ARCHIVED
            await contract.save(update_fields=["status", "updated_at"])
            contract_service._notify(contract)
        if await Event.filter(contract=contract, type="email.completed_copy_sent").exists():
            return
        try:
            await contract_service._send_completed_copy(contract, signed_pdf, only_missing=True)
            done = {(e.payload or {}).get("to_hash") for e in await Event.filter(contract=contract, type="email.automation_copy_sent")}
            await notify_service.send_copies(contract, signed_pdf, contract_service.signed_filename(contract), done)
        except email_service.EmailError as exc:
            await audit.log(contract.id, "email.completed_copy_failed", {"reason": str(exc)[:200]})
            return
        await audit.log(contract.id, "email.completed_copy_sent", {})


# ---------------- things that were cut off by a restart or failed ----------------
RETRY_SECONDS, MAX_TRIES, QUIET = 600, 6, timedelta(minutes=3)


async def retry_unfinished() -> int:
    """Signed contracts without their PDF, and signed copies that couldn't be emailed: try again, up to 6 times each."""
    from app.services import signing_service

    before = datetime.now(timezone.utc) - QUIET  # leave alone what is being worked on right now
    n = 0
    # The last person signed but the server stopped before the next step.
    for c in await Contract.filter(engine="own", status__in=[ContractStatus.SENT, ContractStatus.VIEWED], updated_at__lt=before):
        signers = [r for r in await Recipient.filter(contract=c) if r.role != "viewer" and r.status != "viewer"]
        if signers and all(r.status == "signed" for r in signers) and max(r.signed_at for r in signers) < before:
            await signing_service.advance(c)
            n += 1
    since = before - timedelta(days=14)
    watched = ["email.completed_copy_sent", "email.completed_copy_resent", "email.completed_copy_failed", "contract.finalise_failed"]
    for c in await Contract.filter(engine="own", status__in=[ContractStatus.COMPLETED, ContractStatus.ARCHIVED],
                                   completed_at__gte=since, completed_at__lt=before):
        types = [e.type for e in await Event.filter(contract=c, type__in=watched)]
        if c.status == ContractStatus.ARCHIVED and ("email.completed_copy_sent" in types or "email.completed_copy_resent" in types):
            continue
        if sum(t in ("email.completed_copy_failed", "contract.finalise_failed") for t in types) >= MAX_TRIES:
            continue  # staff can still press "Resend signed copy"
        await finalise_safely(str(c.id))
        n += 1
    return n


async def retry_loop() -> None:
    while True:
        try:
            await retry_unfinished()
        except Exception:
            logger.exception("Retry run failed")
        await asyncio.sleep(RETRY_SECONDS)


# ---------------- building the files ----------------
async def _build_and_store(contract: Contract) -> bytes:
    recipients = await Recipient.filter(contract=contract).order_by("role", "slot")
    await ContractFile.filter(contract=contract).delete()  # half-finished files from a run that was cut off
    if contract.doc:
        return await _build_doc(contract, recipients)
    tmpl = await Template.get(template_key=contract.template_key)
    template_pdf = await storage.download(tmpl.pdf_storage_key)
    fields = tmpl.fields_json or []
    uploads = {str(u.id): u for u in await Upload.filter(contract=contract, replaced=False)}
    images: dict[str, bytes] = {}

    async def image(upload_id) -> bytes | None:
        u = uploads.get(str(upload_id)) if upload_id else None
        if not u or u.content_type not in ("image/png", "image/jpeg"):
            return None
        if u.id not in images:
            images[str(u.id)] = await storage.download(u.storage_key)
        return images[str(u.id)]

    agreement = pdf_fill.fill(template_pdf, await _items(contract, fields, recipients, uploads, image))
    extra_pages = []
    for r in recipients:
        if r.role == "tenant" and r.slot > 1:
            extra_pages.append(await _extra_tenant(contract, fields, r, uploads, image))
    if extra_pages:
        agreement = pdf_fill.append(agreement, *extra_pages)

    events = await Event.filter(contract=contract).order_by("created_at")
    ok, chain = audit.verify_chain(events)
    if not ok:
        logger.error("Audit chain check FAILED for contract %s", contract.id)
    original_sha = next((e.payload.get("original_sha256") for e in events if e.type == "contract.sent"), None) \
        or sha256_hex(template_pdf)
    data = await _certificate_data(contract, recipients, uploads, events, image,
                                   original_sha, sha256_hex(agreement), chain, pdf_fill.page_count(agreement))
    certificate = cert.build_certificate(data)
    audit_log = cert.build_audit_log(data)
    signed_pdf = await seal.seal(pdf_fill.append(agreement, certificate), contract.reference or str(contract.id))

    for kind, name, blob in ((FileKind.CERTIFICATE, "certificate.pdf", certificate),
                             (FileKind.AUDIT_LOG, "audit-log.pdf", audit_log),
                             (FileKind.SIGNED_PDF, "signed.pdf", signed_pdf)):
        key = storage.new_key(f"contracts/{contract.id}/{name}")
        await storage.upload(key, blob)
        await ContractFile.create(contract=contract, kind=kind, storage_key=key, sha256=sha256_hex(blob))
    await audit.log(contract.id, "contract.archived", {"signed_sha256": sha256_hex(signed_pdf),
                    "sealed": seal.is_configured()})
    return signed_pdf


async def _build_doc(contract: Contract, recipients: list[Recipient]) -> bytes:
    """Editor template: Chromium prints the document with every answer in place (render_service)."""
    from app.services import render_service

    uploads = {str(u.id): u for u in await Upload.filter(contract=contract, replaced=False)}
    images: dict[str, bytes] = {}

    async def image(upload_id) -> bytes | None:
        u = uploads.get(str(upload_id)) if upload_id else None
        if not u or u.content_type not in ("image/png", "image/jpeg"):
            return None
        if str(u.id) not in images:
            images[str(u.id)] = await storage.download(u.storage_key)
        return images[str(u.id)]

    agreement = await render_service.render_pdf(contract)
    events = await Event.filter(contract=contract).order_by("created_at")
    ok, chain = audit.verify_chain(events)
    if not ok:
        logger.error("Audit chain check FAILED for contract %s", contract.id)
    # the last "sent" counts: "Edit & resend" sends a changed document
    original_sha = next((e.payload.get("original_sha256") for e in reversed(events) if e.type == "contract.sent"), None) or ""
    data = await _certificate_data(contract, recipients, uploads, events, image,
                                   original_sha, sha256_hex(agreement), chain, pdf_fill.page_count(agreement))
    certificate = cert.build_certificate(data)
    audit_log = cert.build_audit_log(data)
    signed_pdf = await seal.seal(pdf_fill.append(agreement, certificate), contract.reference or str(contract.id))
    for kind, name, blob in ((FileKind.CERTIFICATE, "certificate.pdf", certificate),
                             (FileKind.AUDIT_LOG, "audit-log.pdf", audit_log),
                             (FileKind.SIGNED_PDF, "signed.pdf", signed_pdf)):
        key = storage.new_key(f"contracts/{contract.id}/{name}")
        await storage.upload(key, blob)
        await ContractFile.create(contract=contract, kind=kind, storage_key=key, sha256=sha256_hex(blob))
    await audit.log(contract.id, "contract.archived", {"signed_sha256": sha256_hex(signed_pdf),
                    "sealed": seal.is_configured()})
    return signed_pdf


async def _items(contract, fields, recipients, uploads, image) -> list[tuple[dict, object]]:
    """Every positioned box with what to print in it."""
    from app.services import contract_service

    data_values = contract_service._data_values(contract)
    custom = contract.custom_values or {}
    operator = next((r for r in recipients if r.role == "operator"), None)
    tenant1 = next((r for r in recipients if r.role == "tenant" and r.slot == 1), None)
    out = []
    for f in fields:
        own = field_rules.owner(f)
        if f.get("dataKey"):
            out.append((f, data_values.get(f["dataKey"], "")))
            continue
        if f.get("staffFill"):
            if f.get("tickOnly"):
                ans = custom.get(f"group:{f.get('group')}")
                chosen = ans if isinstance(ans, list) else [ans] if ans else []
                out.append((f, f.get("optionLabel") in chosen))
            else:
                out.append((f, custom.get(f.get("linkTo") or f["id"])))
            continue
        person = operator if own == "operator" else tenant1
        if not person:
            continue
        values = person.values or {}
        if not field_rules.is_visible(f, values):
            continue
        out.append((f, await _printable(f, values.get(f["id"]), person, uploads, image)))
    return out


async def _printable(f: dict, v, person: Recipient, uploads, image):
    t = f["type"]
    if t == "DATE":
        return person.signed_at.astimezone(SYDNEY).strftime("%d/%m/%Y") if person.signed_at else None
    if t in ("SIGNATURE", "INITIALS", "PHOTO"):
        return await image(v)
    if t == "ATTACHMENT":
        ids = v if isinstance(v, list) else [v] if v else []
        names = [uploads[i].filename for i in ids if i in uploads]
        return ("Attached: " + ", ".join(names)) if names else None
    if t == "NAME" and not v:
        return person.name
    if t == "EMAIL" and not v:
        return person.email
    return v


async def _extra_tenant(contract, fields, r: Recipient, uploads, image) -> bytes:
    values = r.values or {}
    rows: list[tuple[str, object]] = []
    signature = None
    for f in field_rules.fields_for(fields, "tenant"):
        if not field_rules.is_visible(f, values) or f["type"] in ("NAME", "DATE"):
            continue
        v = values.get(f["id"])
        if f["type"] == "SIGNATURE":
            signature = signature or await image(v)
            continue
        if f["type"] == "INITIALS":
            continue
        shown = await _printable(f, v, r, uploads, image)
        if f["type"] == "CHECKBOX" and f.get("tickOnly"):
            shown = "Yes" if v is True else "No"
        elif isinstance(shown, list):
            shown = ", ".join(shown)
        rows.append((field_rules.label(f), shown))
    signed_on = r.signed_at.astimezone(SYDNEY).strftime("%d/%m/%Y") if r.signed_at else ""
    return pdf_fill.additional_tenant_page(contract.reference or "", r.slot, r.name, rows, signature, signed_on)


# ---------------- certificate + audit log ----------------
_ROLE = {"operator": "Operator", "tenant": "Tenant", "viewer": "Viewer"}


def _role_label(r: Recipient, recipients: list[Recipient]) -> str:
    if r.role_name:  # editor templates: the template's own role name
        return f"{r.role_name} · Living High" if r.role == "operator" else r.role_name
    same = [x for x in recipients if x.role == r.role]
    if r.role == "operator":
        return "Operator · Living High"
    return f"{_ROLE[r.role]} {r.slot}" if len(same) > 1 or r.role == "tenant" else _ROLE[r.role]


def _signature_id(u: Upload | None) -> str:
    if not u:
        return ""
    h = u.sha256.upper()
    return f"{h[:4]}-{h[4:8]}-{h[8:12]}"


async def _certificate_data(contract, recipients, uploads, events, image, original_sha, signed_sha, chain, pages):
    from app.services import signing_service

    first_email = {}
    last_sent = max((e.created_at for e in events if e.type == "contract.sent"), default=None)
    for e in events:
        if last_sent and e.created_at < last_sent:
            continue  # links from before "Edit & resend"
        if e.type in ("email.signing_request_sent",) and e.recipient_id and str(e.recipient_id) not in first_email:
            first_email[str(e.recipient_id)] = e.created_at
    signers = []
    for r in recipients:
        if r.role not in ("operator", "tenant") or r.status == "viewer":
            continue
        sig_id = next((v for k, v in (r.values or {}).items()
                       if uploads.get(str(v)) and uploads[str(v)].kind == "signature"), None)
        sig_upload = uploads.get(str(sig_id)) if sig_id else None
        signers.append(cert.Signer(
            name=r.name, email=r.email, role=_role_label(r, recipients),
            sent_at=first_email.get(str(r.id)), viewed_at=r.opened_at, signed_at=r.signed_at,
            ip=r.sign_ip, device=r.sign_device, signature_png=await image(sig_id) if sig_id else None,
            signature_kind=r.signature_kind or "drawn", signature_id=_signature_id(sig_upload),
            identity_check={"email_code": "Email code confirmed", "staff_login": "Living High staff login"}.get(
                r.identity_method or "", "Email code confirmed" if r.otp_verified_at else "Personal link"),
            consent_at=r.consent_at,
        ))
    people = {str(r.id): r for r in recipients}
    attachments = [
        cert.Attachment(name=u.filename, kind="Live photo" if u.kind == "photo" else "Attachment",
                        added_by=people[str(u.recipient_id)].name if str(u.recipient_id) in people else "Signer",
                        sha256=u.sha256)
        for u in uploads.values() if u.kind in ("photo", "attachment")
    ]
    sent = last_sent
    return cert.CertificateData(
        reference=contract.reference or str(contract.id)[:8],
        status="Completed",
        page_count=pages,
        created_at=contract.created_at,
        sent_at=sent,
        completed_at=contract.completed_at,
        signers=signers,
        events=[a for e in events if (a := _audit_event(e, people)) is not None],
        original_sha256=original_sha,
        signed_sha256=signed_sha,
        verify_url=f"{settings.frontend_url.rstrip('/')}/verify/{contract.reference}",
        attachments=attachments,
        chain_sha256=chain,
        generated_at=contract.completed_at,
    )


def _audit_event(e: Event, people: dict[str, Recipient]) -> cert.AuditEvent | None:
    """Our event → a line in the Audit Log (same words as the staff timeline)."""
    r = people.get(str(e.recipient_id)) if e.recipient_id else None
    who = r.name if r else "a removed recipient"
    where = [x for x in (f"IP {e.ip}" if e.ip else None, e.device) if x]
    at = e.created_at.astimezone(timezone.utc)
    p = e.payload or {}
    staff = f"{e.actor} (staff)" if e.actor else None
    m = {
        "contract.created": ("Contract created", "created", staff, []),
        "contract.sent": ("Contract sent", "sent", staff,
                          [f"Original document SHA-256 {str(p.get('original_sha256', ''))[:12]}…"] if p.get("original_sha256") else []),
        "email.signing_request_sent": (f"Signing link emailed – {who}", "email", "Living High", [f"To {r.email}"] if r else []),
        "email.signing_request_resent": (f"Signing link emailed again – {who}", "email", staff or "Living High", [f"To {r.email}"] if r else []),
        "link.copied": (f"Signing link copied – {who}", "info", staff, []),
        "recipient.code_turned_off": (f"Email code turned off – {who}", "info", staff, []),
        "recipient.code_sent": (f"Email code sent – {who}", "email", "Living High", [f"To {r.email}"] if r else []),
        "recipient.opened": (f"Opened by {who}", "opened", who, [" · ".join(where)] if where else []),
        "recipient.code_verified": (f"Email code confirmed – {who}", "consent", who, [" · ".join(where)] if where else []),
        "recipient.staff_login": (f"Opened from the staff app – {who}", "consent", staff, [" · ".join(where)] if where else []),
        "recipient.consented": (f"Agreed to sign electronically – {who}", "consent", who, [f"“{_consent_text()}”"]),
        "recipient.attachment_added": (f"Attachment added – {who}", "upload", who, [f"SHA-256 {str(p.get('sha256', ''))[:12]}…"]),
        "recipient.photo_added": (f"Live photo added – {who}", "upload", who,
                                  [f"SHA-256 {str(p.get('sha256', ''))[:12]}…",
                                   "Taken with the camera" if p.get("capture") == "camera" else "Uploaded from the device"]),
        "recipient.signed": (f"Signed by {who}", "signed", who,
                             [" · ".join(where)] + [f"{str(p.get('signature', 'drawn')).title()} signature · {p.get('fields', 0)} fields completed"]),
        "recipient.declined": (f"Declined by {who}", "cancelled", who, [" · ".join(where)] if where else []),
        "recipient.email_changed": (f"Email address changed – {who}", "info", staff, []),
        "recipient.added": (f"Recipient added – {who}", "info", staff, []),
        "recipient.removed": ("Recipient removed", "info", staff, []),
        "contract.completed": ("Contract completed", "completed", "Living High", ["All signers have signed"]),
        "contract.cancelled": ("Contract cancelled", "cancelled", staff, []),
        "recipient.forwarded": (f"Copy forwarded to {who}", "email", "Recipient", []),
        "recipient.reassigned": (f"Signing passed on to {who}", "info", "Previous signer", [" · ".join(where)] if where else []),
        "recipient.suggested_edit": (f"Edit suggested by {who}", "info", who, []),
        "contract.suggestion_resolved": ("Suggested edit resolved", "info", staff or who, []),
        "contract.approval_requested": ("Approval requested", "info", staff, []),
        "contract.approved": ("Approved for sending", "completed", staff, []),
        "contract.approval_rejected": ("Not approved", "cancelled", staff, []),
        "contract.approval_reset": ("Document changed, approval needed again", "info", staff, []),
        "contract.from_form": (f"Form opened by {who}", "created", who, [" · ".join(where)] if where else []),
        "contract.reopened": ("Taken back for changes – earlier links stopped working", "info", staff, []),
    }.get(e.type)
    if not m:
        return None
    title, kind, actor, details = m
    return cert.AuditEvent(at=at, title=title, kind=kind, actor=actor, details=[d for d in details if d])


def _consent_text() -> str:
    from app.services.signing_service import CONSENT_TEXT
    return CONSENT_TEXT
