"""Our own Certificate of Completion + Audit Log PDFs (replaces Documenso's).

Pure drawing code: it takes plain data (no database, no network) and returns PDF bytes,
so it can be tested and previewed on its own. Times are shown in Sydney time.
Fonts are OFL-licensed (app/assets/fonts): Cormorant Garamond for the formal headings,
Manrope / DM Sans like the app, Dancing Script for typed signatures.
"""
from __future__ import annotations

import io
import math
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import segno
from fpdf import FPDF
from fpdf.enums import XPos, YPos

SYDNEY = ZoneInfo("Australia/Sydney")
FONTS = Path(__file__).resolve().parent.parent / "assets" / "fonts"

# Certificate palette: charcoal ink + antique gold on a warm cream tint (classic certificate look).
PRIMARY = (0x8C, 0x6D, 0x34)  # antique gold — frame, seal, headings (readable on white)
INK = (0x22, 0x22, 0x22)  # charcoal
MUTED = (0x6E, 0x69, 0x60)  # warm grey
BORDER = (0xE6, 0xDE, 0xCC)
SOFT = (0xF4, 0xED, 0xDE)
PANEL = (0xFB, 0xF8, 0xF1)  # cream
GUILLOCHE = (0xF1, 0xE9, 0xD6)
AMBER = (0xB0, 0x86, 0x3C)
GREEN = (0x3E, 0x6B, 0x4F)  # muted green for "signed"
RED = (0x9B, 0x3B, 0x2F)
GREY = (0xA8, 0xA2, 0x96)
WHITE = (0xFF, 0xFF, 0xFF)

PAGE_W, PAGE_H = 210, 297  # A4 (mm)
FRAME_OUT, FRAME_IN = 7, 10.2  # double border insets
M = 20  # content margin
BOTTOM = PAGE_H - 25  # content must end above the footer


# ---------------- Data passed in ----------------
@dataclass
class Signer:
    name: str
    email: str
    role: str  # "Tenant 1", "Living High rep" …
    sent_at: datetime | None = None
    viewed_at: datetime | None = None
    signed_at: datetime | None = None
    ip: str | None = None
    device: str | None = None  # "iPhone · Safari 19"
    signature_png: bytes | None = None
    signature_kind: str = "drawn"  # drawn | typed
    signature_id: str = ""
    identity_check: str | None = None  # "Email code confirmed"
    consent_at: datetime | None = None


@dataclass
class Attachment:
    name: str
    kind: str  # "Live photo", "Attachment"
    added_by: str
    sha256: str


@dataclass
class AuditEvent:
    at: datetime
    title: str  # same words as the activity timeline
    kind: str = "info"  # created | sent | email | opened | consent | upload | signed | completed | cancelled | info
    actor: str | None = None  # "Sophia (staff)", "Jane Smith"
    details: list[str] = field(default_factory=list)


@dataclass
class CertificateData:
    reference: str  # the document ID: LH-20261130-6F2A9C (app/utils/reference.py)
    status: str  # Completed
    page_count: int
    created_at: datetime
    sent_at: datetime | None
    completed_at: datetime | None
    signers: list[Signer]
    events: list[AuditEvent]
    original_sha256: str
    signed_sha256: str
    verify_url: str
    attachments: list[Attachment] = field(default_factory=list)
    chain_sha256: str | None = None  # last hash of the event chain
    generated_at: datetime | None = None


# ---------------- Helpers ----------------
def fmt_dt(dt: datetime | None, seconds: bool = False) -> str:
    """30/11/2026 · 3:06 pm (Sydney time)."""
    if not dt:
        return "—"
    local = dt.astimezone(SYDNEY)
    t = local.strftime("%I:%M:%S %p" if seconds else "%I:%M %p").lstrip("0").lower()
    return f"{local:%d/%m/%Y} · {t}"


def tz_label(dt: datetime | None) -> str:
    return (dt or datetime.now(SYDNEY)).astimezone(SYDNEY).tzname() or "AET"


