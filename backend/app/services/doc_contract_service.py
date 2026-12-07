"""Contracts made from editor templates (ROADMAP 14.8).

The contract keeps a frozen copy of the template (`contract.doc` = content + page settings). Every template role
becomes one recipient (role kind staff → "operator", signer → "tenant", viewer → "viewer" so the existing signing
engine, timeline and certificate work unchanged); `recipient.role_id` says which template role it is.

Editor fields are translated to the engine's field format (`engine_field`), so answer checks, uploads, signatures,
"show only if" and the certificate are shared with PDF templates:
  signature → SIGNATURE · initials → INITIALS · text → TEXT · date → TEXT (dd/mm/yyyy) · checkbox → CHECKBOX (tick)
  radio → RADIO · dropdown → DROPDOWN · file → ATTACHMENT · stamp → PHOTO (picture of the stamp)
"""
from __future__ import annotations

import copy
import json
import logging
import re
import secrets
from datetime import datetime, timedelta, timezone

from app.models.asset import TemplateAttachment
from app.models.contract import Contract, ContractStatus
from app.models.recipient import Recipient
from app.models.template import Template
from app.models.user import User
from app.services import audit, live

logger = logging.getLogger(__name__)

TYPE_MAP = {"signature": "SIGNATURE", "initials": "INITIALS", "text": "TEXT", "date": "TEXT", "checkbox": "CHECKBOX",
            "radio": "RADIO", "dropdown": "DROPDOWN", "file": "ATTACHMENT", "stamp": "PHOTO"}
KIND_ROLE = {"staff": "operator", "signer": "tenant", "viewer": "viewer"}
SYSTEM = ("Document.CreatedDate", "Document.ExpirationDate", "Document.RefNumber", "Document.SentDate",
          "Document.SeqNumber", "Document.Value", "Document.Name",
          "Sender.FirstName", "Sender.LastName", "Sender.Email", "Sender.Company")
PERSON_PARTS = ("FirstName", "LastName", "Email", "Phone", "Company")
DEFAULT_WORKFLOW = {"signingOrder": True, "redirectUrl": "", "reminderDays": 0, "expiryDays": 30, "emailSubject": "",
                    "emailMessage": "", "approvalRequired": False, "approvers": [], "documentForwarding": False,
                    "signatureForwarding": False, "suggestEdits": False, "resolveSuggestedEdits": False,
                    "download": True, "attachPdf": True}


MASK = "••••••••"  # what everyone else sees instead of a "masked" answer (signing page and PDF)


def _notify(contract: Contract) -> None:
    live.contract_changed(str(contract.id), str(contract.owner_id) if contract.owner_id else None, contract.status.value)


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------- reading the document
def is_doc(contract: Contract) -> bool:
    return bool(contract.doc)


def page_settings(contract: Contract) -> dict:
    return (contract.doc or {}).get("page_settings") or {}


def workflow(contract: Contract) -> dict:
    return {**DEFAULT_WORKFLOW, **(page_settings(contract).get("workflow") or {})}


def roles(contract_or_ps) -> list[dict]:
    ps = page_settings(contract_or_ps) if isinstance(contract_or_ps, Contract) else (contract_or_ps or {})
    out = ps.get("roles") or []
    return out or [{"id": "operator", "name": "Operator", "kind": "staff", "order": 1},
                   {"id": "tenant", "name": "Tenant", "kind": "signer", "order": 2}]


def doc_fields(content: dict) -> list[dict]:
    """Every floating field in the document (in reading order)."""
    out = []
    for n in (content or {}).get("content") or []:
        if n.get("type") == "section":
            out.extend((n.get("attrs") or {}).get("fields") or [])
    return out


def engine_field(f: dict, all_fields: dict[str, dict]) -> dict:
    t = f.get("type")
    e = {
        "id": f["id"], "type": TYPE_MAP.get(t, "TEXT"), "docType": t, "roleId": f.get("role"),
        "label": f.get("label") or "", "placeholder": f.get("placeholder") or "",
        "required": bool(f.get("required")) if t != "checkbox" else bool(f.get("required", False)),
        "options": f.get("options") or [], "maxFiles": f.get("maxFiles") or 1,
        "characterLimit": f.get("maxLength") or (2000 if f.get("multiline") else 500),
        "fontSize": f.get("fontSize"), "default": f.get("value"), "masked": t == "text" and bool(f.get("masked")),
    }
    if t == "date":
        e["dateInput"] = True
    if t == "checkbox":
        e["tickOnly"] = True
        e["default"] = f.get("value") == "true" if f.get("value") is not None else None
    cond = f.get("showIf")
    if cond and cond.get("field"):
        src = all_fields.get(cond["field"]) or {}
        val = cond.get("value")
        if src.get("type") == "checkbox":
            val = str(val).lower() == "true"
        e["showIf"] = {"field": cond["field"], "equals": val}
    return e


