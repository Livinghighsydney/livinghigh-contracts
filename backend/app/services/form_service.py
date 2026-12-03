"""Forms: a public link that makes a contract for whoever fills it in.

/form/<token> → name + email → 6-digit code by email → the contract is made and sent → straight to the signing page.
Nothing is saved before the code is right, so bots and typing mistakes never create contracts. The person on the link
signs first; after that the template's other people get their turn as usual.
"""
import json
import logging
import re
import secrets
import time
from collections import defaultdict
from datetime import datetime, timezone

from app.models.form import Form
from app.models.recipient import Recipient
from app.models.template import Template
from app.models.user import User
from app.services import audit, doc_contract_service as doc, email_service, library_service, signing_service
from app.utils import link_crypto
from app.utils.hashing import sha256_hex

logger = logging.getLogger(__name__)
CODE_MINUTES, CODE_TRIES = 10, 5
_hits: dict[str, list[float]] = defaultdict(list)  # in memory: the API is one process
_tries: dict[str, int] = {}


class FormError(ValueError):
    """Safe to show."""

    def __init__(self, message: str, code: int = 400):
        super().__init__(message)
        self.code = code


def _limit(key: str, most: int, seconds: int) -> None:
    now = time.time()
    _hits[key] = [t for t in _hits[key] if now - t < seconds]
    if len(_hits[key]) >= most:
        raise FormError("Too many tries. Please wait a while and try again.", 429)
    _hits[key].append(now)


# ---------------------------------------------------------------- staff
async def _template(template_id) -> Template:
    try:
        t = await Template.get_or_none(id=template_id, is_active=True, archived_at__isnull=True)
    except Exception:
        t = None
    if not t or t.kind != "document":
        raise FormError("Choose a template made in the editor.")
    return t


def check(t: Template, role_id: str, people: list[dict]) -> list[dict]:
    """The form must work without anyone at Living High doing something: every other person is known beforehand."""
    ps = t.page_settings or {}
    if (ps.get("workflow") or {}).get("approvalRequired"):
        raise FormError("This template needs approval before sending, so it can't be used for a form.")
    rs = doc.roles(ps)
    mine = next((r for r in rs if r["id"] == role_id), None)
    if not mine or mine.get("kind") != "signer":
        raise FormError("Choose which role the person who opens the link has.")
    if not any(f.get("role") == role_id for f in doc.doc_fields(t.content or {})):
        raise FormError(f"The template has no boxes for “{mine['name']}” yet. Add at least a signature.")
    by_role = {p.get("role_id"): p for p in people}
    out = []
    for r in rs:
        if r["id"] == role_id:
            continue
        p = by_role.get(r["id"]) or {}
        name, email = str(p.get("name") or "").strip()[:255], str(p.get("email") or "").strip().lower()[:254]
        if email:
            if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
                raise FormError(f"{r['name']}: enter a valid email address.")
            out.append({"role_id": r["id"], "name": name or email, "email": email})
        elif r.get("kind") != "staff" and not isinstance(r.get("assign"), dict) and r.get("assign") != "sender":
            raise FormError(f"Enter the name and email of the {r['name']}.")
    return out


async def _folder(folder_id):
    try:
        return await library_service.check_folder(folder_id, "forms")
    except ValueError as e:
        raise FormError(str(e)) from None


async def create(owner: User, data: dict) -> Form:
    t = await _template(data["template_id"])
    people = check(t, data["role_id"], data.get("people") or [])
    return await Form.create(
        name=data["name"].strip(), intro=(data.get("intro") or "").strip(), template_id=t.id, role_id=data["role_id"],
        people=people, variables=_variables(data.get("variables")), folder_id=await _folder(data.get("folder_id")),
        token=secrets.token_urlsafe(12), owner=owner, created_by=owner.name)


async def update(form: Form, data: dict) -> Form:
    if {"template_id", "role_id", "people"} & data.keys():
        t = await _template(data.get("template_id") or form.template_id)
        form.people = check(t, data.get("role_id") or form.role_id, data.get("people", form.people) or [])
        form.template_id, form.role_id = t.id, data.get("role_id") or form.role_id
    if data.get("name"):
        form.name = data["name"].strip()
    if "intro" in data:
        form.intro = (data["intro"] or "").strip()
    if "variables" in data:
        form.variables = _variables(data["variables"])
    if "folder_id" in data:
        form.folder_id = await _folder(data["folder_id"])
    if data.get("is_open") is not None:
        form.is_open = data["is_open"]
    await form.save()
    return form


def _variables(v: dict | None) -> dict:
    return {str(k)[:80]: str(x).strip()[:500] for k, x in list((v or {}).items())[:200] if x is not None and str(x).strip()}