def group_hash(h: str, size: int = 8) -> str:
    return " ".join(h[i : i + size] for i in range(0, len(h), size))


def _qr_png(url: str) -> bytes:
    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="png", scale=10, border=0, dark="#222222")
    return buf.getvalue()


_EVENT_COLOURS = {
    "created": GREY, "sent": INK, "email": INK, "opened": AMBER, "consent": AMBER,
    "upload": AMBER, "signed": GREEN, "completed": GREEN, "cancelled": RED, "info": GREY,
}


class _Doc(FPDF):
    def __init__(self, data: CertificateData, kind_label: str):
        super().__init__(format="A4", unit="mm")
        self.data = data
        self.kind_label = kind_label
        self.set_margins(M, 30, M)
        self.set_auto_page_break(False)
        self.alias_nb_pages()
        for fam, style, file in [
            ("Serif", "", "CormorantGaramond-Bold.ttf"),
            ("Manrope", "", "Manrope-SemiBold.ttf"), ("Manrope", "B", "Manrope-ExtraBold.ttf"),
            ("DM", "", "DMSans-Regular.ttf"), ("DM", "B", "DMSans-Bold.ttf"), ("DMMed", "", "DMSans-Medium.ttf"),
        ]:
            self.add_font(fam, style, str(FONTS / file))
        self.set_title(f"{kind_label} – {data.reference}")
        self.set_author("Living High")
        self.set_creator("Living High Contracts")

    def multi_cell(self, *args, **kwargs):  # left-aligned by default (fpdf2 justifies)
        kwargs.setdefault("align", "L")
        return super().multi_cell(*args, **kwargs)

    # -- small drawing helpers --
    def font(self, fam: str, size: float, colour=INK, style: str = ""):
        self.set_font(fam, style, size)
        self.set_text_color(*colour)

    def text_at(self, x, y, txt, w=0, align="L"):
        self.set_xy(x, y)
        self.cell(w, 0, txt, align=align, new_x=XPos.RIGHT, new_y=YPos.TOP)

    def label(self, x, y, txt, colour=MUTED, w=0, align="L"):
        self.font("DMMed", 6.4, colour)
        self.set_char_spacing(0.7)
        self.text_at(x, y, txt.upper(), w=w, align=align)
        self.set_char_spacing(0)

    def pill(self, x, y, txt, fg, bg, size=7.2, tick: bool = False) -> float:
        self.font("DMMed", size, fg)
        pad = 3.6 if tick else 0
        w = self.get_string_width(txt) + 5 + pad
        self.set_fill_color(*bg)
        self.rect(x, y - 2.3, w, 4.6, style="F", round_corners=True, corner_radius=2.3)
        if tick:  # drawn, not a font glyph (DM Sans has no ✓)
            self.set_draw_color(*fg)
            self.set_line_width(0.45)
            self.polyline([(x + 2.4, y), (x + 3.3, y + 0.9), (x + 5.0, y - 0.9)])
        self.text_at(x + pad, y, txt, w=w - pad, align="C")
        return w

    def diamond(self, cx, cy, r, colour=PRIMARY):
        self.set_fill_color(*colour)
        self.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], style="F")

    def ornament(self, cy, width=64):
        """── ◆ ── divider under the heading."""
        cx = PAGE_W / 2
        self.set_draw_color(*PRIMARY)
        self.set_line_width(0.3)
        self.line(cx - width / 2, cy, cx - 4, cy)
        self.line(cx + 4, cy, cx + width / 2, cy)
        self.diamond(cx, cy, 1.6)
        self.diamond(cx - width / 2 - 1.6, cy, 0.7)
        self.diamond(cx + width / 2 + 1.6, cy, 0.7)

    def section(self, y, title, count: str | None = None) -> float:
        """Small-caps heading with a hairline, e.g. SIGNERS (2) ─────────."""
        self.font("DMMed", 7.6, PRIMARY)
        self.set_char_spacing(1.4)
        txt = title.upper() + (f"  {count}" if count else "")
        self.text_at(M, y, txt)
        w = self.get_string_width(txt)
        self.set_char_spacing(0)
        self.set_draw_color(*BORDER)
        self.set_line_width(0.25)
        self.line(M + w + 3, y, PAGE_W - M, y)
        return y + 6.5

    def heading(self, title: str) -> float:
        """Formal centred heading block (top of the first page). Returns the y below it."""
        cx = PAGE_W / 2
        # small-caps kicker with rules
        self.font("DMMed", 6.8, PRIMARY)
        self.set_char_spacing(2.2)
        kicker = "ELECTRONIC SIGNATURE RECORD"
        kw = self.get_string_width(kicker)
        self.text_at(cx - kw / 2, 23, kicker)
        self.set_char_spacing(0)
        self.set_draw_color(*PRIMARY)
        self.set_line_width(0.25)
        self.line(cx - kw / 2 - 16, 23, cx - kw / 2 - 4, 23)
        self.line(cx + kw / 2 + 4, 23, cx + kw / 2 + 16, 23)
        self.font("Serif", 33, INK)
        self.text_at(M, 35, title, w=PAGE_W - 2 * M, align="C")
        self.ornament(45.5)
        return 51

    # -- certificate furniture --
    def frame(self):
        """Double border with corner ornaments."""
        self.set_draw_color(*PRIMARY)
        self.set_line_width(1.1)
        self.rect(FRAME_OUT, FRAME_OUT, PAGE_W - 2 * FRAME_OUT, PAGE_H - 2 * FRAME_OUT)
        self.set_line_width(0.3)
        self.rect(FRAME_IN, FRAME_IN, PAGE_W - 2 * FRAME_IN, PAGE_H - 2 * FRAME_IN)
        mid = (FRAME_OUT + FRAME_IN) / 2
        for cx in (mid, PAGE_W - mid):
            for cy in (mid, PAGE_H - mid):
                self.set_fill_color(*WHITE)
                self.set_line_width(0.5)
                self.rect(cx - 3.4, cy - 3.4, 6.8, 6.8, style="DF")
                self.diamond(cx, cy, 2.1)
        # small diamonds at the middle of each side
        for cx, cy in ((PAGE_W / 2, mid), (PAGE_W / 2, PAGE_H - mid), (mid, PAGE_H / 2), (PAGE_W - mid, PAGE_H / 2)):
            self.set_fill_color(*WHITE)
            self.polygon([(cx, cy - 2.6), (cx + 2.6, cy), (cx, cy + 2.6), (cx - 2.6, cy)], style="F")
            self.diamond(cx, cy, 1.5)

    def guilloche(self, cx, cy, rx=74, ry=30, n=48):
        """Faint security-style rosette (like a banknote) behind the content."""
        self.set_draw_color(*GUILLOCHE)
        self.set_line_width(0.18)
        for k in range(n):
            with self.rotation(180 * k / n, cx, cy):
                self.ellipse(cx - rx, cy - ry, 2 * rx, 2 * ry)
        self.set_line_width(0.25)
        for r in (ry * 0.55, ry * 0.62):
            self.circle(x=cx, y=cy, radius=r)

    def seal(self, cx, cy, r=14.5):
        """Round 'Digitally sealed' badge with serrated edge and text around the ring."""
        pts = []
        for i in range(120):
            a = 2 * math.pi * i / 120
            rr = r + (1.3 if i % 2 == 0 else 0.2)
            pts.append((cx + rr * math.sin(a), cy - rr * math.cos(a)))
        self.set_fill_color(*PRIMARY)
        self.polygon(pts, style="F")
        self.set_fill_color(*WHITE)
        self.circle(x=cx, y=cy, radius=r - 5.4, style="F")
        self.set_draw_color(*WHITE)
        self.set_line_width(0.3)
        self.circle(x=cx, y=cy, radius=r - 0.9)
        self.set_draw_color(*PRIMARY)
        self.set_line_width(0.25)
        self.circle(x=cx, y=cy, radius=r - 6.3)
        # ring text: top arc reads clockwise, bottom arc reads left-to-right (upright), like a stamp
        self.font("DMMed", 5.6, WHITE)
        self.set_char_spacing(0)
        R = r - 3.15
        self._arc_text("DIGITALLY SEALED", cx, cy, R, top=True)
        self._arc_text("LIVING HIGH CONTRACTS", cx, cy, R - 0.45, top=False)
        for side in (-1, 1):  # separators at 9 and 3 o'clock
            self.set_fill_color(*WHITE)
            self.circle(x=cx + side * R, y=cy, radius=0.55, style="F")
        # centre: tick + VERIFIED
        self.set_draw_color(*INK)
        self.set_line_width(0.9)
        self.polyline([(cx - 2.6, cy - 1.4), (cx - 0.6, cy + 0.6), (cx + 2.9, cy - 3.0)])
        self.font("DMMed", 4.6, PRIMARY)
        self.set_char_spacing(0.5)
        self.text_at(cx - 6, cy + 3.3, "VERIFIED", w=12, align="C")
        self.set_char_spacing(0)

    def _arc_text(self, text, cx, cy, R, top: bool, track=0.35):
        widths = [self.get_string_width(ch) + track for ch in text]
        span = sum(widths) / R
        # angle measured clockwise from 12 o'clock
        phi = -span / 2 if top else math.pi + span / 2
        for ch, w in zip(text, widths):
            step = w / R
            mid = phi + step / 2 if top else phi - step / 2
            x, y = cx + R * math.sin(mid), cy - R * math.cos(mid)
            rot = -math.degrees(mid) if top else -math.degrees(mid - math.pi)
            with self.rotation(rot, x, y):
                self.text_at(x - (w - track) / 2, y, ch)
            phi = phi + step if top else phi - step

    # -- page frame (called by fpdf2 on every page) --
    def header(self):
        self.frame()
        if self.page_no() > 1:
            self.label(M, 17, self.kind_label, colour=PRIMARY)
            self.font("DM", 7.6, MUTED)
            self.text_at(M, 17, f"Document ID  {self.data.reference}", w=PAGE_W - 2 * M, align="R")

    def footer(self):
        y = PAGE_H - 22
        self.set_draw_color(*BORDER)
        self.set_line_width(0.25)
        self.line(M, y, PAGE_W - M, y)
        self.font("DM", 6.5, MUTED)
        tz = tz_label(self.data.completed_at)
        self.set_xy(M, y + 2)
        self.multi_cell(
            130, 3.2,
            "Signed electronically under the Electronic Transactions Act 1999 (Cth). "
            f"All times are Sydney time ({tz}). Verify this document at {self.data.verify_url}",
        )
        self.text_at(PAGE_W - M - 40, y + 3.6, f"Page {self.page_no()} of {{nb}}", w=40, align="R")
        self.font("DMMed", 6.5, INK)
        self.text_at(PAGE_W - M - 40, y + 7, "Living High Contracts", w=40, align="R")


