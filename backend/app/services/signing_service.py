"""Our own signing engine (replaces Documenso — ROADMAP Phase 13).

Flow: staff create a contract with recipients → Send → the Operator (Living High manager) gets a link,
fills in the agreement details and signs → then every Tenant gets a link and fills their own boxes
(questions, ID upload, signature) → when all have signed, finalise_service seals the PDF, makes the
certificate + audit log, stores everything and emails the signed copy. Viewers (CC) can only look.

Links: /sign/<token>. We store SHA-256(token) for lookup and an encrypted copy so staff can "Copy link".
Email code: 6 digits, 10 minutes, 5 tries; passing it gives that browser a 12-hour signing session.
"""
import asyncio
import logging
import secrets
from datetime import datetime, timedelta, timezone

from app.config import settings
from app.models.contract import Contract, ContractStatus
from app.models.recipient import Recipient, Upload
from app.models.template import Template
from app.models.user import User
from app.services import audit, doc_contract_service as doc, email_service, field_rules, notify_service, storage, template_service
from app.utils import link_crypto
from app.utils.hashing import sha256_hex
from app.utils.security import new_token, token_hash

logger = logging.getLogger(__name__)

SIGNER_ROLES = ("operator", "tenant")
ROLE_LABEL = {"operator": "Operator", "tenant": "Tenant", "viewer": "Viewer"}
CODE_MINUTES, CODE_TRIES, CODE_RESEND_SECONDS = 10, 5, 60
SESSION_HOURS = 12
MAX_UPLOADS_PER_PERSON = 30
CONSENT_TEXT = (
    "I agree to sign this document electronically and to receive documents electronically. "
    "My electronic signature has the same effect as signing on paper."
)
_ALLOWED = {
    "signature": {"image/png"},
    "initials": {"image/png"},
    "photo": {"image/jpeg", "image/png"},
    "attachment": {"application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"},
}
_EXT = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
        "image/heic": ".heic", "image/heif": ".heif"}
_KIND_FOR_TYPE = {"ATTACHMENT": "attachment", "PHOTO": "photo", "SIGNATURE": "signature", "INITIALS": "initials"}


_contract_locks: dict[str, asyncio.Lock] = {}


def _contract_lock(contract_id) -> asyncio.Lock:
    """Signing, sending and "Edit & resend" never run at the same time for one contract (the API is one process)."""
    return _contract_locks.setdefault(str(contract_id), asyncio.Lock())


class SigningError(ValueError):
    """Message is safe to show the signer. `code` lets the API pick an HTTP status."""

    def __init__(self, message: str, code: int = 400):
        super().__init__(message)
        self.code = code


def _now() -> datetime:
    return datetime.now(timezone.utc)


def link_for(token: str) -> str:
    return f"{settings.frontend_url.rstrip('/')}/sign/{token}"


def mask_email(email: str) -> str:
    user, _, domain = email.partition("@")
    return f"{user[:1]}{'•' * max(2, len(user) - 1)}@{domain}" if domain else "your email"


# ---------------- creating recipients ----------------
async def setup_recipients(contract: Contract, owner: User, people: list[dict]) -> None:
    """people: [{role, name, email}]. Defaults: the creating staff member is the Operator, the contract's
    tenant is Tenant 1. Viewers (CC) are optional."""
    operators = [p for p in people if p["role"] == "operator"]
    tenants = [p for p in people if p["role"] == "tenant"]
    viewers = [p for p in people if p["role"] == "viewer"]
    if not operators:
        operators = [{"role": "operator", "name": owner.name, "email": owner.email}]
    if not tenants:
        tenants = [{"role": "tenant", "name": contract.tenant_name, "email": contract.tenant_email}]
    seen: set[tuple[str, str]] = set()
    for role, group in (("operator", operators), ("tenant", tenants), ("viewer", viewers)):
        for slot, p in enumerate(group, start=1):
            email = p["email"].strip().lower()
            if (role, email) in seen:
                raise SigningError(f"{email} is listed twice as {ROLE_LABEL[role]}.")
            seen.add((role, email))
            await Recipient.create(
                contract=contract, role=role, slot=slot, name=p["name"].strip(), email=email,
                status="viewer" if role == "viewer" else "waiting",
            )
    first = tenants[0]
    contract.tenant_name, contract.tenant_email = first["name"].strip(), first["email"].strip().lower()
    await contract.save(update_fields=["tenant_name", "tenant_email", "updated_at"])


async def _issue_token(r: Recipient) -> str:
    token = new_token()
    r.token_hash = token_hash(token)
    r.token_enc = link_crypto.encrypt(token)
    days = settings.signing_link_days
    contract = await Contract.get_or_none(id=r.contract_id)
    if contract and contract.doc:
        days = int(doc.workflow(contract).get("expiryDays") or days)  # Workflow → "Signing link expires after"
    r.link_expires_at = _now() + timedelta(days=days)
    r.otp_hash = r.session_hash = None
    r.otp_attempts = 0
    await r.save(update_fields=["token_hash", "token_enc", "link_expires_at", "otp_hash", "session_hash", "otp_attempts"])
    return token


def current_token(r: Recipient) -> str | None:
    return link_crypto.decrypt(r.token_enc) if r.token_enc else None


# ---------------- sending + turns ----------------
async def send(contract: Contract, actor: User, subject: str | None = None, message: str | None = None) -> Contract:
    from app.services import contract_service

    if contract.doc:
        async with _contract_lock(contract.id):
            await contract.refresh_from_db()
            if contract.status != ContractStatus.DRAFT:  # e.g. approved and sent by someone else a moment ago
                raise SigningError("This contract has already been sent.")
            return await _send_doc(contract, actor, subject, message)

    tmpl = await Template.get_or_none(template_key=contract.template_key, is_active=True)
    if not tmpl or tmpl.engine != "own" or not tmpl.pdf_storage_key:
        raise SigningError("This template isn't set up for our own signing yet.")
    problem = template_service.signature_problem(tmpl.fields_json or [])
    if problem:
        raise SigningError(problem.replace("before saving", "to the template before sending"))
    email_service.ensure_configured()
    recipients = await Recipient.filter(contract=contract).order_by("role", "slot")
    if not any(r.role == "tenant" for r in recipients) or not any(r.role == "operator" for r in recipients):
        raise SigningError("A contract needs at least one Operator and one Tenant.")

    # No Operator boxes on this template → the Operator has nothing to fill or sign: they follow along
    # like a viewer (and get the signed copy); the tenants get their links straight away.
    if not field_rules.fields_for(tmpl.fields_json or [], "operator"):
        for r in recipients:
            if r.role == "operator":
                r.status = "viewer"
                await r.save(update_fields=["status"])
    original = await storage.download(tmpl.pdf_storage_key)
    contract.status = ContractStatus.SENT
    contract.send_subject = (subject or "").strip() or None
    contract.send_message = (message or "").strip() or None
    await contract.save(update_fields=["status", "send_subject", "send_message", "updated_at"])
    await audit.log(contract.id, "contract.sent", {"original_sha256": sha256_hex(original),
                    "signers": sum(r.role in SIGNER_ROLES for r in recipients)}, actor=actor.name)
    for r in recipients:
        await _issue_token(r)
        if r.status == "viewer":
            await _email_quietly(contract, r)
    await advance(contract)
    contract_service._notify(contract)
    return contract


