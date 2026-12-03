"""PDF of an editor-template contract (ROADMAP 14.2 / 14.8).

Headless Chromium prints the frontend's /render/<contract id> page — the very same HTML/CSS as the editor and
the signing page, so the PDF looks exactly like what people saw. The browser's print engine does the automatic
page flow (long text continues on the next page), the page size + margins come from the template (@page), and
the header / footer + page numbers repeat on every printed page.

The render page loads its data from GET /api/render/<id>?key=…, where the key is a short-lived encrypted token
(5 minutes) — nothing about the contract is public.
"""
from __future__ import annotations

import base64
import glob
import html
import json
import os
import time
from pathlib import Path

from app.config import settings
from app.models.contract import Contract
from app.models.recipient import Recipient, Upload
from app.services import doc_contract_service as doc, field_rules, storage
from app.utils import link_crypto

KEY_SECONDS = 300
PAGE_MM = {"A4": (210, 297), "Letter": (215.9, 279.4), "Legal": (215.9, 355.6)}


def make_key(contract_id: str, preview: bool = False) -> str:
    return link_crypto.encrypt(json.dumps({"c": str(contract_id), "exp": int(time.time()) + KEY_SECONDS, "p": preview}))


def check_key(contract_id: str, key: str) -> dict:
    try:
        data = json.loads(link_crypto.decrypt(key) or "{}")
    except Exception:
        data = {}
    if data.get("c") != str(contract_id) or int(data.get("exp") or 0) < time.time():
        raise PermissionError("This render link has expired.")
    return data


async def payload(contract: Contract) -> dict:
    """Everything the render page draws: the document, variable values and every answer (signatures as images)."""
    recipients = await Recipient.filter(contract=contract)
    by_role = {r.role_id: r for r in recipients if r.role_id}
    uploads = {str(u.id): u for u in await Upload.filter(contract=contract, replaced=False)}
    images: dict[str, str] = {}

    async def data_url(upload_id) -> str | None:
        u = uploads.get(str(upload_id)) if upload_id else None
        if not u or u.content_type not in ("image/png", "image/jpeg", "image/webp"):
            return None
        if str(u.id) not in images:
            raw = await storage.download(u.storage_key)
            images[str(u.id)] = f"data:{u.content_type};base64,{base64.b64encode(raw).decode()}"
        return images[str(u.id)]

    from app.services.signing_service import with_defaults
    values = {}
    for f in doc.engine_fields(contract):
        person = by_role.get(f.get("roleId"))
        vals = with_defaults([f], (person.values or {}) if person else {})
        if not field_rules.is_visible(f, vals if person else {}):
            values[f["id"]] = {"hidden": True}
            continue
        v = vals.get(f["id"])
        t = f["type"]
        if t in ("SIGNATURE", "INITIALS", "PHOTO"):
            values[f["id"]] = {"image": await data_url(v)}
        elif t == "ATTACHMENT":
            ids = v if isinstance(v, list) else [v] if v else []
            names = [uploads[i].filename for i in ids if i in uploads]
            values[f["id"]] = {"text": ("Attached: " + ", ".join(names)) if names else ""}
        elif f.get("masked") and v not in (None, ""):
            values[f["id"]] = {"text": doc.MASK}  # the PDF goes to everyone; staff see the answer on the contract page
        elif t == "CHECKBOX":
            values[f["id"]] = {"checked": v is True}
        else:
            values[f["id"]] = {"text": "" if v is None else str(v)}
    ps = dict(doc.page_settings(contract))
    ps.pop("workflow", None)
    return {"doc": {"content": doc.content_for(contract, None), "page_settings": ps},
            "variables": doc.variable_values(contract, recipients), "values": values,
            "reference": contract.reference, "title": contract.title}


def _chromium() -> str | None:
    if os.environ.get("CHROMIUM_PATH"):
        return os.environ["CHROMIUM_PATH"]
    for pattern in ("~/AppData/Local/ms-playwright/chromium-*/chrome-win64/chrome.exe",
                    "~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome"):
        hits = sorted(glob.glob(os.path.expanduser(pattern)))
        if hits:
            return hits[-1]
    return None  # Playwright's own default


def _hf_template(hf: dict | None, variables: dict, footer: bool) -> str:
    """Chromium header/footer template (repeats on every printed page; pageNumber/totalPages filled in)."""
    if not hf or not hf.get("enabled"):
        return "<span></span>"

    def fill(text: str | None) -> str:
        t = html.escape(text or "")
        for k, v in variables.items():
            t = t.replace(f"[{html.escape(k)}]", html.escape(v))
        return (t.replace("{page}", '<span class="pageNumber"></span>').replace("{pages}", '<span class="totalPages"></span>'))

    right = hf.get("right") or ("Page {page} of {pages}" if footer and hf.get("pageNumbers") else "")
    typo = hf.get("typo") or {}
    size = typo.get("size") or 11
    color = typo.get("color") or "#000"
    font = typo.get("font") or "Arial"
    border = ("border-top" if footer else "border-bottom") + ":1px solid #ededed;" if hf.get("border") else ""
    return (f'<div style="width:100%;margin:0 {{mx}};font-family:\'{font}\',Arial,sans-serif;font-size:{size * 0.75}pt;'
            f'color:{color};display:flex;justify-content:space-between;gap:12px;{border}padding:4px 0;-webkit-print-color-adjust:exact;">'
            f'<span>{fill(hf.get("left"))}</span><span>{fill(hf.get("center"))}</span><span>{fill(right)}</span></div>')


async def render_pdf(contract: Contract, *, preview: bool = False) -> bytes:
    from playwright.async_api import async_playwright

    ps = doc.page_settings(contract)
    design = ps.get("design") or {}
    margins = ps.get("margins") or {"top": 20, "right": 20, "bottom": 20, "left": 20}
    recipients = await Recipient.filter(contract=contract)
    variables = doc.variable_values(contract, recipients)
    key = make_key(str(contract.id), preview)
    url = f"{settings.frontend_url.rstrip('/')}/render/{contract.id}?key={key}"
    head = _hf_template(design.get("header"), variables, False).replace("{mx}", f"{margins.get('left', 20)}mm")
    foot = _hf_template(design.get("footer"), variables, True).replace("{mx}", f"{margins.get('left', 20)}mm")
    show_hf = bool((design.get("header") or {}).get("enabled") or (design.get("footer") or {}).get("enabled"))
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=_chromium(), args=["--no-sandbox"])
        try:
            page = await browser.new_page()
            await page.goto(url, wait_until="domcontentloaded", timeout=60000)
            await page.wait_for_selector("[data-render-ready]", timeout=90000)
            await page.emulate_media(media="print")
            pdf = await page.pdf(
                prefer_css_page_size=True, print_background=True,
                display_header_footer=show_hf, header_template=head, footer_template=foot,
            )
        finally:
            await browser.close()
    return pdf


def page_size(contract: Contract) -> tuple[float, float]:
    ps = doc.page_settings(contract)
    w, h = PAGE_MM.get(ps.get("size") or "A4", PAGE_MM["A4"])
    return (h, w) if ps.get("orientation") == "landscape" else (w, h)
