"""PandaDoc → Living High editor template converter (ROADMAP 14.10).

Input:  one template folder of the PandaDoc backup (docs/pandadoc_backup/templates/<id>/):
        details.json (template: roles, fields, tokens, pricing) + doc/document.docx (PandaDoc's own export of a
        document made from the template — exact text, fonts, sizes, colours, tables, pictures, page size).
Output: {"page_settings": …, "content": TipTap JSON, "assets": [picture files], "warnings": […]}

Rules (PandaDoc's export format, checked on real templates):
- an empty paragraph with spacing line=240 and no style = the gap between two PandaDoc blocks → new block
- <w:sectPr> inside a paragraph = end of a PandaDoc page → page break
- sizes are half-points; PandaDoc works in px → px = half-points × 2/3 (23 → 15, 72 → 48)
- "atLeast" line spacing in twips → line-height = (twips / 15) px ÷ font px  (338 for 15 px = 1.5)
- tables with style PDPricingTableMain* = pricing table (data from details.json "pricing"); the following
  PDPricingTableTotal table is its total line (drawn by our pricing block, so skipped)
- values of variables (document tokens) are turned back into [Variable] chips, so no tenant data is kept
"""
from __future__ import annotations

import json
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
WP = "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}"
EMU_PER_PX = 9525
DEFAULT_LINE = 1.5
NATURAL_LINE = 1.149  # Arial ascent + descent


def px_from_hp(hp: float) -> float:
    v = hp * 2 / 3
    return round(v) if abs(v - round(v)) < 0.34 else round(v, 1)


def fmt_px(v: float) -> str:
    return f"{int(v) if float(v).is_integer() else v}px"


def wval(el, tag, attr="val"):
    if el is None:
        return None
    x = el.find(W + tag)
    return None if x is None else x.get(W + attr)


def on(el, tag):
    """w:b / w:i style toggles: present and not false."""
    if el is None:
        return None
    x = el.find(W + tag)
    if x is None:
        return None
    return x.get(W + "val") not in ("false", "0", "none")