async def _send_doc(contract: Contract, actor: User, subject: str | None, message: str | None) -> Contract:
    """Editor template: approval (if required) → tokens → whoever's turn it is gets their email."""
    import json

    from app.services import contract_service

    if doc.needs_approval(contract):
        raise SigningError("This template needs approval before sending — request approval first.")
    email_service.ensure_configured()
    recipients = await Recipient.filter(contract=contract).order_by("sign_order", "role", "slot")
    signers = [r for r in recipients if r.role != "viewer"]
    if not signers:
        raise SigningError("Add at least one person who signs.")
    # A Living High staff role with nothing to fill or sign just follows along (gets the signed copy).
    for r in signers:
        # "Edit & resend": everyone starts again on the new version; answers to boxes that still exist are kept.
        r.status = "waiting"
        r.consent_at = r.opened_at = None
        await _keep_valid_answers(contract, r)
        if r.role == "operator" and not doc.fields_for_recipient(contract, r):
            r.status = "viewer"
        await r.save(update_fields=["status", "consent_at", "opened_at", "values"])
    wf = doc.workflow(contract)
    contract.status = ContractStatus.SENT
    contract.sent_at = _now()
    contract.send_subject = (subject or "").strip() or wf.get("emailSubject") or None
    contract.send_message = (message or "").strip() or wf.get("emailMessage") or None
    await contract.save(update_fields=["status", "sent_at", "send_subject", "send_message", "updated_at"])
    original = json.dumps(contract.doc, sort_keys=True, ensure_ascii=False).encode()
    await audit.log(contract.id, "contract.sent", {"original_sha256": sha256_hex(original),
                    "signers": sum(r.role != "viewer" and r.status != "viewer" for r in recipients)}, actor=actor.name)
    for r in recipients:
        await _issue_token(r)
        if r.status == "viewer":
            await _email_quietly(contract, r)
    await advance(contract)
    contract_service._notify(contract)
    notify_service.automations(contract, "sent")
    return contract


async def _keep_valid_answers(contract: Contract, r: Recipient) -> None:
    if not r.values:
        return
    fields = {f["id"]: f for f in doc.fields_for_recipient(contract, r)}
    kept = {}
    for key, v in r.values.items():
        try:
            if key in fields and (cleaned := field_rules.clean_value(fields[key], v)) is not None:
                kept[key] = cleaned
        except ValueError:
            pass
    used = {x for v in kept.values() for x in (v if isinstance(v, list) else [v]) if isinstance(x, str)}
    for u in await Upload.filter(recipient=r, replaced=False):
        if str(u.id) not in used:
            u.replaced = True
            await u.save(update_fields=["replaced"])
    r.values = kept


async def reopen(contract: Contract, actor: User) -> Contract:
    """"Edit & resend": take a sent document back to a draft, as long as nobody has signed. Old links only say that
    the document is being updated; sending again gives everyone a new link."""
    from app.services import contract_service

    async with _contract_lock(contract.id):
        await contract.refresh_from_db()
        if not contract.doc:
            raise SigningError("Only documents made in the editor can be changed after sending.")
        if contract.status not in (ContractStatus.SENT, ContractStatus.VIEWED):
            raise SigningError("Only a contract that is out for signing can be taken back.")
        people = await Recipient.filter(contract=contract)
        if any(r.status == "signed" for r in people):
            raise SigningError("Someone has already signed, so this document can't change. Cancel it and make a new one.")
        contract.status = ContractStatus.DRAFT
        contract.sent_at = None
        contract.approval_status = contract.approval_by = contract.approval_at = contract.approval_note = None
        contract.send_on_approval = False
        await contract.save(update_fields=["status", "sent_at", "approval_status", "approval_by", "approval_at",
                                           "approval_note", "send_on_approval", "updated_at"])
        for r in people:
            r.session_hash = r.otp_hash = r.consent_at = None
            if r.role != "viewer":
                r.status = "waiting"
            await r.save(update_fields=["session_hash", "otp_hash", "consent_at", "status"])
        await audit.log(contract.id, "contract.reopened", {}, actor=actor.name)
    contract_service._notify(contract)
    return contract


async def advance(contract: Contract) -> bool:
    """Open the next turn: Operator(s) first, then all Tenants together. Returns True when everyone signed."""
    if contract.doc:
        for r in await doc.advance(contract):
            await _email_quietly(contract, r)
        signers = [r for r in await Recipient.filter(contract=contract) if r.role != "viewer" and r.status != "viewer"]
        if signers and all(r.status == "signed" for r in signers):
            await _complete(contract)
            return True
        return False
    recipients = await Recipient.filter(contract=contract)
    signers = [r for r in recipients if r.role in SIGNER_ROLES and r.status != "viewer"]
    if any(r.status == "declined" for r in signers):
        return False
    operators = [r for r in signers if r.role == "operator"]
    turn = [r for r in operators if r.status == "waiting"]
    if all(r.status == "signed" for r in operators):
        turn = [r for r in signers if r.role == "tenant" and r.status == "waiting"]
    for r in turn:
        r.status = "sent"
        await r.save(update_fields=["status"])
        await _email_quietly(contract, r)
    if signers and all(r.status == "signed" for r in signers):
        await _complete(contract)
        return True
    return False