def engine_fields(contract: Contract) -> list[dict]:
    fs = doc_fields((contract.doc or {}).get("content") or {})
    by_id = {f["id"]: f for f in fs}
    return [engine_field(f, by_id) for f in fs]


def fields_for_recipient(contract: Contract, r: Recipient) -> list[dict]:
    if r.role == "viewer" or r.status == "viewer" or not r.role_id:
        return []
    return [f for f in engine_fields(contract) if f.get("roleId") == r.role_id]


def content_for(contract: Contract, role_id: str | None) -> dict:
    """The document as one person may get it: pre-filled answers of other people's masked fields are taken out."""
    content = (contract.doc or {}).get("content") or {}
    if not any(f.get("masked") and f.get("value") and f.get("role") != role_id for f in doc_fields(content)):
        return content
    content = copy.deepcopy(content)
    for f in doc_fields(content):
        if f.get("masked") and f.get("role") != role_id:
            f.pop("value", None)
    return content


async def private_answers(contract: Contract) -> list[dict]:
    """Masked answers in full — for staff on the contract page only (the shared PDF shows dots)."""
    out = []
    people = {r.role_id: r for r in await Recipient.filter(contract=contract) if r.role_id}
    for f in engine_fields(contract):
        r = people.get(f.get("roleId"))
        if not f["masked"] or not r:
            continue
        v = (r.values or {}).get(f["id"], f.get("default"))
        if v not in (None, ""):
            out.append({"id": f["id"], "label": f["label"] or "Text", "who": r.name, "role_name": r.role_name, "value": str(v)})
    return out


# ---------------------------------------------------------------- variables
def _split(name: str) -> tuple[str, str]:
    parts = (name or "").strip().split()
    return (parts[0] if parts else ""), (" ".join(parts[1:]) if len(parts) > 1 else "")


def _fmt(d: datetime | None) -> str:
    if not d:
        return ""
    from app.services.certificate_pdf import SYDNEY
    return d.astimezone(SYDNEY).strftime("%d/%m/%Y")


def pricing_total(content: dict) -> float:
    """Document.Value = sum of every pricing table's total (same maths as the editor)."""
    from decimal import ROUND_HALF_UP, Decimal

    def num(v) -> Decimal:
        try:
            return Decimal(re.sub(r"[^0-9.-]", "", str(v if v is not None else "")) or "0")
        except Exception:
            return Decimal(0)

    def cents(v: Decimal) -> Decimal:
        return v.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    def adj(base: Decimal, a) -> Decimal:
        if not a:
            return Decimal(0)
        v = num(a.get("value"))
        return base * v / 100 if a.get("type") == "percent" else v

    total = Decimal(0)

    def walk(n):
        nonlocal total
        if isinstance(n, dict):
            if n.get("type") == "pricingTable":
                d = (n.get("attrs") or {}).get("data") or {}
                sub = Decimal(0)
                for row in d.get("rows") or []:
                    if row.get("kind") == "section":
                        continue
                    line = num(row.get("price")) * num(row.get("qty"))
                    line -= adj(line, row.get("discount"))
                    line += adj(line, row.get("tax"))
                    sub += cents(line)
                t = sub
                for s in d.get("summary") or []:  # each line works on the total so far, like the editor
                    a = adj(t, s)
                    t += cents(-a if s.get("kind") == "discount" else a)
                total += t
            for v in n.get("content") or []:
                walk(v)
    walk(content)
    return float(cents(total))