def form_dict(f: Form, template_name: str | None) -> dict:
    return {"id": str(f.id), "name": f.name, "intro": f.intro, "template_id": str(f.template_id), "template_name": template_name,
            "role_id": f.role_id, "people": f.people or [], "variables": f.variables or {},
            "folder_id": str(f.folder_id) if f.folder_id else None, "token": f.token, "is_open": f.is_open,
            "submissions": f.submissions, "last_submitted_at": f.last_submitted_at, "created_by": f.created_by,
            "created_at": f.created_at, "updated_at": f.updated_at}


# ---------------------------------------------------------------- public
async def by_token(token: str) -> Form:
    f = await Form.get_or_none(token=token or "")
    if not f or not f.is_open:
        raise FormError("This form isn't available any more. Please contact Living High.", 404)
    return f


async def _ready(f: Form) -> User:
    """The template or team may have changed since the form was made."""
    owner = await User.get_or_none(id=f.owner_id) if f.owner_id else None
    try:
        check(await _template(f.template_id), f.role_id, f.people or [])
    except FormError as exc:
        logger.warning("Form %s can't be used: %s", f.id, exc)
        owner = None
    if not owner or not owner.is_active:
        raise FormError("This form isn't available right now. Please contact Living High.", 409)
    return owner


async def start(f: Form, name: str, email: str, ip: str) -> str:
    """Email a code. Returns an encrypted ticket that the browser sends back with the code."""
    name, email = " ".join(name.split())[:200], email.strip().lower()
    if len(name) < 2:
        raise FormError("Enter your full name.")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or len(email) > 254:
        raise FormError("Enter a valid email address.")
    await _ready(f)
    _limit(f"ip|{ip}", 10, 900)
    _limit(f"email|{email}", 3, 900)
    _limit(f"form|{f.id}", 200, 86400)
    code, ticket_id = f"{secrets.randbelow(1_000_000):06d}", secrets.token_hex(8)
    try:
        await email_service.send_signing_code(to_email=email, to_name=name, code=code, minutes=CODE_MINUTES)
    except email_service.EmailError:
        raise FormError("We couldn't email your code. Check the address and try again.") from None
    _tries[ticket_id] = 0
    return link_crypto.encrypt(json.dumps({"i": ticket_id, "f": str(f.id), "n": name, "e": email,
                                           "h": sha256_hex(f"{ticket_id}:{code}".encode()), "x": int(time.time()) + CODE_MINUTES * 60}))


async def verify(f: Form, ticket: str, code: str, ip: str, device: str) -> tuple[Recipient, str, str]:
    """Right code → make and send the contract. Returns (recipient, link, browser session)."""
    expired = FormError("That code has expired. Start again.")
    try:
        t = json.loads(link_crypto.decrypt(ticket) or "{}")
    except Exception:
        raise expired from None
    tid = t.get("i")
    if t.get("f") != str(f.id) or int(t.get("x") or 0) < time.time() or tid not in _tries:
        raise expired  # also after a server restart, or when this ticket was already used
    if _tries[tid] >= CODE_TRIES:
        raise FormError("Too many tries. Start again to get a new code.", 429)
    _tries[tid] += 1
    if not secrets.compare_digest(t["h"], sha256_hex(f"{tid}:{code.strip()}".encode())):
        raise FormError("That code isn't right. Check the newest email and try again.")
    owner = await _ready(f)
    if _tries.pop(tid, None) is None:  # double click
        raise expired

    people = [*(f.people or []), {"role_id": f.role_id, "name": t["n"], "email": t["e"]}]
    try:
        c = await doc.create(owner, f.template_id, f"{f.name} – {t['n']}", people, [], f.variables or {})
        r = await Recipient.get(contract=c, role_id=f.role_id)
        r.sign_order = 0  # the person on the link always goes first
        await r.save(update_fields=["sign_order"])
        if c.tenant_email != r.email:  # a template with two signer roles: show the person who filled in the form
            c.tenant_name, c.tenant_email = r.name, r.email
            await c.save(update_fields=["tenant_name", "tenant_email", "updated_at"])
        await audit.log(c.id, "contract.from_form", {"form_id": str(f.id)}, recipient_id=r.id, ip=ip, device=device)
        c = await signing_service.send(c, owner)
    except ValueError as exc:
        logger.error("Form %s could not make a contract (%s)", f.id, type(exc).__name__)
        raise FormError("Something went wrong on our side. Please contact Living High.", 409) from None
    f.submissions += 1
    f.last_submitted_at = datetime.now(timezone.utc)
    await f.save(update_fields=["submissions", "last_submitted_at"])
    r = await Recipient.get(id=r.id)
    token = signing_service.current_token(r) or await signing_service._issue_token(r)
    session = await signing_service._start_session(r, "email_code")
    await audit.log(c.id, "recipient.code_verified", {}, recipient_id=r.id, ip=ip, device=device)
    return r, signing_service.link_for(token), session