async def _email(contract: Contract, r: Recipient, *, resent: bool = False, by: str | None = None) -> None:
    from app.services import contract_service

    token = current_token(r) or await _issue_token(r)
    title = contract_service.document_title(contract)
    first = r.name.split()[0] if r.name.strip() else "there"
    custom = contract.send_message if r.role == "tenant" else None
    if contract.doc and r.role != "viewer" and r.status != "viewer":
        # Editor template: Workflow's default email (or what staff typed when sending), for every signer.
        subject = contract.send_subject or f"Please sign: {title}"
        intro = contract.send_message or (f"Hi {first},\n\n" + (
            "Please complete and sign this Living High document." if r.role == "operator" else
            "Your Living High document is ready. Please review, fill in your details and sign using the button below."))
        if contract.send_message and not contract.send_message.lower().startswith(("hi", "hello", "dear")):
            intro = f"Hi {first},\n\n{contract.send_message}"
        button, heading = "Review and sign", "Your document is ready to sign"
    elif r.role == "operator":
        subject = f"Please complete and sign: {title}"
        intro = (f"Hi {first},\n\nPlease fill in the agreement details for {contract.tenant_name} and sign "
                 "in the Living High section. The tenant gets their link as soon as you've signed.")
        button, heading = "Complete and sign", "Agreement ready for you"
    elif r.role == "viewer" or r.status == "viewer":
        subject = f"For your information: {title}"
        intro = (f"Hi {first},\n\nYou've been added as a viewer on this Living High agreement. "
                 "You can follow it but you don't need to fill in or sign anything.")
        button, heading = "View agreement", "You've been added as a viewer"
    else:
        subject = contract.send_subject or f"Please sign: {title}"
        intro = custom or (f"Hi {first},\n\nYour Living High agreement is ready. Please fill in your details, "
                           "upload your ID and sign using the button below.")
        button, heading = "Review and sign", "Your agreement is ready to sign"
    event = "email.signing_request_resent" if resent else "email.signing_request_sent"
    try:
        await email_service.send_signing_request(
            to_email=r.email, to_name=r.name, signing_url=link_for(token), document_title=title,
            subject=subject, message=intro, button_text=button, heading=heading,
        )
    except email_service.EmailError as exc:
        await audit.log(contract.id, "email.signing_request_failed", {"reason": str(exc)[:200]}, recipient_id=r.id, actor=by)
        raise SigningError(f"The email to {r.email} could not be sent: {exc} Use “Copy link” to send it another way.")
    await audit.log(contract.id, event, {"role": r.role}, recipient_id=r.id, actor=by)
    r.last_emailed_at = _now()
    await r.save(update_fields=["last_emailed_at"])


async def _email_quietly(contract: Contract, r: Recipient) -> None:
    """A failed email must not stop the signing flow: it's in the audit log and staff can "Copy link"."""
    try:
        await _email(contract, r)
    except SigningError:
        logger.warning("Signing email failed for a recipient on contract %s", contract.id)


async def _complete(contract: Contract) -> None:
    from app.services import contract_service, finalise_service

    if contract.status in (ContractStatus.COMPLETED, ContractStatus.ARCHIVED):
        return
    contract.status = ContractStatus.COMPLETED
    contract.completed_at = _now()
    await contract.save(update_fields=["status", "completed_at", "updated_at"])
    await audit.log(contract.id, "contract.completed", {})
    contract_service._notify(contract)
    asyncio.create_task(finalise_service.finalise_safely(str(contract.id)))


# ---------------- signer access ----------------
async def by_token(token: str) -> tuple[Recipient, Contract]:
    r = await Recipient.get_or_none(token_hash=token_hash(token or "")).prefetch_related("contract")
    if not r:
        raise SigningError("This link isn't valid. Ask Living High to send you a new one.", 404)
    if r.link_expires_at and r.link_expires_at < _now():
        raise SigningError("This link has expired. Ask Living High to send you a new one.", 410)
    contract: Contract = r.contract
    if contract.engine != "own":
        raise SigningError("This link isn't valid.", 404)
    return r, contract


def needs_session(r: Recipient) -> bool:
    return r.require_code and r.role in SIGNER_ROLES and r.status != "viewer"


def session_ok(r: Recipient, cookie: str | None) -> bool:
    if not needs_session(r):
        return True
    return bool(cookie and r.session_hash and r.session_expires_at and r.session_expires_at > _now()
                and secrets.compare_digest(r.session_hash, token_hash(cookie)))


def stage(r: Recipient, contract: Contract) -> str:
    """What the signing page should show."""
    if contract.status in (ContractStatus.CANCELLED, ContractStatus.REJECTED):
        return "closed"
    if contract.status == ContractStatus.DRAFT:
        return "closed"
    if r.role == "viewer" or r.status == "viewer":
        return "view"
    if r.status == "declined":
        return "closed"
    if r.status == "signed":
        return "signed"
    if r.status == "waiting":
        return "waiting"
    return "sign"


def _check_can_act(r: Recipient, contract: Contract, cookie: str | None) -> None:
    st = stage(r, contract)
    if st != "sign":
        msgs = {"closed": "This agreement is no longer open for signing.", "signed": "You've already signed.",
                "waiting": "It's not your turn yet — you'll get an email when the agreement is ready for you.",
                "view": "You can view this agreement but not change it."}
        raise SigningError(msgs[st], 409)
    if not session_ok(r, cookie):
        raise SigningError("Please confirm the code we emailed you first.", 401)


async def mark_opened(r: Recipient, contract: Contract, ip: str, device: str) -> None:
    from app.services import contract_service

    if r.opened_at:
        return
    r.opened_at = _now()
    if r.status == "sent":
        r.status = "opened"
    await r.save(update_fields=["opened_at", "status"])
    await audit.log(contract.id, "recipient.opened", {"role": r.role}, recipient_id=r.id, ip=ip, device=device)
    if r.role == "tenant" and contract.status == ContractStatus.SENT:
        contract.status = ContractStatus.VIEWED
        await contract.save(update_fields=["status", "updated_at"])
        notify_service.automations(contract, "viewed")
    contract_service._notify(contract)


