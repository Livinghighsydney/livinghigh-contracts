"""Draw signers' answers onto the agreement PDF (replaces Documenso's field rendering).

Pure: template PDF bytes + [(field, value)] → filled PDF bytes. Field positions are 0–100 % of
the page (same as the editor). Values:
  text boxes → str · tick box → bool · checkbox list → list[str] · radio/dropdown → str
  signature / initials / live photo → image bytes (PNG/JPEG) · attachment → str ("Attached: id.pdf")
Uses pypdf (merge) + fpdf2 (drawing). Never PyMuPDF (AGPL).
"""
from __future__ import annotations

import io
from pathlib import Path

from fpdf import FPDF
from pypdf import PdfReader, PdfWriter, Transformation

FONT = Path(__file__).resolve().parent.parent / "assets" / "fonts" / "DMSans-Regular.ttf"
INK = (0x14, 0x14, 0x1E)
SIG_INK = (0x16, 0x26, 0x52)


def _new_overlay() -> FPDF:
    pdf = FPDF(unit="pt")
    pdf.set_auto_page_break(False)
    pdf.set_margins(0, 0, 0)
    pdf.add_font("Body", "", str(FONT))
    pdf.c_margin = 0
    return pdf


def _box(f: dict, w: float, h: float) -> tuple[float, float, float, float]:
    return (f["positionX"] / 100 * w, f["positionY"] / 100 * h, f["width"] / 100 * w, f["height"] / 100 * h)


def _fit_size(pdf: FPDF, text: str, bw: float, bh: float, wanted: float | None) -> float:
    size = float(wanted) if wanted else max(6.0, min(11.0, bh * 0.62))
    pdf.set_font("Body", "", size)
    while size > 5.5 and pdf.get_string_width(text) > bw - 2:
        size -= 0.5
        pdf.set_font("Body", "", size)
    return size


def _text(pdf: FPDF, f: dict, text: str, x: float, y: float, bw: float, bh: float) -> None:
    text = text.replace("\r", "")
    if not text:
        return
    pdf.set_text_color(*INK)
    wanted = f.get("fontSize")
    size = float(wanted) if wanted else max(6.0, min(11.0, bh * 0.62))
    pdf.set_font("Body", "", size)
    one_line = "\n" not in text and pdf.get_string_width(text) <= bw - 2
    if not one_line and bh < size * 2.4:  # short box: shrink to one line
        size = _fit_size(pdf, text.replace("\n", " "), bw, bh, wanted)
        text, one_line = text.replace("\n", " "), True
    align = {"center": "C", "right": "R"}.get(f.get("textAlign") or "", "L")
    if one_line:
        tw = pdf.get_string_width(text)
        tx = x + 1 if align == "L" else x + (bw - tw) / 2 if align == "C" else x + bw - tw - 1
        pdf.text(tx, y + bh / 2 + size * 0.35, text)
        return
    pdf.set_xy(x + 1, y + 1)
    pdf.multi_cell(bw - 2, size * 1.2, text, align=align)


def _tick(pdf: FPDF, x: float, y: float, s: float) -> None:
    pdf.set_draw_color(*INK)
    pdf.set_line_width(max(0.8, s * 0.12))
    pdf.polyline([(x + s * 0.18, y + s * 0.55), (x + s * 0.42, y + s * 0.78), (x + s * 0.84, y + s * 0.22)])


def _image(pdf: FPDF, data: bytes, x: float, y: float, bw: float, bh: float) -> None:
    pdf.image(io.BytesIO(data), x=x + 1, y=y + 1, w=bw - 2, h=bh - 2, keep_aspect_ratio=True)


def _choices(pdf: FPDF, f: dict, chosen: list[str], x: float, y: float, bw: float, bh: float, round_: bool) -> None:
    from app.services.template_service import choice_font_size

    options = [o for o in (f.get("options") or []) if o.strip()]
    if not options:
        return
    fs = float(choice_font_size(f) or 10)
    s = max(6.0, min(fs, 14.0))  # mark size
    ts = max(6.0, min(fs, 11.0))  # label size
    pdf.set_font("Body", "", ts)
    pdf.set_draw_color(*INK)
    pdf.set_text_color(*INK)
    across = f.get("direction") == "horizontal"
    row = max(s, ts) + 4
    # one row (in a row) → centre it vertically in the box; stacked → start at the top
    cx, cy = x + 2, (y + (bh - s) / 2) if across else y + 2
    for opt in options:
        pdf.set_line_width(0.6)
        if round_:
            pdf.circle(x=cx + s / 2, y=cy + s / 2, radius=s / 2)
            if opt in chosen:
                pdf.set_fill_color(*INK)
                pdf.circle(x=cx + s / 2, y=cy + s / 2, radius=s * 0.25, style="F")
        else:
            pdf.rect(cx, cy, s, s)
            if opt in chosen:
                _tick(pdf, cx, cy, s)
        pdf.text(cx + s + 3, cy + s / 2 + ts * 0.35, opt)
        if across:
            cx += s + 3 + pdf.get_string_width(opt) + 10
        else:
            cy += row
        if cy > y + bh or cx > x + bw:
            break