def variable_values(contract: Contract, recipients: list[Recipient]) -> dict[str, str]:
    """[Variable] → text for the signing page and the PDF. Unknown / empty variables stay as they are.
    The sender is frozen in `contract.doc` at creation, so moving a contract to a colleague never changes its text."""
    out: dict[str, str] = {}
    content = (contract.doc or {}).get("content") or {}
    wf = workflow(contract)
    out["Document.Name"] = contract.title or ""
    out["Document.CreatedDate"] = _fmt(contract.created_at)
    out["Document.RefNumber"] = contract.reference or ""
    out["Document.SentDate"] = _fmt(contract.sent_at)
    out["Document.ExpirationDate"] = _fmt((contract.sent_at + timedelta(days=int(wf["expiryDays"]))) if contract.sent_at else None)
    out["Document.SeqNumber"] = (contract.reference or "")[-6:]
    out["Document.Value"] = f"${pricing_total(content):,.2f}"
    sender = (contract.doc or {}).get("sender") or {}
    first, last = _split(sender.get("name") or contract.created_by)
    out.update({"Sender.FirstName": first, "Sender.LastName": last, "Sender.Email": sender.get("email") or "",
                "Sender.Company": "Living High"})
    for r in recipients:
        if not r.role_name:
            continue
        key = r.role_name.replace(" ", "")
        f, l = _split(r.name)
        out.setdefault(f"{key}.FirstName", f)
        out.setdefault(f"{key}.LastName", l)
        out.setdefault(f"{key}.Email", r.email)
    for k, v in (contract.variables or {}).items():
        if str(v).strip():
            out[k] = str(v)
    return {k: v for k, v in out.items() if v}


def custom_variable_names(ps: dict) -> list[str]:
    """Variables staff fill in on New Contract: the template's custom variables + any [Name] in the text that
    isn't filled automatically."""
    names = [v["name"] for v in ps.get("variables") or [] if v.get("name")]
    return names


def used_variables(content: dict) -> list[str]:
    seen: list[str] = []

    def walk(n):
        if isinstance(n, dict):
            if n.get("type") == "variable":
                name = (n.get("attrs") or {}).get("name") or ""
                if name and name not in seen:
                    seen.append(name)
            for v in n.get("content") or []:
                walk(v)
    walk(content)
    return seen


def is_automatic(name: str, role_names: list[str]) -> bool:
    if name in SYSTEM:
        return True
    who, _, part = name.partition(".")
    return part in PERSON_PARTS and who in [r.replace(" ", "") for r in role_names]


# ---------------------------------------------------------------- creating
def _clean_email(v: str) -> str:
    v = (v or "").strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v) or len(v) > 254:
        raise ValueError(f"“{v or 'empty'}” isn't an email address.")
    return v


async def create(owner: User, template_id, title: str | None, people: list[dict], viewers: list[dict],
                 variables: dict) -> Contract:
    """people: [{role_id, name, email}] — one per template role that takes part (staff / signer / viewer roles).
    viewers: extra CC [{name, email}]. variables: custom variable values."""
    from app.services.contract_service import _log, _unique_reference

    tmpl = await Template.get_or_none(id=template_id, is_active=True, archived_at__isnull=True)
    if not tmpl or tmpl.kind != "document":
        raise ValueError("Choose an editor template that is ready to send.")
    ps = dict(tmpl.page_settings or {})
    rs = roles(ps)
    by_role = {p.get("role_id"): p for p in people}
    rows = []
    for role in sorted(rs, key=lambda r: int(r.get("order") or 1)):
        p = by_role.get(role["id"]) or {}
        assign = role.get("assign")
        name, email = (p.get("name") or "").strip(), (p.get("email") or "").strip()
        if assign == "sender" and not email:
            name, email = owner.name, owner.email
        elif isinstance(assign, dict) and assign.get("email") and not email:
            name, email = assign.get("name") or assign["email"], assign["email"]
        elif role.get("kind") == "staff" and not email:
            name, email = owner.name, owner.email  # a Living High role left empty = whoever creates it
        if not email:
            raise ValueError(f"Add the {role['name']}’s name and email.")
        rows.append({"role": KIND_ROLE.get(role.get("kind"), "tenant"), "role_id": role["id"], "role_name": role["name"],
                     "order": int(role.get("order") or 1), "name": name or email, "email": _clean_email(email)})
    for v in viewers or []:
        if (v.get("email") or "").strip():
            rows.append({"role": "viewer", "role_id": None, "role_name": "CC", "order": 99,
                         "name": (v.get("name") or v["email"]).strip(), "email": _clean_email(v["email"])})
    signers = [r for r in rows if r["role"] != "viewer"]
    if not signers:
        raise ValueError("Add at least one person who signs.")
    seen = set()
    for r in rows:
        if (r["role_id"], r["email"]) in seen:
            raise ValueError(f"{r['email']} is listed twice.")
        seen.add((r["role_id"], r["email"]))

    allowed = set(custom_variable_names(ps)) | {n for n in used_variables(tmpl.content or {}) if not is_automatic(n, [r["name"] for r in rs])}
    clean_vars = {}
    for k, v in (variables or {}).items():
        if k in allowed and v is not None and str(v).strip():
            clean_vars[k] = str(v).strip()[:500]
    for v in ps.get("variables") or []:  # template default values
        if v.get("name") and v.get("value") and v["name"] not in clean_vars:
            clean_vars[v["name"]] = str(v["value"])[:500]

    first_signer = next((r for r in rows if r["role"] == "tenant"), signers[0])
    atts = [{"id": str(a.id), "name": a.name, "storage_key": a.storage_key, "content_type": a.content_type,
             "size": a.size, "sha256": a.sha256}
            for a in await TemplateAttachment.filter(template_id=tmpl.id).order_by("position", "created_at")]
    contract = await Contract.create(
        template_key=tmpl.template_key, template_id=tmpl.id, title=(title or tmpl.name).strip()[:255],
        tenant_name=first_signer["name"], tenant_email=first_signer["email"], property_address="",
        engine="own", status=ContractStatus.DRAFT, created_by=owner.name, owner=owner,
        doc={"content": tmpl.content, "page_settings": ps, "sender": {"name": owner.name, "email": owner.email}}, variables=clean_vars, attachments=atts,
    )
    contract.reference = await _unique_reference(contract)
    await contract.save(update_fields=["reference"])
    slots: dict[str, int] = {}
    for r in rows:
        slots[r["role"]] = slots.get(r["role"], 0) + 1
        await Recipient.create(contract=contract, role=r["role"], slot=slots[r["role"]], name=r["name"][:255],
                               email=r["email"], role_id=r["role_id"], role_name=r["role_name"], sign_order=r["order"],
                               status="viewer" if r["role"] == "viewer" else "waiting")
    await _log(contract, "contract.created", {"user_id": str(owner.id), "engine": "own", "kind": "document"}, actor=owner.name)
    return contract