async def send_code(r: Recipient, contract: Contract, ip: str, device: str) -> None:
    if not needs_session(r):
        return
    if stage(r, contract) not in ("sign", "signed"):
        raise SigningError("This agreement isn't open for you right now.", 409)
    if r.otp_sent_at and (_now() - r.otp_sent_at).total_seconds() < CODE_RESEND_SECONDS:
        raise SigningError("We just sent a code. Please wait a minute before asking for another.", 429)
    code = f"{secrets.randbelow(1_000_000):06d}"
    r.otp_hash = sha256_hex(f"{r.id}:{code}".encode())
    r.otp_expires_at = _now() + timedelta(minutes=CODE_MINUTES)
    r.otp_attempts = 0
    r.otp_sent_at = _now()
    await r.save(update_fields=["otp_hash", "otp_expires_at", "otp_attempts", "otp_sent_at"])
    try:
        await email_service.send_signing_code(to_email=r.email, to_name=r.name, code=code, minutes=CODE_MINUTES)
    except email_service.EmailError as exc:
        raise SigningError(f"We couldn't email your code: {exc}") from exc
    await audit.log(contract.id, "recipient.code_sent", {}, recipient_id=r.id, ip=ip, device=device)


async def verify_code(r: Recipient, contract: Contract, code: str, ip: str, device: str) -> str:
    """Returns the browser session token (set as a cookie by the API)."""
    if not r.otp_hash or not r.otp_expires_at or r.otp_expires_at < _now():
        raise SigningError("That code has expired. Ask for a new one.", 400)
    if r.otp_attempts >= CODE_TRIES:
        raise SigningError("Too many tries. Ask for a new code.", 429)
    r.otp_attempts += 1
    ok = secrets.compare_digest(r.otp_hash, sha256_hex(f"{r.id}:{(code or '').strip()}".encode()))
    if not ok:
        await r.save(update_fields=["otp_attempts"])
        left = CODE_TRIES - r.otp_attempts
        raise SigningError(f"That code isn't right. {left} {'try' if left == 1 else 'tries'} left." if left else
                           "Too many tries. Ask for a new code.", 400)
    r.otp_hash = None
    await r.save(update_fields=["otp_attempts", "otp_hash"])
    session = await _start_session(r, "email_code")
    await audit.log(contract.id, "recipient.code_verified", {}, recipient_id=r.id, ip=ip, device=device)
    return session


async def _start_session(r: Recipient, method: str) -> str:
    session = new_token()
    r.otp_verified_at = _now()
    r.identity_method = method
    r.session_hash = token_hash(session)
    r.session_expires_at = _now() + timedelta(hours=SESSION_HOURS)
    await r.save(update_fields=["otp_verified_at", "identity_method", "session_hash", "session_expires_at"])
    return session


async def sign_now(contract: Contract, user: User, ip: str, device: str) -> tuple[Recipient, str, str]:
    """"Fill in & sign now": the signed-in staff member IS the Operator, so their staff login proves
    who they are (no email code). Returns (recipient, link, browser session)."""
    r = await Recipient.get_or_none(contract=contract, role="operator", email=user.email.lower())
    if not r:
        raise SigningError("You're not the Operator on this contract — use “Copy link” to send it to them.", 403)
    if stage(r, contract) != "sign":
        raise SigningError("There's nothing for you to sign on this contract right now.", 409)
    token = current_token(r) or await _issue_token(r)
    session = await _start_session(r, "staff_login")
    await audit.log(contract.id, "recipient.staff_login", {}, recipient_id=r.id, actor=user.name, ip=ip, device=device)
    return r, link_for(token), session


async def consent(r: Recipient, contract: Contract, cookie: str | None, ip: str, device: str) -> None:
    _check_can_act(r, contract, cookie)
    if r.consent_at:
        return
    r.consent_at = _now()
    await r.save(update_fields=["consent_at"])
    await audit.log(contract.id, "recipient.consented", {"text_sha256": sha256_hex(CONSENT_TEXT.encode())},
                    recipient_id=r.id, ip=ip, device=device)


# ---------------- answers + uploads ----------------
def _own_fields(tmpl: Template, r: Recipient, contract: Contract | None = None) -> list[dict]:
    if contract is not None and contract.doc:
        return doc.fields_for_recipient(contract, r)
    return field_rules.fields_for(tmpl.fields_json or [], r.role)


async def save_values(r: Recipient, contract: Contract, tmpl: Template, values: dict, cookie: str | None) -> dict:
    """Autosave. Only this person's own boxes can change; anything else is refused."""
    from app.services import contract_service

    _check_can_act(r, contract, cookie)
    if not r.consent_at:
        raise SigningError("Please agree to sign electronically first.", 409)
    fields = {f["id"]: f for f in _own_fields(tmpl, r, contract)}
    staff_keys = set() if contract.doc else {f"group:{q}" for q in contract_service.tick_groups(tmpl.fields_json or [])}
    mine = dict(r.values or {})
    staff_changes: dict = {}
    for key, value in values.items():
        if not contract.doc and r.role == "operator" and (key in staff_keys or (key in fields and fields[key].get("staffFill"))):
            staff_changes[key] = value
            continue
        f = fields.get(key)
        if not f:
            raise SigningError("You can only fill in your own boxes.", 403)
        if f["type"] in field_rules.UPLOAD_TYPES:
            raise SigningError(f"“{field_rules.label(f)}”: use the upload button.")
        cleaned = field_rules.clean_value(f, value)
        if cleaned is None:
            mine.pop(key, None)
        else:
            mine[key] = cleaned
    if staff_changes:
        merged = {**(contract.custom_values or {}), **staff_changes}
        contract.custom_values = contract_service.clean_custom_values(tmpl.fields_json or [], merged, partial=True)
        await contract.save(update_fields=["custom_values", "updated_at"])
    r.values = mine
    await r.save(update_fields=["values"])
    return r.values


def _sniff(data: bytes) -> str | None:
    if data.startswith(b"%PDF"):
        return "application/pdf"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"hevc", b"heim", b"heis"):
        return "image/heic"
    if data[4:8] == b"ftyp" and data[8:12] in (b"mif1", b"msf1"):
        return "image/heif"
    return None