def _new_page(pdf: _Doc) -> float:
    pdf.add_page()
    return 25


# ---------------- Certificate ----------------
def build_certificate(data: CertificateData) -> bytes:
    pdf = _Doc(data, "Certificate of completion")
    pdf.add_page()
    pdf.guilloche(PAGE_W / 2, 150)
    y = pdf.heading("Certificate of Completion")

    # Statement
    completed = data.status.lower() == "completed"
    n = len(data.signers)
    statement = (
        "This certifies that the document identified below was signed electronically by every signer listed. "
        "Each step was recorded with its time, IP address and device."
        if completed else
        f"This record shows the signing progress of the document identified below ({n} signer{'s' if n != 1 else ''})."
    )
    pdf.font("DM", 8.6, MUTED)
    pdf.set_xy(M + 15, y)
    pdf.multi_cell(PAGE_W - 2 * M - 30, 4.3, statement, align="C")
    y = pdf.get_y() + 5

    # Details panel with the seal on the right
    panel_h = 42
    pdf.set_fill_color(*PANEL)
    pdf.set_draw_color(*BORDER)
    pdf.set_line_width(0.3)
    pdf.rect(M, y, PAGE_W - 2 * M, panel_h, style="DF", round_corners=True, corner_radius=2.5)
    left = M + 6
    inner_w = PAGE_W - 2 * M - 46  # room for the seal
    pdf.label(left, y + 6.5, "Document ID")
    pdf.font("Manrope", 14, INK)
    pdf.set_char_spacing(0.8)
    pdf.text_at(left, y + 12.2, data.reference)
    pdf.set_char_spacing(0)
    col_w = inner_w / 3
    grid = [
        [("Status", data.status), ("Signers", str(n))],
        [("Created", fmt_dt(data.created_at)), ("Pages", f"{data.page_count} + certificate")],
        [("Sent", fmt_dt(data.sent_at)), ("Completed", fmt_dt(data.completed_at))],
    ]
    for i, col in enumerate(grid):
        cx = left + i * col_w
        for j, (k, v) in enumerate(col):
            ry = y + 20 + j * 10
            pdf.label(cx, ry, k)
            pdf.font("DMMed", 8.8, INK)
            pdf.text_at(cx, ry + 4.3, v)
    pdf.seal(PAGE_W - M - 22, y + panel_h / 2)
    y += panel_h + 8

    # Signers
    y = pdf.section(y, "Signers", f"({n})")
    for s in data.signers:
        card_h = 38
        if y + card_h > BOTTOM:
            y = _new_page(pdf)
        _signer_card(pdf, s, y, card_h)
        y += card_h + 3.5

    # Attachments (photos / files) — stored separately; fingerprints prove which files were given.
    if data.attachments:
        if y + 10 + 5.6 * len(data.attachments) > BOTTOM:
            y = _new_page(pdf)
        y = pdf.section(y + 2.5, "Photos & attachments", f"({len(data.attachments)})")
        for a in data.attachments:
            pdf.font("DMMed", 8.2, INK)
            pdf.text_at(M, y, a.name)
            pdf.font("DM", 7.4, MUTED)
            pdf.text_at(M + 58, y, f"{a.kind} · added by {a.added_by}")
            pdf.set_font("Courier", "", 6.8)
            pdf.text_at(M + 116, y, a.sha256[:16] + "..." + a.sha256[-8:])
            y += 5.6

    # Fingerprints + QR
    if y + 32 > BOTTOM:
        y = _new_page(pdf)
    y = pdf.section(y + 2.5, "Document fingerprint", "(SHA-256)")
    qr = 21
    qx = PAGE_W - M - qr
    for k, v in [("Original", data.original_sha256), ("Signed pages", data.signed_sha256)]:
        pdf.label(M, y, k)
        pdf.set_font("Courier", "", 7)
        pdf.set_text_color(*INK)
        pdf.text_at(M + 24, y + 0.2, group_hash(v))
        y += 5.4
    pdf.font("DM", 6.6, MUTED)
    pdf.set_xy(M, y + 0.4)
    pdf.multi_cell(
        qx - M - 8, 3.2,
        "Fingerprints of the original agreement and of the signed pages. The whole signed PDF carries a digital seal, "
        "so any change after signing shows as invalid in PDF readers. The full record is in the Audit Log.",
    )
    qy = y - 10.8
    pdf.image(io.BytesIO(_qr_png(data.verify_url)), x=qx, y=qy, w=qr, h=qr)
    pdf.label(qx - 4, qy + qr + 2.6, "Scan to verify", w=qr + 8, align="C")
    return bytes(pdf.output())


