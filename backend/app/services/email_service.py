"""Tenant emails, sent from Living High's own mailbox (Resend web API, or SMTP).

Railway blocks outgoing SMTP, so when the mail provider is Resend we use Resend's HTTPS API with the
same key (SMTP_PASSWORD / RESEND_API_KEY). Any other provider still goes over SMTP.

Documenso is told not to email anyone (distributionMethod NONE). We send exactly two emails:
  1. signing request — contains the tenant's personal Documenso signing link
  2. completed copy  — the signed agreement attached as a PDF
Never log email bodies or addresses (Australian Privacy Act).
"""
import asyncio
import base64
import html
import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

import httpx

from app.config import settings
from app.services import settings_service

logger = logging.getLogger(__name__)


class EmailError(ValueError):
    """Email could not be sent. Message is safe to show staff (no password, no tenant data)."""


def is_configured() -> bool:
    return bool(settings.smtp_host and settings.email_from)


def ensure_configured() -> None:
    if not is_configured():
        raise EmailError(
            "Email is not set up yet. Add SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD and "
            "EMAIL_FROM to the .env file, then restart the backend."
        )


def _first_name(name: str) -> str:
    return (name or "").strip().split(" ")[0] or "there"


def _layout(heading: str, body_html: str) -> str:
    """Simple, email-client-safe HTML wrapper (inline styles, table layout)."""
    brand = html.escape(settings_service.sender_name())
    return f"""<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 0;">
<tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:8px;">
<tr><td style="padding:24px 32px;border-bottom:1px solid #e5e7eb;font-size:18px;font-weight:bold;">{brand}</td></tr>
<tr><td style="padding:28px 32px;font-size:15px;line-height:1.6;">
<h1 style="margin:0 0 16px;font-size:20px;">{html.escape(heading)}</h1>
{body_html}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;">
Sent by {brand}. If you have questions, just reply to this email.
</td></tr>
</table>
</td></tr></table>
</body></html>"""


def _paragraphs(text: str) -> str:
    """Staff-written message → safe HTML paragraphs."""
    parts = [p.strip() for p in text.split("\n\n") if p.strip()]
    return "".join(
        f'<p style="margin:0 0 14px;">{html.escape(p).replace(chr(10), "<br>")}</p>' for p in parts
    )


def _new_message(to_email: str, to_name: str, subject: str) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = formataddr((settings_service.sender_name(), settings.email_from))
    msg["To"] = formataddr((to_name, to_email))
    msg["Subject"] = subject
    msg["Reply-To"] = settings_service.reply_to()
    msg["Message-ID"] = make_msgid(domain=settings.email_from.split("@")[-1])
    return msg


def _login(s: smtplib.SMTP) -> None:
    """Single AUTH PLAIN attempt. smtplib.login() falls back to other methods after a 535,
    and Gmail then drops the connection — hiding the real 'bad password' error."""
    if not settings.smtp_username:
        return
    s.ehlo_or_helo_if_needed()
    s.user, s.password = settings.smtp_username, settings.smtp_password
    code, resp = s.auth("PLAIN", s.auth_plain, initial_response_ok=True)
    if code not in (235, 503):
        raise smtplib.SMTPAuthenticationError(code, resp)


def _send_sync(msg: EmailMessage) -> None:
    context = ssl.create_default_context()
    try:
        if settings.smtp_port == 465:
            with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=context, timeout=30) as s:
                _login(s)
                s.send_message(msg)
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=30) as s:
                s.starttls(context=context)
                _login(s)
                s.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        logger.warning("SMTP login failed (code %s)", exc.smtp_code)
        raise EmailError("Email login failed. Check SMTP_USERNAME and SMTP_PASSWORD (use an app password).") from exc
    except smtplib.SMTPRecipientsRefused as exc:
        raise EmailError("The mail server refused the tenant's email address. Check it is correct.") from exc
    except (smtplib.SMTPException, OSError) as exc:
        logger.warning("SMTP send failed: %s", type(exc).__name__)
        raise EmailError(f"Could not send the email ({type(exc).__name__}). Please try again.") from exc


def _resend_key() -> str:
    """Resend API key when Resend is the provider (its SMTP password is the same API key)."""
    if settings.resend_api_key:
        return settings.resend_api_key
    if "resend" in settings.smtp_host.lower() and settings.smtp_password.startswith("re_"):
        return settings.smtp_password
    return ""