async def add_upload(
    r: Recipient, contract: Contract, tmpl: Template, field_id: str, data: bytes, filename: str,
    cookie: str | None, ip: str, device: str, *, capture: str | None = None, signature_kind: str | None = None,
) -> Upload:
    _check_can_act(r, contract, cookie)
    if not r.consent_at:
        raise SigningError("Please agree to sign electronically first.", 409)
    f = next((x for x in _own_fields(tmpl, r, contract) if x["id"] == field_id), None)
    if not f or f["type"] not in _KIND_FOR_TYPE:
        raise SigningError("You can only upload to your own upload boxes.", 403)
    kind = _KIND_FOR_TYPE[f["type"]]
    limit = 2 if kind in ("signature", "initials") else settings.max_upload_mb
    if len(data) > limit * 1024 * 1024:
        raise SigningError(f"That file is too big (max {limit} MB).", 413)
    if not data:
        raise SigningError("That file is empty.")
    ctype = _sniff(data)
    if ctype not in _ALLOWED[kind]:
        allowed = {"attachment": "a PDF or a photo (JPG, PNG, HEIC)", "photo": "a JPG or PNG photo"}.get(kind, "a PNG image")
        raise SigningError(f"Please upload {allowed}.", 415)
    if await Upload.filter(recipient=r).count() >= MAX_UPLOADS_PER_PERSON:
        raise SigningError("Too many uploads. Please contact Living High.", 429)

    up = Upload(contract=contract, recipient=r, field_id=field_id, kind=kind, filename=(filename or kind)[:200],
                content_type=ctype, size=len(data), sha256=sha256_hex(data),
                capture=capture if kind == "photo" and capture in ("camera", "file") else None, storage_key="")
    up.storage_key = storage.new_key(f"contracts/{contract.id}/uploads/{up.id}{_EXT[ctype]}")
    await storage.upload(up.storage_key, data, content_type=ctype)
    await up.save()

    values = dict(r.values or {})
    if kind == "attachment":
        ids = [x for x in values.get(field_id, []) if isinstance(x, str)]
        if len(ids) >= (f.get("maxFiles") or 1):
            old = ids.pop(0)  # full: the newest replaces the oldest
            await Upload.filter(id=old).update(replaced=True)
        values[field_id] = [*ids, str(up.id)]
    else:
        if values.get(field_id):
            await Upload.filter(id=values[field_id]).update(replaced=True)
        values[field_id] = str(up.id)
    r.values = values
    update = ["values"]
    if kind == "signature" and signature_kind in ("drawn", "typed"):
        r.signature_kind = signature_kind
        update.append("signature_kind")
    await r.save(update_fields=update)
    if kind in ("attachment", "photo"):
        event = "recipient.photo_added" if kind == "photo" else "recipient.attachment_added"
        await audit.log(contract.id, event, {"field_id": field_id, "sha256": up.sha256, "capture": up.capture,
                        "upload_id": str(up.id)}, recipient_id=r.id, ip=ip, device=device)
    return up


async def remove_upload(r: Recipient, contract: Contract, upload_id: str, cookie: str | None) -> dict:
    _check_can_act(r, contract, cookie)
    values = dict(r.values or {})
    for key, v in list(values.items()):
        if v == upload_id:
            values.pop(key)
        elif isinstance(v, list) and upload_id in v:
            values[key] = [x for x in v if x != upload_id]
    await Upload.filter(id=upload_id, recipient=r).update(replaced=True)
    r.values = values
    await r.save(update_fields=["values"])
    return values


async def finish(r: Recipient, contract: Contract, tmpl: Template, cookie: str | None, ip: str, device: str) -> bool:
    """Sign. Checks every required, visible box. Returns True if this completed the contract."""
    async with _contract_lock(contract.id):
        # Read again inside the lock: staff may have taken the document back while the person was pressing Finish.
        await contract.refresh_from_db()
        await r.refresh_from_db()
        done = await _finish(r, contract, tmpl, cookie, ip, device)
    notify_service.signed(contract, r, completed=done)
    return done


async def _finish(r: Recipient, contract: Contract, tmpl: Template, cookie: str | None, ip: str, device: str) -> bool:
    from app.services import contract_service

    _check_can_act(r, contract, cookie)
    if not r.consent_at:
        raise SigningError("Please agree to sign electronically first.", 409)
    fields = _own_fields(tmpl, r, contract)
    if r.role == "operator" and not contract.doc:
        try:  # all staff details must be complete before the operator signs
            contract.custom_values = contract_service.clean_custom_values(tmpl.fields_json or [], contract.custom_values or {})
        except ValueError as exc:
            raise SigningError(str(exc)) from None
        await contract.save(update_fields=["custom_values", "updated_at"])
    values = field_rules.drop_hidden(fields, with_defaults(fields, r.values or {}) if contract.doc else dict(r.values or {}))
    gaps = field_rules.missing(fields, values)
    if gaps:
        raise SigningError("Please complete: " + ", ".join(gaps[:6]) + ("…" if len(gaps) > 6 else ""))
    name_field = next((f for f in fields if f["type"] == "NAME" and values.get(f["id"])), None)
    if name_field:
        r.name = str(values[name_field["id"]])[:255]  # tenants may correct how their name is written
    r.values = values
    r.status = "signed"
    r.signed_at = _now()
    r.sign_ip, r.sign_device = ip, device
    await r.save(update_fields=["values", "status", "signed_at", "sign_ip", "sign_device", "name"])
    await audit.log(contract.id, "recipient.signed", {"role": r.role, "signature": r.signature_kind or "drawn",
                    "fields": sum(1 for f in fields if field_rules.has_value(f, values.get(f["id"])))},
                    recipient_id=r.id, ip=ip, device=device)
    if r.role == "tenant" and r.slot == 1 and name_field:
        contract.tenant_name = r.name
        await contract.save(update_fields=["tenant_name", "updated_at"])
    contract_service._notify(contract)
    return await advance(contract)


async def decline(r: Recipient, contract: Contract, reason: str, cookie: str | None, ip: str, device: str) -> None:
    from app.services import contract_service

    _check_can_act(r, contract, cookie)
    r.status = "declined"
    r.declined_at = _now()
    r.decline_reason = (reason or "").strip()[:1000] or None
    await r.save(update_fields=["status", "declined_at", "decline_reason"])
    await audit.log(contract.id, "recipient.declined", {"role": r.role, "has_reason": bool(r.decline_reason)},
                    recipient_id=r.id, ip=ip, device=device)
    contract.status = ContractStatus.REJECTED
    await contract.save(update_fields=["status", "updated_at"])
    contract_service._notify(contract)
    notify_service.declined(contract, r)


