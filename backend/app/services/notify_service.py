"""Emails to Living High staff about what happens on a contract, and the template's Automations.

The contract's owner hears when someone signs, declines or suggests an edit (Settings → Your account turns it off).
Approvers hear when their approval is needed. Everything is sent in the background and a failed email never stops
the signing flow. Nothing personal is logged.
"""
import asyncio
import logging

from app.config import settings
from app.models.contract import Contract
from app.models.recipient import Recipient
from app.models.user import Role, User
from app.services import audit, email_service
from app.utils.hashing import sha256_hex

logger = logging.getLogger(__name__)
_tasks: set[asyncio.Task] = set()


def _later(coro) -> None:
    async def run():
        try:
            await coro
        except email_service.EmailError as exc:
            logger.warning("Staff email failed: %s", exc)
        except Exception:
            logger.exception("Staff notification failed")

    task = asyncio.get_running_loop().create_task(run())
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _link(c: Contract) -> str:
    return f"{settings.frontend_url.rstrip('/')}/contracts/{c.id}"


def _title(c: Contract) -> str:
    from app.services.contract_service import document_title
    return document_title(c)


async def _owner(c: Contract) -> User | None:
    u = await User.get_or_none(id=c.owner_id) if c.owner_id else None
    return u if u and u.is_active and u.notify_emails else None


async def _tell(u: User, c: Contract, subject: str, text: str, button: str = "Open contract") -> None:
    await email_service.send_staff_notice(to_email=u.email, to_name=u.name, subject=subject, text=text,
                                          link=_link(c), button=button)


# ---------------------------------------------------------------- what happened
def signed(c: Contract, r: Recipient, *, completed: bool) -> None:
    async def go():
        u = await _owner(c)
        if not u:
            return
        if completed:
            await _tell(u, c, f"Everyone has signed: {_title(c)}",
                        f"{r.name} signed, so “{_title(c)}” is complete. The signed PDF and certificate are on the "
                        "contract page in a minute or two.")
        elif r.email.lower() != u.email.lower():  # no email about your own signature
            await _tell(u, c, f"{r.name} signed: {_title(c)}",
                        f"{r.name} signed “{_title(c)}”. It's now waiting for the next person.")

    _later(go())
    if completed:
        automations(c, "completed")


def declined(c: Contract, r: Recipient) -> None:
    async def go():
        if u := await _owner(c):
            why = f"\n\nTheir reason: “{r.decline_reason}”" if r.decline_reason else ""
            await _tell(u, c, f"{r.name} declined: {_title(c)}",
                        f"{r.name} declined to sign “{_title(c)}”. The contract is closed.{why}")

    _later(go())
    automations(c, "declined")


def suggested(c: Contract, r: Recipient, text: str) -> None:
    async def go():
        if u := await _owner(c):
            await _tell(u, c, f"{r.name} suggested an edit: {_title(c)}",
                        f"{r.name} suggested a change to “{_title(c)}”:\n\n“{text}”\n\n"
                        "To change the document, press “Edit & resend” on the contract page "
                        "(possible until someone has signed).")

    _later(go())


def approval_requested(c: Contract, actor: User) -> None:
    async def go():
        from app.services import doc_contract_service as doc
        wanted = [a.lower() for a in doc.workflow(c).get("approvers") or []]
        people = (await User.filter(email__in=wanted, is_active=True) if wanted
                  else await User.filter(role__in=[Role.ADMIN, Role.MANAGER], is_active=True))
        auto = " It goes out by itself as soon as you approve it." if c.send_on_approval else ""
        for u in people:
            if u.id == actor.id:
                continue
            try:
                await _tell(u, c, f"Approval needed: {_title(c)}",
                            f"{actor.name} asks you to approve “{_title(c)}” before it is sent.{auto}", "Review and approve")
            except email_service.EmailError as exc:
                logger.warning("Approval email failed: %s", exc)

    _later(go())


def approval_decided(c: Contract, actor: User, problem: str | None = None) -> None:
    async def go():
        u = await _owner(c)
        if not u or u.id == actor.id:
            return
        if c.approval_status == "approved":
            extra = (f"It could not be sent yet: {problem}" if problem else
                     "It has been sent." if c.status.value != "draft" else "You can send it now.")
            await _tell(u, c, f"Approved: {_title(c)}", f"{actor.name} approved “{_title(c)}”. {extra}")
        else:
            why = f"\n\n“{c.approval_note}”" if c.approval_note else ""
            await _tell(u, c, f"Not approved: {_title(c)}", f"{actor.name} did not approve “{_title(c)}”.{why}")

    _later(go())


# ---------------------------------------------------------------- Automations (editor templates)
_WHEN = {"sent": "was sent", "viewed": "was opened by a recipient", "completed": "has been signed by everyone",
         "declined": "was declined"}


def _rules(c: Contract, when: str, action: str) -> list[str]:
    from app.services import doc_contract_service as doc
    if not c.doc:
        return []
    out: list[str] = []
    for a in doc.workflow(c).get("automations") or []:
        if a.get("when") == when and a.get("action") == action:
            out += [e for e in a.get("emails") or [] if e not in out]
    return out


def automations(c: Contract, when: str) -> None:
    """When <sent / viewed / completed / declined> → email these people a notice."""
    to = _rules(c, when, "notify")
    if not to:
        return

    async def go():
        for email in to:
            try:
                await email_service.send_staff_notice(
                    to_email=email, to_name="", subject=f"{_title(c)} {_WHEN[when]}",
                    text=f"“{_title(c)}” {_WHEN[when]}.", link=_link(c), button="Open contract")
            except email_service.EmailError as exc:
                logger.warning("Automation email failed: %s", exc)

    _later(go())


async def send_copies(c: Contract, signed_pdf: bytes, filename: str, done: set[str]) -> None:
    """When completed → email the signed PDF to these addresses. done = hashes already sent (safe to repeat)."""
    for email in _rules(c, "completed", "email_copy"):
        h = sha256_hex(email.encode())[:16]
        if h in done:
            continue
        await email_service.send_completed_copy(to_email=email, to_name="", document_title=_title(c), signed_pdf=signed_pdf,
                                                filename=filename, signer=False)
        await audit.log(c.id, "email.automation_copy_sent", {"to_hash": h})