def _signer_card(pdf: _Doc, s: Signer, y: float, h: float) -> None:
    x0, w = M, PAGE_W - 2 * M
    pdf.set_fill_color(*WHITE)
    pdf.set_draw_color(*BORDER)
    pdf.set_line_width(0.3)
    pdf.rect(x0, y, w, h, style="DF", round_corners=True, corner_radius=2.5)
    pdf.set_fill_color(*(GREEN if s.signed_at else GREY))
    pdf.rect(x0, y + 4, 0.9, h - 8, style="F")

    # Who
    lx = x0 + 6
    pdf.font("Manrope", 10.5, INK)
    pdf.set_xy(lx, y + 5.5)
    pdf.multi_cell(46, 4.6, s.name)
    pdf.font("DM", 7.6, MUTED)
    pdf.set_xy(lx, pdf.get_y() + 0.5)
    pdf.multi_cell(48, 3.5, s.email)
    pdf.pill(lx, pdf.get_y() + 4, s.role, PRIMARY, SOFT, size=6.6)

    # Signature
    sx, sw, sh = x0 + 56, 60, 22
    sy = y + 4
    pdf.set_fill_color(*PANEL)
    pdf.rect(sx, sy, sw, sh, style="F", round_corners=True, corner_radius=2)
    if s.signature_png:
        pdf.image(io.BytesIO(s.signature_png), x=sx + 4, y=sy + 1.5, w=sw - 8, h=sh - 6, keep_aspect_ratio=True)
    pdf.set_draw_color(*GREY)
    pdf.set_line_width(0.2)
    pdf.line(sx + 5, sy + sh - 4.2, sx + sw - 5, sy + sh - 4.2)
    pdf.font("DM", 6.2, MUTED)
    kind = "Drawn signature" if s.signature_kind == "drawn" else "Typed signature"
    pdf.text_at(sx, sy + sh + 3, kind, w=sw, align="C")
    if s.signature_id:
        pdf.set_font("Courier", "", 6)
        pdf.text_at(sx, sy + sh + 6.2, f"ID {s.signature_id}", w=sw, align="C")

    # Details
    rx = x0 + 122
    rows = [
        ("Sent", fmt_dt(s.sent_at)),
        ("Viewed", fmt_dt(s.viewed_at)),
        ("Signed", fmt_dt(s.signed_at)),
        ("IP address", s.ip or "—"),
        ("Device", s.device or "—"),
        ("Identity", s.identity_check or "Email link"),
        ("Consent", "Agreed to e-sign" if s.consent_at else "—"),
    ]
    for i, (k, v) in enumerate(rows):
        ry = y + 5.5 + i * 4.5
        pdf.font("DM", 6.6, MUTED)
        pdf.text_at(rx, ry, k)
        pdf.font("DMMed", 6.9, INK)
        pdf.text_at(rx + 14, ry, v)