class Converter:
    def __init__(self, folder: Path):
        self.folder = Path(folder)
        self.details = json.loads((self.folder / "details.json").read_text(encoding="utf-8"))
        doc_details = self.folder / "doc" / "details.json"
        self.doc_details = json.loads(doc_details.read_text(encoding="utf-8")) if doc_details.exists() else {}
        self.zip = zipfile.ZipFile(self.folder / "doc" / "document.docx")
        self.rels = self._rels()
        self.styles = self._styles()
        self.numbering = self._numbering()
        self.assets: list[dict] = []
        self.warnings: list[str] = []
        self.base_px = 15.0
        self.base_font = "Arial"
        self.page: dict = {}
        self.pricing = list(((self.details.get("pricing") or {}).get("tables")) or [])
        self.tokens = self._token_values()

    # ------------------------------------------------------------------ package parts
    def _xml(self, name):
        return ET.fromstring(self.zip.read(name))

    def _rels(self):
        out = {}
        try:
            for r in self._xml("word/_rels/document.xml.rels"):
                out[r.get("Id")] = (r.get("Target"), r.get("TargetMode"))
        except KeyError:
            pass
        return out

    def _styles(self):
        out = {}
        try:
            root = self._xml("word/styles.xml")
        except KeyError:
            return out
        for st in root.findall(W + "style"):
            out[st.get(W + "styleId")] = st
        return out

    def _numbering(self):
        fmts = {}
        try:
            root = self._xml("word/numbering.xml")
        except KeyError:
            return fmts
        abstract = {}
        for an in root.findall(W + "abstractNum"):
            lv = {}
            for l in an.findall(W + "lvl"):
                lv[l.get(W + "ilvl")] = wval(l, "numFmt") or "bullet"
            abstract[an.get(W + "abstractNumId")] = lv
        for n in root.findall(W + "num"):
            fmts[n.get(W + "numId")] = abstract.get(wval(n, "abstractNumId"), {})
        return fmts

    def _token_values(self):
        """Document variable values → variable name (longest first), to turn tenant data back into chips."""
        out = []
        for t in self.doc_details.get("tokens") or []:
            v = str(t.get("value") or "").strip()
            if len(v) >= 2 and t.get("name"):
                out.append((v, t["name"]))
        return sorted(out, key=lambda x: -len(x[0]))

    # ------------------------------------------------------------------ style helpers
    def style_rpr(self, style_id):
        st = self.styles.get(style_id or "")
        return None if st is None else st.find(W + "rPr")

    def style_ppr(self, style_id):
        st = self.styles.get(style_id or "")
        return None if st is None else st.find(W + "pPr")

    def run_props(self, rpr, base_rpr):
        def pick(fn, tag):
            v = fn(rpr, tag)
            return v if v is not None else fn(base_rpr, tag)

        p = {
            "bold": pick(on, "b"),
            "italic": pick(on, "i"),
            "strike": pick(on, "strike"),
        }
        u = wval(rpr, "u") if rpr is not None and rpr.find(W + "u") is not None else wval(base_rpr, "u")
        p["underline"] = u not in (None, "none", "false")
        sz = wval(rpr, "sz") or wval(base_rpr, "sz")
        p["size"] = px_from_hp(float(sz)) if sz else None
        col = wval(rpr, "color") or wval(base_rpr, "color")
        p["color"] = ("#" + col.lstrip("#").lower()) if col and col.lower() not in ("auto",) else None
        fonts = (rpr.find(W + "rFonts") if rpr is not None else None)
        if fonts is None and base_rpr is not None:
            fonts = base_rpr.find(W + "rFonts")
        p["font"] = fonts.get(W + "ascii") if fonts is not None else None
        hl = wval(rpr, "highlight")
        shd = rpr.find(W + "shd") if rpr is not None else None
        fill = shd.get(W + "fill") if shd is not None else None
        fill = fill.lstrip("#").lower() if fill else None
        p["highlight"] = ("#" + fill) if fill and fill not in ("auto", "ffffff") else (hl if hl and hl != "none" else None)
        return p

    def marks(self, p, link=None):
        m = []
        if p.get("bold"):
            m.append({"type": "bold"})
        if p.get("italic"):
            m.append({"type": "italic"})
        if p.get("underline"):
            m.append({"type": "underline"})
        if p.get("strike"):
            m.append({"type": "strike"})
        ts = {}
        if p.get("size") and abs(p["size"] - self.base_px) > 0.2:
            ts["fontSize"] = fmt_px(p["size"])
        if p.get("font") and p["font"] != self.base_font:
            ts["fontFamily"] = p["font"]
        if p.get("color") and p["color"] not in ("#000000",):
            ts["color"] = p["color"]
        if ts:
            m.append({"type": "textStyle", "attrs": ts})
        if p.get("highlight"):
            m.append({"type": "highlight", "attrs": {"color": p["highlight"]}})
        if link:
            m.append({"type": "link", "attrs": {"href": link, "target": "_blank"}})
        return m

    # ------------------------------------------------------------------ inline content
    def text_nodes(self, text, marks):
        """Split a text run on variable values → text + variable chips."""
        if not text:
            return []
        out = [("t", text)]
        for value, name in self.tokens:
            nxt = []
            for kind, s in out:
                if kind != "t" or value not in s:
                    nxt.append((kind, s))
                    continue
                parts = s.split(value)
                for i, part in enumerate(parts):
                    if part:
                        nxt.append(("t", part))
                    if i < len(parts) - 1:
                        nxt.append(("v", name))
            out = nxt
        nodes = []
        for kind, s in out:
            if kind == "t":
                n = {"type": "text", "text": s}
                if marks:
                    n["marks"] = marks
                nodes.append(n)
            else:
                nodes.append({"type": "variable", "attrs": {"name": s}})
        return nodes

    def inline(self, p_el, base_rpr):
        nodes, max_px = [], 0.0

        def run(r, link=None):
            nonlocal max_px
            rpr = r.find(W + "rPr")
            props = self.run_props(rpr, base_rpr)
            size = props.get("size") or self.base_px
            max_px = max(max_px, size)  # PandaDoc's line spacing is relative to the biggest run, even an empty one
            mk = self.marks(props, link)
            buf = ""
            for ch in r:
                tag = ch.tag
                if tag == W + "t":
                    buf += ch.text or ""
                elif tag == W + "tab":
                    buf += "    "
                elif tag == W + "br":
                    if buf:
                        nodes.extend(self.text_nodes(buf, mk))
                        buf = ""
                    if ch.get(W + "type") == "page":
                        nodes.append({"type": "__pagebreak__"})
                    else:
                        nodes.append({"type": "hardBreak"})
                elif tag == W + "drawing":
                    if buf:
                        nodes.extend(self.text_nodes(buf, mk))
                        buf = ""
                    img = self.picture(ch)
                    if img:
                        nodes.append(img)
            if buf:
                if buf.strip() or size:
                    max_px = max(max_px, size)
                nodes.extend(self.text_nodes(buf.replace("​", ""), mk))

        for ch in p_el:
            if ch.tag == W + "r":
                run(ch)
            elif ch.tag == W + "hyperlink":
                target = self.rels.get(ch.get(R + "id") or "", (None, None))[0]
                href = target if target and target.startswith(("http", "mailto:")) else None
                for r in ch.findall(W + "r"):
                    run(r, href)
        return [n for n in nodes if not (n["type"] == "text" and n["text"] == "")], max_px

    def picture(self, drawing):
        blip = drawing.find(f".//{A}blip")
        ext = drawing.find(f".//{WP}extent")
        if blip is None:
            return None
        target = self.rels.get(blip.get(R + "embed") or "", (None, None))[0]
        if not target:
            return None
        name = "word/" + target if not target.startswith("word/") else target
        try:
            data = self.zip.read(name)
        except KeyError:
            self.warnings.append(f"picture {target} missing")
            return None
        key = f"asset:{len(self.assets)}"
        w = round(int(ext.get("cx")) / EMU_PER_PX) if ext is not None else None
        h = round(int(ext.get("cy")) / EMU_PER_PX) if ext is not None else None
        self.assets.append({"key": key, "name": Path(target).name, "data": data, "width": w, "height": h})
        attrs = {"src": key}
        if w:
            attrs["width"] = w
        if h:
            attrs["height"] = h
        return {"type": "image", "attrs": attrs}

    # ------------------------------------------------------------------ paragraphs
    def is_spacer(self, p_el):
        ppr = p_el.find(W + "pPr")
        if ppr is None or ppr.find(W + "pStyle") is not None:
            return False
        sp = ppr.find(W + "spacing")
        has_text = any((t.text or "").strip() for t in p_el.iter(W + "t")) or p_el.find(f".//{W}drawing") is not None
        return sp is not None and sp.get(W + "line") == "240" and not has_text

    def paragraph(self, p_el):
        ppr = p_el.find(W + "pPr")
        style = wval(ppr, "pStyle")
        sppr = self.style_ppr(style)
        base_rpr = self.style_rpr(style)
        content, max_px = self.inline(p_el, base_rpr)
        attrs = {}
        jc = wval(ppr, "jc") or wval(sppr, "jc")
        if jc in ("center", "right", "both", "justify"):
            attrs["textAlign"] = {"both": "justify"}.get(jc, jc)
        sp = (ppr.find(W + "spacing") if ppr is not None else None)
        ssp = sppr.find(W + "spacing") if sppr is not None else None
        line = (sp.get(W + "line") if sp is not None else None) or (ssp.get(W + "line") if ssp is not None else None)
        rule = (sp.get(W + "lineRule") if sp is not None else None) or (ssp.get(W + "lineRule") if ssp is not None else None)
        font_px = max_px or self.base_px
        has_text = any((n.get("type") == "text" and n["text"].strip()) or n.get("type") in ("image", "variable") for n in content)
        if p_el.find(f".//{W}t") is None and p_el.find(f".//{W}drawing") is None:
            line = None  # no text at all → PandaDoc draws a normal empty line (1.5 × base size)
        if not has_text:
            # Only spaces: PandaDoc keeps its line spacing factor but at the normal font size (no big empty lines).
            content = [n for n in content if n.get("type") in ("hardBreak", "__pagebreak__")]
        if line and rule in ("atLeast", "exact"):
            lh = (int(line) / 15) / font_px
            if rule == "atLeast":
                lh = max(lh, NATURAL_LINE)  # "at least": never tighter than the font's own line (Arial ≈ 1.15)
            lh = round(lh, 3)
            if abs(lh - DEFAULT_LINE) > 0.04:
                attrs["lineHeight"] = str(lh)
        elif line and rule in (None, "auto") and int(line) != 240:
            attrs["lineHeight"] = str(round(int(line) / 240 * 1.15, 2))
        for k, name in (("before", "spaceBefore"), ("after", "spaceAfter")):
            v = (sp.get(W + k) if sp is not None else None)
            if v is None and ssp is not None:
                v = ssp.get(W + k)
            if v and int(v) > 0:
                attrs[name] = round(int(v) / 15, 1)
        ind = ppr.find(W + "ind") if ppr is not None else None
        if ind is not None:
            for k, name in (("left", "indentLeft"), ("right", "indentRight"), ("firstLine", "indentFirst"), ("hanging", "indentHanging")):
                v = ind.get(W + k)
                if v and int(v) != 0:
                    attrs[name] = round(int(v) / 15, 1)
        shd = ppr.find(W + "shd") if ppr is not None else None
        fill = (shd.get(W + "fill") or "").lstrip("#").lower() if shd is not None else ""
        if fill and fill not in ("auto", "ffffff"):
            attrs["background"] = "#" + fill
        node = {"type": "paragraph"}
        if attrs:
            node["attrs"] = attrs
        page_break_inside = any(n["type"] == "__pagebreak__" for n in content)
        content = [n for n in content if n["type"] != "__pagebreak__"]
        if content:
            node["content"] = content
        num = ppr.find(W + "numPr") if ppr is not None else None
        list_info = None
        if num is not None:
            num_id, lvl = wval(num, "numId"), wval(num, "ilvl") or "0"
            fmt = self.numbering.get(num_id, {}).get(lvl, "bullet")
            list_info = ("bulletList" if fmt in ("bullet", "none") else "orderedList", num_id, int(lvl))
        sect = ppr is not None and ppr.find(W + "sectPr") is not None
        return node, list_info, sect or page_break_inside

    # ------------------------------------------------------------------ tables
    def table(self, tbl, following):
        tpr = tbl.find(W + "tblPr")
        style = wval(tpr, "tblStyle") or ""
        if style.startswith("PDPricingTableTotal"):
            return None, True
        grid = [round(int(g.get(W + "w")) / 15) for g in tbl.findall(f"{W}tblGrid/{W}gridCol")]
        if style.startswith("PDPricingTable"):
            return self.pricing_table(tbl, style, grid, following), True
        rows, spans = [], {}
        st_fill = None
        st = self.styles.get(style)
        if st is not None:
            for tsp in st.findall(W + "tblStylePr"):
                if tsp.get(W + "type") == "firstRow":
                    sh = tsp.find(f"{W}tcPr/{W}shd")
                    st_fill = sh.get(W + "fill") if sh is not None else None
        for ri, tr in enumerate(tbl.findall(W + "tr")):
            cells, col = [], 0
            for tc in tr.findall(W + "tc"):
                tcpr = tc.find(W + "tcPr")
                span = int(wval(tcpr, "gridSpan") or 1)
                vm = tcpr.find(W + "vMerge") if tcpr is not None else None
                if vm is not None and vm.get(W + "val") != "restart":
                    owner = spans.get(col)
                    if owner is not None:
                        owner["attrs"]["rowspan"] += 1
                    col += span
                    continue
                paras = []
                for p in tc.findall(W + "p"):
                    node, _, _ = self.paragraph(p)
                    paras.append(node)
                attrs = {"colspan": span, "rowspan": 1, "colwidth": [grid[c] for c in range(col, min(col + span, len(grid)))] or None}
                sh = tcpr.find(W + "shd") if tcpr is not None else None
                fill = ((sh.get(W + "fill") if sh is not None else None) or (st_fill if ri == 0 else None) or "").lstrip("#").lower()
                if fill and fill not in ("auto", "ffffff"):
                    attrs["backgroundColor"] = "#" + fill
                cell = {"type": "tableCell", "attrs": attrs, "content": paras or [{"type": "paragraph"}]}
                if vm is not None:
                    spans[col] = cell
                cells.append(cell)
                col += span
            if cells:
                rows.append({"type": "tableRow", "content": cells})
        borders = tpr.find(W + "tblBorders") if tpr is not None else None
        if borders is not None and all((b.get(W + "val") in ("none", "nil")) for b in borders):
            self.warnings.append("table without borders (shown with borders for now)")
        return {"type": "table", "content": rows}, False

    def pricing_table(self, tbl, style, grid, following):
        data = self.pricing.pop(0) if self.pricing else None
        if not data:
            self.warnings.append("pricing table without pricing data")
            return None
        fill = "#efefef"
        st = self.styles.get(style)
        if st is not None:
            for tsp in st.findall(W + "tblStylePr"):
                if tsp.get(W + "type") == "firstRow":
                    sh = tsp.find(f"{W}tcPr/{W}shd")
                    if sh is not None and sh.get(W + "fill"):
                        fill = "#" + sh.get(W + "fill").lstrip("#").lower()
        key_of = {"Name": "name", "Price": "price", "QTY": "qty", "Text": "text", "Discount": "discount", "Tax": "tax", "Subtotal": "subtotal"}
        cols, seen = [], set()
        visible = 0
        for c in data.get("columns", []):
            key = key_of.get(c.get("name"))
            if not key or key in seen:
                continue
            seen.add(key)
            col = {"key": key, "header": c.get("header") or c.get("name"), "hidden": bool(c.get("hidden"))}
            if not col["hidden"] and visible < len(grid):
                col["width"] = grid[visible] if key != "name" else grid[0]
                visible += 1
            cols.append(col)
        for key in ("name", "price", "qty", "text", "discount", "tax", "subtotal"):
            if key not in seen:
                cols.append({"key": key, "header": key.title(), "hidden": True})

        def adj(d):
            if not d:
                return None
            first = next(iter(d.values()), None)
            if not first:
                return None
            return {"value": str(first.get("value") or "0"), "type": "percent" if first.get("type") == "percent" else "flat"}

        rows = []
        for i, it in enumerate(data.get("items", [])):
            rows.append({
                "id": f"r{i + 1}", "kind": "item", "name": it.get("name") or "",
                "description": (it.get("description") or "").replace("​", ""),
                "price": str(it.get("price") or "0"), "qty": str(it.get("qty") or "1"),
                "text": str((it.get("custom_columns") or {}).get("Text") or ""),
                "discount": adj(it.get("discounts")), "tax": adj(it.get("taxes")),
            })
        total_label = "Total"
        if following is not None and following.tag == W + "tbl":
            ts = wval(following.find(W + "tblPr"), "tblStyle") or ""
            if ts.startswith("PDPricingTableTotal"):
                first = following.find(f"{W}tr/{W}tc")
                if first is not None:
                    total_label = "".join(t.text or "" for t in first.iter(W + "t")).strip() or "Total"
        return {"type": "pricingTable", "attrs": {"data": {
            "name": data.get("name") or "Pricing Table", "currency": data.get("currency") or "AUD", "headerColor": fill,
            "columns": cols, "rows": rows, "summary": [], "totalLabel": total_label, "showTotal": True}}}

    # ------------------------------------------------------------------ document
    def page_settings(self, body):
        sect = body.find(W + "sectPr")
        if sect is None:
            sect = next(iter(body.iter(W + "sectPr")), None)
        size, margins = "A4", {"top": 20, "right": 20, "bottom": 20, "left": 20}
        if sect is not None:
            pg = sect.find(W + "pgSz")
            if pg is not None:
                w, h = int(pg.get(W + "w")), int(pg.get(W + "h"))
                size = "Letter" if (w, h) in ((12240, 15840), (15840, 12240)) else "Legal" if 20160 in (w, h) else "A4"
                orient = "landscape" if w > h else "portrait"
            mar = sect.find(W + "pgMar")
            if mar is not None:
                margins = {k: round(int(mar.get(W + k)) / 1440 * 25.4, 2) for k in ("top", "right", "bottom", "left")}
        default = self.styles.get("PDParagraphDefault")
        rpr = default.find(W + "rPr") if default is not None else None
        sz = wval(rpr, "sz")
        self.base_px = px_from_hp(float(sz)) if sz else 15
        fonts = rpr.find(W + "rFonts") if rpr is not None else None
        self.base_font = fonts.get(W + "ascii") if fonts is not None else "Arial"
        col = wval(rpr, "color")
        return {"size": size, "orientation": orient if sect is not None and sect.find(W + "pgSz") is not None else "portrait",
                "margins": margins, "fontFamily": self.base_font, "fontSize": fmt_px(self.base_px),
                "color": "#" + col.lower() if col and col != "auto" else "#000000", "lineHeight": str(DEFAULT_LINE)}

    def convert(self):
        body = self._xml("word/document.xml").find(W + "body")
        self.page = self.page_settings(body)
        out, block = [], []
        lists: list = []  # open list stack for the current block

        def flush_lists():
            nonlocal lists
            if lists:
                block.append(lists[0][1])
            lists = []

        def close_block():
            flush_lists()
            if block:
                out.append({"type": "section", "content": list(block)})
                block.clear()

        kids = list(body)
        for idx, el in enumerate(kids):
            if el.tag == W + "p":
                if self.is_spacer(el):
                    close_block()
                    continue
                node, list_info, page_end = self.paragraph(el)
                if list_info:
                    kind, num_id, lvl = list_info
                    item = {"type": "listItem", "content": [node]}
                    if not lists or lists[0][2] != num_id:
                        flush_lists()
                        lists = [(0, {"type": kind, "content": []}, num_id)]
                    while len(lists) - 1 < lvl:  # deeper level: nest inside the last item
                        parent = lists[-1][1]["content"]
                        if not parent:
                            parent.append({"type": "listItem", "content": [{"type": "paragraph"}]})
                        sub = {"type": kind, "content": []}
                        parent[-1]["content"].append(sub)
                        lists.append((len(lists), sub, num_id))
                    while len(lists) - 1 > lvl:
                        lists.pop()
                    lists[-1][1]["content"].append(item)
                else:
                    flush_lists()
                    block.append(node)
                if page_end:
                    close_block()
                    out.append({"type": "pageBreak"})
            elif el.tag == W + "tbl":
                flush_lists()
                following = kids[idx + 1] if idx + 1 < len(kids) else None
                if following is not None and following.tag == W + "p" and not list(following) and idx + 2 < len(kids):
                    following = kids[idx + 2]  # PandaDoc puts an empty <w:p/> between table and its total
                node, own_block = self.table(el, following)
                if node is None:
                    continue
                if own_block:
                    close_block()
                    out.append({"type": "section", "content": [node]})
                else:
                    block.append(node)
        close_block()
        while out and out[-1]["type"] == "pageBreak":
            out.pop()
        if not any(n["type"] == "section" for n in out):
            out.append({"type": "section", "content": [{"type": "paragraph"}]})
        if self.pricing:
            self.warnings.append(f"{len(self.pricing)} pricing table(s) in PandaDoc not found in the export")
        return {"page_settings": self.page, "content": {"type": "doc", "content": out}, "assets": self.assets, "warnings": self.warnings}


def convert(folder) -> dict:
    return Converter(Path(folder)).convert()


if __name__ == "__main__":
    import sys
    res = convert(sys.argv[1])
    res["assets"] = [{k: v for k, v in a.items() if k != "data"} for a in res["assets"]]
    print(json.dumps(res, indent=1, ensure_ascii=False)[:6000])