def draw_field(pdf: FPDF, f: dict, value, pw: float, ph: float) -> None:
    x, y, bw, bh = _box(f, pw, ph)
    if f.get("whiteout"):  # cover whatever the PDF prints under this box
        pdf.set_fill_color(255, 255, 255)
        pdf.rect(x, y, bw, bh, style="F")
    if value is None or value == "" or value == []:
        return
    t = f["type"]
    if isinstance(value, (bytes, bytearray)):
        _image(pdf, bytes(value), x, y, bw, bh)
    elif t == "CHECKBOX" and f.get("tickOnly"):
        if value is True:
            s = min(bw, bh)
            _tick(pdf, x + (bh - s) / 2 if f.get("showText") else x + (bw - s) / 2, y + (bh - s) / 2, s)
        from app.services.template_service import tick_text
        label = tick_text(f)
        if label:
            s = min(bw, bh)
            pdf.set_text_color(*INK)
            size = max(6.0, min(10.0, bh * 0.6))
            pdf.set_font("Body", "", size)
            pdf.text(x + s + 3, y + bh / 2 + size * 0.35, label)
    elif t == "CHECKBOX":
        _choices(pdf, f, value if isinstance(value, list) else [value], x, y, bw, bh, round_=False)
    elif t == "RADIO":
        _choices(pdf, f, [value], x, y, bw, bh, round_=True)
    else:
        _text(pdf, f, str(value), x, y, bw, bh)


def fill(pdf_bytes: bytes, items: list[tuple[dict, object]]) -> bytes:
    """Return a new PDF with every value drawn in its box."""
    reader = PdfReader(io.BytesIO(pdf_bytes))
    writer = PdfWriter(clone_from=reader)
    by_page: dict[int, list[tuple[dict, object]]] = {}
    for f, v in items:
        by_page.setdefault(int(f.get("page", 1)), []).append((f, v))
    for page_no, page in enumerate(writer.pages, start=1):
        todo = by_page.get(page_no)
        if not todo:
            continue
        box = page.mediabox
        pw, ph = float(box.width), float(box.height)
        overlay = _new_overlay()
        overlay.add_page(format=(pw, ph))
        for f, v in todo:
            draw_field(overlay, f, v, pw, ph)
        over_page = PdfReader(io.BytesIO(bytes(overlay.output()))).pages[0]
        page.merge_transformed_page(over_page, Transformation().translate(float(box.left), float(box.bottom)))
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def additional_tenant_page(reference: str, slot: int, name: str, rows: list[tuple[str, object]],
                           signature: bytes | None, signed_on: str) -> bytes:
    """Schedule page for Tenant 2, 3 … — the template has printed space for one tenant only.
    rows: (question, answer) where answer is text, or image bytes (live photo)."""
    pdf = FPDF(format="A4", unit="mm")
    pdf.set_auto_page_break(True, margin=20)
    pdf.add_font("Body", "", str(FONT))
    pdf.add_font("Body", "B", str(FONT.with_name("DMSans-Bold.ttf")))
    pdf.add_page()
    pdf.set_text_color(*INK)
    pdf.set_font("Body", "B", 15)
    pdf.cell(0, 9, f"Schedule – Additional Tenant (Tenant {slot})", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Body", "", 9)
    pdf.set_text_color(0x6E, 0x69, 0x60)
    pdf.cell(0, 6, f"Forms part of agreement {reference}. Completed electronically by the tenant named below.",
             new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    pdf.set_draw_color(0xE6, 0xDE, 0xCC)
    for question, answer in [("Full name", name), *rows]:
        if pdf.get_y() > 250:
            pdf.add_page()
        y0 = pdf.get_y()
        pdf.set_text_color(0x6E, 0x69, 0x60)
        pdf.set_font("Body", "", 8.5)
        pdf.multi_cell(70, 5, question)
        y1 = pdf.get_y()
        pdf.set_xy(pdf.l_margin + 74, y0)
        pdf.set_text_color(*INK)
        pdf.set_font("Body", "", 10)
        if isinstance(answer, (bytes, bytearray)):
            pdf.image(io.BytesIO(bytes(answer)), x=pdf.l_margin + 74, y=y0, h=35, keep_aspect_ratio=True)
            y2 = y0 + 37
        else:
            pdf.multi_cell(0, 5, str(answer) if answer not in (None, "") else "—")
            y2 = pdf.get_y()
        pdf.set_y(max(y1, y2) + 2)
        pdf.line(pdf.l_margin, pdf.get_y(), 210 - pdf.r_margin, pdf.get_y())
        pdf.ln(2)
    pdf.ln(4)
    if pdf.get_y() > 240:
        pdf.add_page()
    y = pdf.get_y()
    pdf.set_font("Body", "", 8.5)
    pdf.set_text_color(0x6E, 0x69, 0x60)
    pdf.text(pdf.l_margin, y + 3, "Signature")
    if signature:
        pdf.image(io.BytesIO(signature), x=pdf.l_margin, y=y + 5, w=70, h=24, keep_aspect_ratio=True)
    pdf.line(pdf.l_margin, y + 31, pdf.l_margin + 75, y + 31)
    pdf.text(pdf.l_margin + 95, y + 3, "Date signed")
    pdf.set_text_color(*INK)
    pdf.set_font("Body", "", 10)
    pdf.text(pdf.l_margin + 95, y + 28, signed_on)
    pdf.line(pdf.l_margin + 95, y + 31, pdf.l_margin + 140, y + 31)
    return bytes(pdf.output())


def append(pdf_bytes: bytes, *extra: bytes) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(pdf_bytes)))
    for e in extra:
        writer.append(PdfReader(io.BytesIO(e)))
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def page_count(pdf_bytes: bytes) -> int:
    return len(PdfReader(io.BytesIO(pdf_bytes)).pages)