# ---------------- Audit log ----------------
def build_audit_log(data: CertificateData) -> bytes:
    pdf = _Doc(data, "Audit log")
    pdf.add_page()
    y = pdf.heading("Audit Log")

    # Summary panel
    panel_h = 28
    pdf.set_fill_color(*PANEL)
    pdf.set_draw_color(*BORDER)
    pdf.set_line_width(0.3)
    pdf.rect(M, y, PAGE_W - 2 * M, panel_h, style="DF", round_corners=True, corner_radius=2.5)
    left = M + 6
    pdf.label(left, y + 6.5, "Document ID")
    pdf.font("Manrope", 14, INK)
    pdf.set_char_spacing(0.8)
    pdf.text_at(left, y + 12.2, data.reference)
    pdf.set_char_spacing(0)
    items = [
        ("Status", data.status), ("Events", str(len(data.events))),
        ("Generated", fmt_dt(data.generated_at or data.completed_at)),
    ]
    col_w = (PAGE_W - 2 * M - 12) / 3
    for i, (k, v) in enumerate(items):
        pdf.label(left + i * col_w, y + 19, k)
        pdf.font("DMMed", 8.6, INK)
        pdf.text_at(left + i * col_w, y + 23.2, v)
    y += panel_h + 6
    y = pdf.section(y, "Activity", f"({len(data.events)})") + 1.5

    # Timeline table: time | ● event | details — same steps and words as the activity timeline.
    dot_x, ev_x = M + 36, M + 42
    ev_w = 62
    det_x = ev_x + ev_w + 4
    det_w = PAGE_W - M - det_x
    events = sorted(data.events, key=lambda e: e.at)
    for idx, e in enumerate(events):
        pdf.font("DM", 7.2, MUTED)
        det_lines = []
        for d in e.details:
            det_lines += pdf.multi_cell(det_w, 3.5, d, dry_run=True, output="LINES")
        pdf.font("DMMed", 8.6, INK)
        title_lines = pdf.multi_cell(ev_w, 4.1, e.title, dry_run=True, output="LINES")
        row_h = max(8.6, 4.1 * len(title_lines) + (3.5 if e.actor else 0) + 1.4, 3.5 * len(det_lines) + 2)

        if y + row_h > BOTTOM:
            y = _new_page(pdf) + 2
        colour = _EVENT_COLOURS.get(e.kind, GREY)
        if idx < len(events) - 1:
            pdf.set_draw_color(*BORDER)
            pdf.set_line_width(0.5)
            pdf.line(dot_x, y + 1.2, dot_x, y + row_h + 1)
        pdf.set_fill_color(*WHITE)
        pdf.set_draw_color(*colour)
        pdf.set_line_width(0.6)
        style = "DF" if e.kind not in ("completed", "signed") else "F"
        if style == "F":
            pdf.set_fill_color(*colour)
        pdf.circle(x=dot_x, y=y + 1.1, radius=1.35, style=style)

        local = e.at.astimezone(SYDNEY)
        pdf.font("DMMed", 7.8, INK)
        pdf.text_at(M, y + 1.1, f"{local:%d/%m/%Y}")
        pdf.font("DM", 7.2, MUTED)
        pdf.text_at(M, y + 4.9, local.strftime("%I:%M:%S %p").lstrip("0").lower())

        pdf.font("DMMed", 8.6, INK)
        pdf.set_xy(ev_x, y - 1)
        pdf.multi_cell(ev_w, 4.1, e.title)
        if e.actor:
            pdf.font("DM", 7.2, MUTED)
            pdf.set_xy(ev_x, pdf.get_y() + 0.3)
            pdf.multi_cell(ev_w, 3.5, e.actor)

        pdf.font("DM", 7.2, MUTED)
        pdf.set_xy(det_x, y - 0.7)
        for d in e.details:
            pdf.set_x(det_x)
            pdf.multi_cell(det_w, 3.5, d)
        y += row_h

    # Integrity
    if y + 28 > BOTTOM:
        y = _new_page(pdf)
    y = pdf.section(y + 3, "Integrity")
    rows = [("Original", data.original_sha256), ("Signed pages", data.signed_sha256)]
    if data.chain_sha256:
        rows.append(("Event chain", data.chain_sha256))
    for k, v in rows:
        pdf.label(M, y, k)
        pdf.set_font("Courier", "", 7.4)
        pdf.set_text_color(*INK)
        pdf.text_at(M + 24, y + 0.2, group_hash(v))
        y += 5.4
    pdf.font("DM", 6.8, MUTED)
    pdf.set_xy(M, y + 0.4)
    pdf.multi_cell(
        PAGE_W - 2 * M, 3.3,
        "Every event is linked to the one before it by a SHA-256 hash, so a changed or deleted event breaks the chain. "
        "This log is append-only.",
    )
    return bytes(pdf.output())