# ---------------------------------------------------------------- draft editing
def _check_draft(contract: Contract) -> None:
    if contract.status != ContractStatus.DRAFT:
        raise ValueError("This contract has been sent — the document can't change any more.")


def _same(a, b) -> bool:
    return json.dumps(a, sort_keys=True, default=str) == json.dumps(b, sort_keys=True, default=str)


async def reset_approval(contract: Contract, actor: User | None) -> None:
    """The draft changed: an approval (or a request for one) was for the old version and no longer counts."""
    if contract.approval_status is None:
        return
    contract.approval_status = contract.approval_by = contract.approval_at = contract.approval_note = None
    contract.send_on_approval = False
    await contract.save(update_fields=["approval_status", "approval_by", "approval_at", "approval_note",
                                       "send_on_approval", "updated_at"])
    await audit.log(contract.id, "contract.approval_reset", {}, actor=actor.name if actor else None)
    _notify(contract)


async def save_document(contract: Contract, content: dict, page_settings_in: dict | None, actor: User | None = None) -> Contract:

    from app.services.library_service import _check_page_settings
    _check_draft(contract)
    if content.get("type") != "doc" or not isinstance(content.get("content"), list):
        raise ValueError("The document couldn't be read. Reload the page and try again.")
    if len(json.dumps(content)) > 8 * 1024 * 1024:
        raise ValueError("The document is too big to save.")
    old_ps = page_settings(contract)
    ps = old_ps
    if page_settings_in is not None:
        ps = _check_page_settings(page_settings_in)
        was = workflow(contract)
        if was.get("approvalRequired"):  # the template asks for approval: a draft can't switch that off
            ps["workflow"] = {**DEFAULT_WORKFLOW, **(ps.get("workflow") or {}), "approvalRequired": True,
                              "approvers": was.get("approvers") or []}
    changed = not _same(content, (contract.doc or {}).get("content")) or (
        page_settings_in is not None and not _same(ps, _check_page_settings(old_ps)))
    contract.doc = {**(contract.doc or {}), "content": content, "page_settings": ps}
    await contract.save(update_fields=["doc", "updated_at"])
    if changed:
        await reset_approval(contract, actor)
    _notify(contract)
    return contract


async def update_draft(contract: Contract, *, title: str | None = None, variables: dict | None = None,
                       actor: User | None = None) -> Contract:
    _check_draft(contract)
    before = (contract.title, dict(contract.variables or {}))
    if title is not None and title.strip():
        contract.title = title.strip()[:255]
    if variables is not None:
        contract.variables = {k: str(v).strip()[:500] for k, v in variables.items() if v is not None and str(v).strip()}
    await contract.save(update_fields=["title", "variables", "updated_at"])
    if before != (contract.title, dict(contract.variables or {})):
        await reset_approval(contract, actor)
    return contract