async def _send_resend(msg: EmailMessage, key: str) -> None:
    text = msg.get_body(preferencelist=("plain",))
    html_part = msg.get_body(preferencelist=("html",))
    body: dict = {
        "from": msg["From"],
        "to": [msg["To"]],
        "subject": msg["Subject"],
        "text": text.get_content() if text else "",
        "html": html_part.get_content() if html_part else None,
    }
    if msg["Reply-To"]:
        body["reply_to"] = [msg["Reply-To"]]
    attachments = [
        {"filename": a.get_filename() or "attachment.pdf", "content": base64.b64encode(a.get_content()).decode()}
        for a in msg.iter_attachments()
    ]
    if attachments:
        body["attachments"] = attachments
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            r = await client.post("https://api.resend.com/emails", json={k: v for k, v in body.items() if v is not None},
                                  headers={"Authorization": f"Bearer {key}"})
    except httpx.HTTPError as exc:
        logger.warning("Resend API unreachable: %s", type(exc).__name__)
        raise EmailError(f"Could not send the email ({type(exc).__name__}). Please try again.") from exc
    if r.status_code in (401, 403):
        raise EmailError("Email login failed. Check the Resend API key (SMTP_PASSWORD).")
    if r.status_code == 422:
        raise EmailError("The email service refused the message. Check the tenant's email address is correct.")
    if r.status_code >= 400:
        logger.warning("Resend API error %s", r.status_code)
        raise EmailError(f"Could not send the email (error {r.status_code}). Please try again.")


async def _send(msg: EmailMessage) -> None:
    key = _resend_key()
    if key:
        await _send_resend(msg, key)
    else:
        await asyncio.to_thread(_send_sync, msg)


async def send_signing_request(
    *,
    to_email: str,
    to_name: str,
    signing_url: str,
    document_title: str,
    subject: str | None = None,
    message: str | None = None,
    button_text: str = "Review and sign",
    heading: str = "Your agreement is ready to sign",
) -> None:
    ensure_configured()
    subject = subject or f"Please sign: {document_title}"
    intro = message or (
        f"Hi {_first_name(to_name)},\n\n"
        "Your Living High agreement is ready. Please review and sign it using the button below."
    )

    msg = _new_message(to_email, to_name, subject)
    msg.set_content(
        f"{intro}\n\n{button_text}:\n{signing_url}\n\n"
        f"This link is personal to you. Please don't forward it.\n\n— {settings_service.sender_name()}"
    )
    button = (
        f'<p style="margin:24px 0;"><a href="{html.escape(signing_url, quote=True)}" '
        f'style="background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;'
        f'border-radius:6px;font-weight:bold;display:inline-block;">{html.escape(button_text)}</a></p>'
        f'<p style="margin:0;font-size:13px;color:#6b7280;">This link is personal to you. Please don\'t forward it.</p>'
    )
    msg.add_alternative(_layout(heading, _paragraphs(intro) + button), subtype="html")
    await _send(msg)


async def send_signing_code(*, to_email: str, to_name: str, code: str, minutes: int) -> None:
    """6-digit code that confirms the signer can read this email address."""
    ensure_configured()
    msg = _new_message(to_email, to_name, f"Your Living High signing code: {code}")
    first = f"Hi {_first_name(to_name)},\n\nYour code to open your Living High agreement is {code}. It works for {minutes} minutes."
    last = "If you didn't ask for this code, you can ignore this email."
    msg.set_content(f"{first}\n\n{last}\n\n— {settings_service.sender_name()}")
    big = (f'<p style="margin:20px 0;font-size:30px;letter-spacing:8px;font-weight:bold;'
           f'font-family:Consolas,Menlo,monospace;">{html.escape(code)}</p>')
    msg.add_alternative(_layout("Your signing code", _paragraphs(first) + big + _paragraphs(last)), subtype="html")
    await _send(msg)