# ---------------- what the signing page sees ----------------
async def page_data(r: Recipient, contract: Contract, tmpl: Template, cookie: str | None) -> dict:
    from app.services import contract_service

    st = stage(r, contract)
    base = {
        "stage": st, "role": r.role, "slot": r.slot, "title": contract_service.document_title(contract),
        "reference": contract.reference, "name": r.name, "email_hint": mask_email(r.email),
        "needs_code": needs_session(r) and st in ("sign", "signed") and not session_ok(r, cookie),
        "consent_text": CONSENT_TEXT, "consented": bool(r.consent_at),
        "updating": contract.status == ContractStatus.DRAFT,  # taken back with "Edit & resend"
    }
    if base["needs_code"] or st == "closed":
        return base
    if contract.doc:
        return await _doc_page_data(r, contract, base, st)
    recipients = await Recipient.filter(contract=contract).order_by("role", "slot")
    tenant1 = next((x for x in recipients if x.role == "tenant" and x.slot == 1), None)
    data_values = contract_service._data_values(contract)
    custom = contract.custom_values or {}
    my_uploads = {str(u.id): u for u in await Upload.filter(recipient=r, replaced=False)}
    is_extra_tenant = r.role == "tenant" and r.slot > 1
    out_fields = []
    for f in tmpl.fields_json or []:
        own = field_rules.owner(f)
        mine = own == r.role and st == "sign"
        if f.get("dataKey"):
            value = data_values.get(f["dataKey"], "")
            mine = False
        elif f.get("staffFill"):
            value = custom.get(f"group:{f.get('group')}") if f.get("tickOnly") else custom.get(f.get("linkTo") or f["id"])
            if f.get("tickOnly"):
                chosen = value if isinstance(value, list) else [value] if value else []
                value = f.get("optionLabel") in chosen
        elif own == r.role and (own == "operator" or r.slot == 1 or is_extra_tenant):
            value = (r.values or {}).get(f["id"])
        elif own == "operator":
            op = next((x for x in recipients if x.role == "operator"), None)
            value = _public_value(f, (op.values or {}) if op else {})
        else:
            value = _public_value(f, (tenant1.values or {}) if tenant1 else {})
        item = {k: f.get(k) for k in ("id", "type", "page", "positionX", "positionY", "width", "height", "label",
                                      "placeholder", "required", "options", "defaultOption", "direction", "fontSize",
                                      "textAlign", "characterLimit", "tickOnly", "showText", "optionLabel", "group",
                                      "groupMode", "dateInput", "maxFiles", "showIf", "staffFill", "linkTo",
                                      "whiteout")}
        item.update(owner=own, editable=bool(mine), value=value)
        if mine and f["type"] in field_rules.UPLOAD_TYPES and value:
            ids = value if isinstance(value, list) else [value]
            item["files"] = [{"id": i, "filename": my_uploads[i].filename, "content_type": my_uploads[i].content_type,
                              "url": await storage.signed_url(my_uploads[i].storage_key, expires_in=600)}
                             for i in ids if i in my_uploads]
        out_fields.append(item)
    base.update(
        fields=out_fields,
        extra_tenant=is_extra_tenant,  # Tenant 2+: their boxes are a form (the agreement prints them on an extra page)
        people=[{"role": x.role, "slot": x.slot, "name": x.name, "status": x.status,
                 "signed_at": x.signed_at} for x in recipients],
    )
    return base


def _public_value(f: dict, values: dict):
    """Someone else's answer as others may see it: text yes; their uploads/signature only as 'done'."""
    v = values.get(f["id"])
    if f["type"] in field_rules.UPLOAD_TYPES:
        return bool(v)
    if f.get("masked") and v not in (None, ""):
        return doc.MASK
    return v


# ---------------- staff actions ----------------
async def copy_link(contract: Contract, r: Recipient, actor: User, skip_code: bool = False) -> str:
    if contract.status in (ContractStatus.DRAFT, ContractStatus.CANCELLED, ContractStatus.REJECTED):
        raise SigningError("Send the contract first." if contract.status == ContractStatus.DRAFT else
                           "This contract is closed.")
    token = current_token(r) or await _issue_token(r)
    if skip_code and r.require_code:
        r.require_code = False
        await r.save(update_fields=["require_code"])
        await audit.log(contract.id, "recipient.code_turned_off", {}, recipient_id=r.id, actor=actor.name)
    await audit.log(contract.id, "link.copied", {"role": r.role}, recipient_id=r.id, actor=actor.name)
    return link_for(token)


async def update_recipient(contract: Contract, r: Recipient, actor: User, *, name: str | None, email: str | None,
                           require_code: bool | None) -> Recipient:
    if r.status in ("signed", "declined"):
        raise SigningError("This person has already finished — their details can't change now.")
    changed_email = email and email.strip().lower() != r.email
    if name:
        r.name = name.strip()[:255]
    if changed_email:
        r.email = email.strip().lower()
    if require_code is not None:
        r.require_code = require_code
    await r.save(update_fields=["name", "email", "require_code"])
    if contract.doc and contract.status == ContractStatus.DRAFT and (name or changed_email):
        await doc.reset_approval(contract, actor)
    if changed_email:
        await audit.log(contract.id, "recipient.email_changed", {"role": r.role}, recipient_id=r.id, actor=actor.name)
        if contract.status not in (ContractStatus.DRAFT,):
            await _issue_token(r)  # the old link may have gone to the wrong person — it stops working
            if r.status in ("sent", "opened") or r.role == "viewer":
                await _email(contract, r, by=actor.name)
    if r.role == "tenant" and r.slot == 1:
        contract.tenant_name, contract.tenant_email = r.name, r.email
        await contract.save(update_fields=["tenant_name", "tenant_email", "updated_at"])
    return r


async def add_recipient(contract: Contract, actor: User, role: str, name: str, email: str) -> Recipient:
    if contract.status in (ContractStatus.COMPLETED, ContractStatus.ARCHIVED, ContractStatus.CANCELLED,
                           ContractStatus.REJECTED):
        raise SigningError("This contract is closed — people can't be added now.")
    email = email.strip().lower()
    if await Recipient.filter(contract=contract, role=role, email=email).exists():
        raise SigningError(f"{email} is already a {ROLE_LABEL[role]} on this contract.")
    extra = {}
    if contract.doc:
        extra = {"role_name": "CC", "sign_order": 99}
        if role != "viewer":
            if contract.status != ContractStatus.DRAFT:
                raise SigningError("This document is already out for signing. Use “Edit & resend” first, then add the person.")
            new_role = doc.add_person_role(contract, "staff" if role == "operator" else "signer")
            await contract.save(update_fields=["doc", "updated_at"])
            extra = {"role_id": new_role["id"], "role_name": new_role["name"], "sign_order": new_role["order"]}
        if contract.status == ContractStatus.DRAFT:
            await doc.reset_approval(contract, actor)
    last = await Recipient.filter(contract=contract, role=role).order_by("-slot").first()
    slot = (last.slot if last else 0) + 1
    r = await Recipient.create(contract=contract, role=role, slot=slot, name=name.strip(), email=email,
                               status="viewer" if role == "viewer" else "waiting", **extra)
    await audit.log(contract.id, "recipient.added", {"role": role, "slot": slot}, recipient_id=r.id, actor=actor.name)
    if contract.status != ContractStatus.DRAFT:
        await _issue_token(r)
        if role == "viewer":
            await _email(contract, r, by=actor.name)
        else:
            await advance(contract)
    return r