# ---------------------------------------------------------------- approval (Manage → Approval required)
def needs_approval(contract: Contract) -> bool:
    return bool(workflow(contract).get("approvalRequired")) and contract.approval_status != "approved"


def can_approve(contract: Contract, user: User) -> bool:
    from app.services import auth_service
    approvers = [a.lower() for a in workflow(contract).get("approvers") or []]
    if approvers:
        return user.email.lower() in approvers
    return auth_service.can_manage_team(user)  # Admins and Managers (not Members, even when they may edit templates)


async def request_approval(contract: Contract, actor: User, *, send_after: bool = False, subject: str | None = None,
                           message: str | None = None) -> Contract:
    """send_after: staff pressed Send — the contract goes out by itself as soon as someone approves it."""
    _check_draft(contract)
    contract.approval_status = "pending"
    contract.approval_by = contract.approval_at = contract.approval_note = None
    contract.send_on_approval = send_after
    if send_after:
        contract.send_subject = (subject or "").strip()[:255] or None
        contract.send_message = (message or "").strip() or None
    await contract.save(update_fields=["approval_status", "approval_by", "approval_at", "approval_note", "send_on_approval",
                                       "send_subject", "send_message", "updated_at"])
    await audit.log(contract.id, "contract.approval_requested", {}, actor=actor.name)
    return contract


async def decide_approval(contract: Contract, actor: User, approve: bool, note: str | None, *, direct: bool = False) -> Contract:
    """direct: the approver is looking at the document in the editor ("Approve & send"), so no request is needed."""
    _check_draft(contract)
    if not can_approve(contract, actor):
        raise PermissionError("You can't approve this contract.")
    if contract.approval_status != "pending" and not direct:
        raise ValueError("This contract changed after approval was requested. Ask for approval again.")
    contract.approval_status = "approved" if approve else "rejected"
    contract.approval_by, contract.approval_at = actor.name, _now()
    contract.approval_note = (note or "").strip()[:1000] or None
    await contract.save(update_fields=["approval_status", "approval_by", "approval_at", "approval_note", "updated_at"])
    await audit.log(contract.id, "contract.approved" if approve else "contract.approval_rejected",
                    {"has_note": bool(contract.approval_note)}, actor=actor.name)
    return contract


# ---------------------------------------------------------------- turns
async def advance(contract: Contract) -> list[Recipient]:
    """Recipients whose turn starts now (status waiting → sent). Signing order on: the lowest order still open
    (people with the same order sign together). Off: everyone at once — staff included."""
    recipients = await Recipient.filter(contract=contract)
    signers = [r for r in recipients if r.role != "viewer" and r.status != "viewer"]
    if any(r.status == "declined" for r in signers):
        return []
    open_ = [r for r in signers if r.status != "signed"]
    if not open_:
        return []
    if workflow(contract).get("signingOrder", True):
        first = min(r.sign_order for r in open_)
        turn = [r for r in open_ if r.sign_order == first and r.status == "waiting"]
    else:
        turn = [r for r in open_ if r.status == "waiting"]
    for r in turn:
        r.status = "sent"
        await r.save(update_fields=["status"])
    return turn


# ---------------------------------------------------------------- recipient permissions
def suggestion_id() -> str:
    return "s" + secrets.token_hex(5)


# ---------------------------------------------------------------- an extra person who signs
_FIELD_LABEL = {"signature": "Signature", "initials": "Initials", "text": "Text", "date": "Date", "checkbox": "Tick if this applies",
                "radio": "Choose one", "dropdown": "Choose one", "file": "Files", "stamp": "Stamp"}
EXTRA = "extra-"  # role ids made by add_person_role


def _text(text: str, **attrs) -> dict:
    return {"type": "paragraph", **({"attrs": attrs} if attrs else {}), **({"content": [{"type": "text", "text": text}]} if text else {})}