async def send_completed_copy(
    *,
    to_email: str,
    to_name: str,
    document_title: str,
    signed_pdf: bytes,
    filename: str,
    signer: bool = True,
) -> None:
    ensure_configured()
    msg = _new_message(to_email, to_name, f"Signed copy: {document_title}")
    intro = ("Thanks for signing. Your signed Living High agreement is attached for your records" if signer else
             f"“{document_title}” has been signed by everyone. The signed copy is attached for your records")
    text = (f"Hi {_first_name(to_name)},\n\n{intro}, including the signing certificate.\n\n"
            "Please keep this copy somewhere safe.")
    msg.set_content(f"{text}\n\n— {settings_service.sender_name()}")
    msg.add_alternative(_layout("Your signed agreement", _paragraphs(text)), subtype="html")
    msg.add_attachment(signed_pdf, maintype="application", subtype="pdf", filename=filename)
    await _send(msg)


async def send_completed_link(*, to_email: str, to_name: str, document_title: str, link: str) -> None:
    """Completed document without the PDF attached (template setting): a link to the signed copy instead."""
    ensure_configured()
    msg = _new_message(to_email, to_name, f"Signed copy: {document_title}")
    text = (f"Hi {_first_name(to_name)},\n\nEveryone has signed “{document_title}”. "
            "Open it with the button below to view and download your signed copy, including the signing certificate.")
    msg.set_content(f"{text}\n\nView signed copy:\n{link}\n\n— {settings_service.sender_name()}")
    button = (f'<p style="margin:24px 0;"><a href="{html.escape(link, quote=True)}" style="background:#2563eb;color:#ffffff;'
              f'text-decoration:none;padding:12px 24px;border-radius:6px;font-weight:bold;display:inline-block;">View signed copy</a></p>')
    msg.add_alternative(_layout("Your signed document", _paragraphs(text) + button), subtype="html")
    await _send(msg)


def _button(link: str, label: str) -> str:
    return (f'<p style="margin:24px 0;"><a href="{html.escape(link, quote=True)}" style="background:#2563eb;color:#ffffff;'
            f'text-decoration:none;padding:12px 24px;border-radius:6px;font-weight:bold;display:inline-block;">{html.escape(label)}</a></p>')


async def send_staff_notice(*, to_email: str, to_name: str, subject: str, text: str, link: str, button: str) -> None:
    """To Living High staff: something happened on a contract (signed, approval needed, server problem …)."""
    ensure_configured()
    subject = " ".join(subject.split())[:200]  # names and titles come from people: keep the header on one line
    msg = _new_message(to_email, to_name, subject)
    body = f"Hi {_first_name(to_name)},\n\n{text}"
    msg.set_content(f"{body}\n\n{button}:\n{link}\n\n— {settings_service.sender_name()}")
    msg.add_alternative(_layout(subject, _paragraphs(body) + _button(link, button)), subtype="html")
    await _send(msg)


async def send_password_reset(*, to_email: str, to_name: str, link: str, minutes: int) -> None:
    ensure_configured()
    msg = _new_message(to_email, to_name, "Set a new password for Living High Contracts")
    first = (f"Hi {_first_name(to_name)},\n\nSomeone asked to set a new password for your Living High Contracts account. "
             f"Use the button below. It works once, for {minutes} minutes.")
    last = "If this wasn't you, ignore this email. Your password stays the same."
    msg.set_content(f"{first}\n\nSet a new password:\n{link}\n\n{last}\n\n— {settings_service.sender_name()}")
    msg.add_alternative(_layout("Set a new password", _paragraphs(first) + _button(link, "Set a new password") + _paragraphs(last)),
                        subtype="html")
    await _send(msg)


async def send_team_invite(*, to_email: str, inviter_name: str, role_label: str, link: str, days: int) -> None:
    """Invite a staff member to the Living High contracts workspace."""
    ensure_configured()
    msg = _new_message(to_email, "", f"{inviter_name} invited you to Living High Contracts")
    text = (
        f"Hi,\n\n{inviter_name} has invited you to join the Living High contracts workspace "
        f"as a {role_label}.\n\nAccept the invite to set your password. The link works for {days} days."
    )
    msg.set_content(f"{text}\n\nAccept the invite:\n{link}\n\n— {settings_service.sender_name()}")
    button = (
        f'<p style="margin:24px 0;"><a href="{html.escape(link, quote=True)}" '
        f'style="background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;'
        f'border-radius:6px;font-weight:bold;display:inline-block;">Accept invite</a></p>'
        f'<p style="margin:0;font-size:13px;color:#6b7280;">If you weren\'t expecting this, you can ignore this email.</p>'
    )
    msg.add_alternative(_layout("You're invited", _paragraphs(text) + button), subtype="html")
    await _send(msg)