async def remove_recipient(contract: Contract, r: Recipient, actor: User) -> None:
    if r.status in ("signed",):
        raise SigningError("Someone who has signed can't be removed.")
    others = await Recipient.filter(contract=contract, role=r.role).exclude(id=r.id).count()
    if r.role in SIGNER_ROLES and others == 0:
        raise SigningError(f"A contract needs at least one {ROLE_LABEL[r.role]}.")
    if contract.doc and r.role_id and r.role != "viewer":
        if contract.status != ContractStatus.DRAFT:
            raise SigningError("This document is already out for signing. Use “Edit & resend” first, then remove the person.")
        doc.remove_person_role(contract, r.role_id)
        await contract.save(update_fields=["doc", "updated_at"])
    if contract.doc and contract.status == ContractStatus.DRAFT:
        await doc.reset_approval(contract, actor)
    await audit.log(contract.id, "recipient.removed", {"role": r.role}, recipient_id=r.id, actor=actor.name)
    await r.delete()
    if contract.status not in (ContractStatus.DRAFT,):
        await advance(contract)


async def resend(contract: Contract, r: Recipient, actor: User) -> None:
    if r.role != "viewer" and r.status not in ("sent", "opened"):
        raise SigningError("There's nothing to resend to this person right now.")
    await _email(contract, r, resent=True, by=actor.name)


async def cancel(contract: Contract, actor: User) -> None:
    from app.services import contract_service

    if contract.status not in (ContractStatus.SENT, ContractStatus.VIEWED, ContractStatus.DRAFT):
        raise SigningError("Only a contract that hasn't been completed can be cancelled.")
    contract.status = ContractStatus.CANCELLED
    await contract.save(update_fields=["status", "updated_at"])
    await audit.log(contract.id, "contract.cancelled", {}, actor=actor.name)
    contract_service._notify(contract)


# ---------------- editor templates: signing page data + recipient permissions ----------------
def _doc_public_settings(contract: Contract) -> dict:
    """Page settings the signer needs to draw the document — never staff-only details (approver emails …)."""
    ps = dict(doc.page_settings(contract))
    ps.pop("workflow", None)
    ps["roles"] = [{k: v for k, v in r.items() if k != "assign"} for r in doc.roles(contract)]
    ps.pop("variables", None)
    return ps


def with_defaults(fields: list[dict], values: dict) -> dict:
    """Own answers plus the template's pre-filled values for boxes not answered yet."""
    out = dict(values or {})
    for f in fields:
        if f["id"] not in out and f.get("default") not in (None, ""):
            out[f["id"]] = f["default"]
    return out


async def _doc_page_data(r: Recipient, contract: Contract, base: dict, st: str) -> dict:
    recipients = await Recipient.filter(contract=contract).order_by("sign_order", "role", "slot")
    by_role = {x.role_id: x for x in recipients if x.role_id}
    fields = doc.engine_fields(contract)
    my_uploads = {str(u.id): u for u in await Upload.filter(recipient=r, replaced=False)}
    wf = doc.workflow(contract)
    mine_vals = with_defaults([f for f in fields if f.get("roleId") == r.role_id], r.values or {})
    state = {}
    for f in fields:
        owner = by_role.get(f.get("roleId"))
        mine = bool(owner and owner.id == r.id)
        if mine:
            value = mine_vals.get(f["id"])
        elif owner:
            ov = with_defaults([f], owner.values or {})
            value = _public_value(f, ov)
        else:
            value = _public_value(f, {f["id"]: f.get("default")})
        item = {"owner": f.get("roleId"), "editable": mine and st == "sign", "value": value,
                "done": bool(owner and owner.status == "signed")}
        if mine and f["type"] in field_rules.UPLOAD_TYPES and value:
            ids = value if isinstance(value, list) else [value]
            item["files"] = [{"id": i, "filename": my_uploads[i].filename, "content_type": my_uploads[i].content_type,
                              "url": await storage.signed_url(my_uploads[i].storage_key, expires_in=600)}
                             for i in ids if i in my_uploads]
        state[f["id"]] = item
    base.update(
        kind="document",
        role_id=r.role_id, role_name=r.role_name or ("CC" if r.role == "viewer" else r.role.title()),
        doc={"content": doc.content_for(contract, r.role_id), "page_settings": _doc_public_settings(contract)},
        variables=doc.variable_values(contract, recipients),
        field_defs={f["id"]: {k: f.get(k) for k in ("type", "docType", "label", "placeholder", "required", "options",
                                                  "maxFiles", "dateInput", "tickOnly", "characterLimit", "showIf")}
                    for f in fields},
        field_state=state,
        people=[{"role_id": x.role_id, "role_name": x.role_name or ("CC" if x.role == "viewer" else x.role.title()),
                 "name": x.name, "status": x.status, "signed_at": x.signed_at, "me": x.id == r.id}
                for x in recipients],
        permissions={**{k: bool(wf.get(k)) for k in ("documentForwarding", "signatureForwarding",
                                                     "suggestEdits", "resolveSuggestedEdits")},
                     "download": can_download(contract)},
        redirect_url=wf.get("redirectUrl") or "",
        attachments=[{"id": a["id"], "name": a["name"], "size": a.get("size"), "content_type": a.get("content_type")}
                     for a in contract.attachments or []],
        suggestions=[{k: s.get(k) for k in ("id", "by", "text", "quote", "at", "resolved_by", "resolved_at")}
                     for s in contract.suggestions or []] if (wf.get("suggestEdits") or wf.get("resolveSuggestedEdits")) else [],
        completed=contract.status in (ContractStatus.COMPLETED, ContractStatus.ARCHIVED),
        signed_copy_ready=contract.status == ContractStatus.ARCHIVED,
    )
    return base