def add_person_role(contract: Contract, kind: str) -> dict:
    """Another tenant / operator on a draft: gives them their own role and a page at the end of the document with
    the same questions as the first person of that kind (like the "Additional Tenant" page of PDF templates).
    Staff can move the boxes in the editor. Changes contract.doc in memory and returns the new role."""
    ps = copy.deepcopy(page_settings(contract))
    content = copy.deepcopy((contract.doc or {}).get("content") or {"type": "doc", "content": []})
    all_roles = copy.deepcopy(roles(ps))
    same = sorted((r for r in all_roles if r.get("kind") == kind), key=lambda r: int(r.get("order") or 1))
    src = next((r for r in same if not r["id"].startswith(EXTRA)), None) or {
        "id": "", "name": "Operator" if kind == "staff" else "Tenant", "order": 1 if kind == "staff" else 2}
    names = {r["name"].lower() for r in all_roles}
    n = 2
    while f"{src['name']} {n}".lower() in names:
        n += 1
    role = {"id": EXTRA + secrets.token_hex(4), "name": f"{src['name']} {n}"[:60], "kind": kind,
            "color": ("#f59e0b", "#ea580c")[n % 2] if kind == "staff" else ("#0ea5e9", "#db2777", "#16a34a")[n % 3],
            "order": int(src.get("order") or 1)}
    all_roles.append(role)

    # the first person's questions, each once (a signature that repeats on every page is asked for one time)
    ids: dict[str, str] = {}
    picked: dict[tuple, dict] = {}
    for f in doc_fields(content):
        if f.get("role") != src["id"]:
            continue
        key = (f["type"],) if f["type"] in ("signature", "initials") else (f["type"], (f.get("label") or f["id"]).strip().lower())
        if key not in picked:
            picked[key] = {**f, "id": "f" + secrets.token_hex(5), "role": role["id"]}
            picked[key].pop("fieldId", None)
        ids[f["id"]] = picked[key]["id"]
    fields = sorted(picked.values(), key=lambda f: f["type"] in ("signature", "initials"))  # signature last
    if not any(f["type"] == "signature" for f in fields):
        fields.append({"id": "f" + secrets.token_hex(5), "type": "signature", "role": role["id"], "w": 168, "h": 54,
                       "required": True, "label": "Signature"})
    who = role["name"].replace(" ", "")
    var = lambda part: {"type": "variable", "attrs": {"name": f"{who}.{part}"}}
    nodes = [
        {"type": "pageBreak"},
        {"type": "section", "content": [
            {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": f"Schedule – {role['name']}"}]},
            {"type": "paragraph", "content": [{"type": "text", "text": "Forms part of this agreement. Completed electronically by "},
                                              var("FirstName"), {"type": "text", "text": " "}, var("LastName"), {"type": "text", "text": "."}]},
        ]},
    ]
    for f in fields:
        if f.get("showIf"):
            if f["showIf"].get("field") in ids:
                f["showIf"] = {**f["showIf"], "field": ids[f["showIf"]["field"]]}
            else:
                f.pop("showIf")
        f["x"], f["y"] = 0, 30
        f["w"] = max(int(f.get("w") or 168), {"text": 260, "dropdown": 260}.get(f["type"], 22))
        f["h"] = max(int(f.get("h") or 30), 22)
        nodes.append({"type": "section", "attrs": {"fields": [f]}, "content": [
            _text((f.get("label") or _FIELD_LABEL.get(f["type"], "Answer"))[:200]), _text("", spaceBefore=f["h"] + 4)]})
    content["content"] = [*(content.get("content") or []), *nodes]
    contract.doc = {**(contract.doc or {}), "content": content, "page_settings": {**ps, "roles": all_roles}}
    return role


def remove_person_role(contract: Contract, role_id: str) -> None:
    """Someone was taken off a draft: their role and boxes go too (and, for an added person, their page)."""
    ps = copy.deepcopy(page_settings(contract))
    content = copy.deepcopy((contract.doc or {}).get("content") or {"type": "doc", "content": []})
    role = next((r for r in roles(ps) if r["id"] == role_id), None)
    prefix = f"{(role or {}).get('name', '').replace(' ', '')}."
    out: list[dict] = []
    for n in content.get("content") or []:
        fields = (n.get("attrs") or {}).get("fields") or []
        rest = [f for f in fields if f.get("role") != role_id]
        if role_id.startswith(EXTRA) and n.get("type") == "section":
            own_heading = any(v.startswith(prefix) for v in used_variables(n)) and not rest and "Schedule – " in json.dumps(n, ensure_ascii=False)
            if (fields and not rest) or own_heading:
                if own_heading and out and out[-1].get("type") == "pageBreak":
                    out.pop()
                continue
        if len(rest) != len(fields):
            n["attrs"]["fields"] = rest
        out.append(n)
    content["content"] = out or [{"type": "section", "content": [{"type": "paragraph"}]}]
    contract.doc = {**(contract.doc or {}), "content": content,
                    "page_settings": {**ps, "roles": [r for r in roles(ps) if r["id"] != role_id]}}