def can_download(contract: Contract) -> bool:
    """Template setting; the finished copy can always be downloaded when it isn't attached to the email."""
    wf = doc.workflow(contract)
    return bool(wf.get("download")) or (contract.status == ContractStatus.ARCHIVED and not wf.get("attachPdf"))


def _check_viewer_or_signer(r: Recipient, contract: Contract, cookie: str | None) -> None:
    if stage(r, contract) == "closed":
        raise SigningError("This document is no longer open.", 409)
    if stage(r, contract) in ("sign", "signed") and not session_ok(r, cookie):
        raise SigningError("Please confirm the code we emailed you first.", 401)


async def forward_copy(r: Recipient, contract: Contract, name: str, email: str, cookie: str | None, ip: str, device: str) -> None:
    """Manage → Document forwarding: send the document to someone else as a CC (view only)."""
    if not contract.doc or not doc.workflow(contract).get("documentForwarding"):
        raise SigningError("Forwarding isn't allowed for this document.", 403)
    _check_viewer_or_signer(r, contract, cookie)
    email = email.strip().lower()
    if await Recipient.filter(contract=contract, email=email).exists():
        raise SigningError(f"{email} is already on this document.")
    slot = await Recipient.filter(contract=contract, role="viewer").count() + 1
    cc = await Recipient.create(contract=contract, role="viewer", slot=slot, name=name.strip()[:255] or email, email=email,
                                role_id=None, role_name="CC", sign_order=99, status="viewer")
    await audit.log(contract.id, "recipient.forwarded", {"by_role": r.role_name}, recipient_id=cc.id, ip=ip, device=device)
    await _issue_token(cc)
    await _email(contract, cc)


async def reassign(r: Recipient, contract: Contract, name: str, email: str, reason: str, cookie: str | None,
                   ip: str, device: str) -> None:
    """Manage → Signature forwarding: hand your part over to someone else. Your link stops working."""
    from app.services import contract_service

    if not contract.doc or not doc.workflow(contract).get("signatureForwarding"):
        raise SigningError("Passing your signing on isn't allowed for this document.", 403)
    _check_can_act(r, contract, cookie)
    email = email.strip().lower()
    if email == r.email:
        raise SigningError("That's your own email address.")
    old = r.email
    r.name, r.email = name.strip()[:255] or email, email
    r.consent_at = r.otp_verified_at = None
    r.values = {}
    r.status = "sent"
    await r.save(update_fields=["name", "email", "consent_at", "otp_verified_at", "values", "status"])
    await audit.log(contract.id, "recipient.reassigned", {"role": r.role_name, "has_reason": bool(reason.strip()),
                    "from_hash": sha256_hex(old.encode())[:12]}, recipient_id=r.id, ip=ip, device=device)
    await _issue_token(r)  # the old person's link dies
    await _email(contract, r)
    if r.role == "tenant" and r.slot == 1:
        contract.tenant_name, contract.tenant_email = r.name, r.email
        await contract.save(update_fields=["tenant_name", "tenant_email", "updated_at"])
    contract_service._notify(contract)


async def suggest_edit(r: Recipient, contract: Contract, text: str, quote: str, cookie: str | None, ip: str, device: str) -> dict:
    """Manage → Suggest edits: a recipient proposes a change; staff (and recipients allowed to) resolve it."""
    from app.services import contract_service

    if not contract.doc or not doc.workflow(contract).get("suggestEdits"):
        raise SigningError("Suggesting edits isn't allowed for this document.", 403)
    _check_viewer_or_signer(r, contract, cookie)
    text = text.strip()[:2000]
    if not text:
        raise SigningError("Write what should change.")
    item = {"id": doc.suggestion_id(), "by": r.name, "by_id": str(r.id), "text": text, "quote": quote.strip()[:500],
            "at": _now().isoformat(), "resolved_by": None, "resolved_at": None}
    contract.suggestions = [*(contract.suggestions or []), item]
    await contract.save(update_fields=["suggestions", "updated_at"])
    await audit.log(contract.id, "recipient.suggested_edit", {"suggestion": item["id"]}, recipient_id=r.id, ip=ip, device=device)
    contract_service._notify(contract)
    notify_service.suggested(contract, r, text)
    return item


async def resolve_suggestion(contract: Contract, suggestion: str, by: str, *, recipient: Recipient | None = None,
                             cookie: str | None = None) -> None:
    from app.services import contract_service

    if recipient is not None:
        if not doc.workflow(contract).get("resolveSuggestedEdits"):
            raise SigningError("Resolving suggestions isn't allowed for this document.", 403)
        _check_viewer_or_signer(recipient, contract, cookie)
    items = list(contract.suggestions or [])
    hit = next((s for s in items if s.get("id") == suggestion), None)
    if not hit:
        raise SigningError("That suggestion doesn't exist.", 404)
    hit["resolved_by"], hit["resolved_at"] = by, _now().isoformat()
    contract.suggestions = items
    await contract.save(update_fields=["suggestions", "updated_at"])
    await audit.log(contract.id, "contract.suggestion_resolved", {"suggestion": suggestion},
                    recipient_id=recipient.id if recipient else None, actor=None if recipient else by)
    contract_service._notify(contract)


async def send_reminders() -> int:
    """Workflow → "Remind people who haven't signed every N days" (editor templates); Settings → Reminders (uploaded PDFs)."""
    from app.services import settings_service

    sent = 0
    for c in await Contract.filter(engine="own", status__in=[ContractStatus.SENT, ContractStatus.VIEWED]):
        days = int(doc.workflow(c).get("reminderDays") or 0) if c.doc else settings_service.pdf_reminder_days()
        if days <= 0:
            continue
        for r in await Recipient.filter(contract=c, status__in=["sent", "opened"]):
            last = r.last_emailed_at or c.sent_at
            if last and (_now() - last) >= timedelta(days=days):
                if r.link_expires_at and r.link_expires_at < _now():
                    continue  # expired links aren't chased — staff can resend
                try:
                    await _email(c, r, resent=True, by="Automatic reminder")
                    sent += 1
                except SigningError:
                    logger.warning("Reminder email failed on contract %s", c.id)
    return sent


async def reminder_loop() -> None:
    while True:
        try:
            await send_reminders()
        except Exception:
            logger.exception("Reminder run failed")
        await asyncio.sleep(1800)
