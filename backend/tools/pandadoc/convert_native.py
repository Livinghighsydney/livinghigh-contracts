"""PandaDoc editor data → Living High editor template (ROADMAP 14.10, templates never sent in PandaDoc).

Input:  docs/pandadoc_backup/templates/<id>/editor/document.json — the PandaDoc editor's own document
        (read from the logged-in editor by pd_capture.py) + editor/images/* + details.json (roles, field owners)
        + optional editor/geometry.json (where PandaDoc drew each block / field / table column, in px).
Output: same shape as convert.py: {"page_settings", "content" (TipTap JSON), "assets", "warnings"}

PandaDoc model: sections → section items (pages) → layout tree (root → column → block) → content
(text = Slate value, table, image) + fields (floating, offset from an anchor corner of their parent).
Font sizes / spacing are px (theme text_font-size 15 = our 15px), line-spacing is a multiplier.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

NATURAL_LINE = 1.149   # Arial ascent + descent: PandaDoc's PDF never draws lines tighter than this
DEFAULT_LINE = 1.5
PAGE_PX = {"us-letter": (816, 1056), "a4": (794, 1123), "us-legal": (816, 1344)}
FIELD_TYPES = {"text": "text", "date": "date", "dropdown": "dropdown", "signature": "signature", "initials": "initials",
               "checkbox": "checkbox", "radio_buttons": "radio", "collect_file": "file", "stamp": "stamp"}
HEADINGS = {"header-one": 1, "header-two": 2, "header-three": 3, "header-four": 4, "header-five": 5, "header-six": 6}


def fmt_px(v: float) -> str:
    v = round(float(v), 1)
    return f"{int(v) if v.is_integer() else v}px"


class NativeConverter:
    def __init__(self, folder: Path, details_path: Path | None = None):
        self.folder = Path(folder)
        self.doc = json.loads((self.folder / "editor" / "document.json").read_text(encoding="utf-8"))
        self.details = json.loads(Path(details_path or self.folder / "details.json").read_text(encoding="utf-8"))
        g = self.folder / "editor" / "geometry.json"
        self.geo = json.loads(g.read_text(encoding="utf-8")) if g.exists() else {}
        self.nodes: dict = self.doc.get("content") or {}
        self.theme = ((self.doc.get("theme") or {}).get("data") or {}).get("values") or {}
        self.assets: list[dict] = []
        self.warnings: list[str] = []
        self.base_px = float(self.theme.get("text_font-size") or 15)
        self.base_font = self.theme.get("text_font") or "Arial"
        self.base_line = float(self.theme.get("text_line-spacing") or DEFAULT_LINE)
        # PandaDoc field name → owner role id (template details from the public API)
        self.owner = {}
        for f in self.details.get("fields") or []:
            a = f.get("assigned_to") or {}
            if f.get("field_id") and isinstance(a, dict) and a.get("id"):
                self.owner[f["field_id"]] = a["id"]
        roles = self.details.get("roles") or []
        self.default_role = roles[0]["id"] if roles else "tenant"
        self.content_w = 714.0
        self.pricing = list(((self.details.get("pricing") or {}).get("tables")) or [])

    # ------------------------------------------------------------------ page
    def page_settings(self):
        lay = ((self.doc.get("layout") or {}).get("data")) or {}
        size_key = (lay.get("page_size") or "us-letter").lower()
        size = {"us-letter": "Letter", "a4": "A4", "us-legal": "Legal"}.get(size_key, "A4")
        orient = "landscape" if lay.get("orientation") == "landscape" else "portrait"
        inch = lambda k, d: float(lay.get(k) if lay.get(k) is not None else d)
        m = {"top": inch("margin_top", 0.45), "right": inch("margin_right", 0.53),
             "bottom": inch("margin_bottom", 0.45), "left": inch("margin_left", 0.53)}
        pw, _ = PAGE_PX.get(size_key, (794, 1123))
        if orient == "landscape":
            pw = PAGE_PX.get(size_key, (794, 1123))[1]
        self.content_w = pw - (m["left"] + m["right"]) * 96
        return {"size": size, "orientation": orient, "margins": {k: round(v * 25.4, 2) for k, v in m.items()},
                "fontFamily": self.base_font, "fontSize": fmt_px(self.base_px),
                "color": self.theme.get("text_color") or "#000000", "lineHeight": str(self.base_line)}

    # ------------------------------------------------------------------ text (Slate)
    @staticmethod
    def mark_map(marks):
        out = {}
        for m in marks or []:
            t = m.get("type")
            v = (m.get("data") or {}).get("value")
            if t and t != "empty-mark":
                out[t] = v
        return out

    def tiptap_marks(self, mm, link=None):
        out = []
        if mm.get("bold") == "bold":
            out.append({"type": "bold"})
        if mm.get("italic") == "italic":
            out.append({"type": "italic"})
        if mm.get("underline") == "underline":
            out.append({"type": "underline"})
        if mm.get("strikethrough") or mm.get("strike"):
            out.append({"type": "strike"})
        ts = {}
        try:
            size = float(mm.get("font-size")) if mm.get("font-size") not in (None, "") else None
        except ValueError:
            size = None
        if size and abs(size - self.base_px) > 0.2:
            ts["fontSize"] = fmt_px(size)
        if mm.get("font-family") and mm["font-family"] != self.base_font:
            ts["fontFamily"] = mm["font-family"]
        col = (mm.get("color") or "").lower()
        if col and col not in ("#000000", "#000"):
            ts["color"] = col
        if ts:
            out.append({"type": "textStyle", "attrs": ts})
        bg = (mm.get("backgroundColor") or "").lower()
        if bg and bg not in ("transparent", "#ffffff"):
            out.append({"type": "highlight", "attrs": {"color": bg}})
        if link:
            out.append({"type": "link", "attrs": {"href": link, "target": "_blank"}})
        return out

    def inline(self, nodes, link=None):
        """Slate inline content → TipTap inline nodes + the paragraph-level marks seen (line spacing etc.)."""
        out, para = [], {"sizes": []}
        for n in nodes or []:
            o = n.get("object")
            if o == "text":
                for leaf in n.get("leaves") or []:
                    mm = self.mark_map(leaf.get("marks"))
                    for k in ("line-spacing", "space-before", "space-after"):
                        if mm.get(k) not in (None, ""):
                            para.setdefault(k, mm[k])
                    try:
                        para["sizes"].append(float(mm.get("font-size") or self.base_px))
                    except ValueError:
                        pass
                    text = (leaf.get("text") or "").replace("​", "")
                    parts = text.split("\n")
                    for i, part in enumerate(parts):
                        if part:
                            t = {"type": "text", "text": part}
                            mk = self.tiptap_marks(mm, link)
                            if mk:
                                t["marks"] = mk
                            out.append(t)
                        if i < len(parts) - 1:
                            out.append({"type": "hardBreak"})
            elif o == "inline":
                t = n.get("type")
                data = n.get("data") or {}
                if t == "token":
                    out.append({"type": "variable", "attrs": {"name": str(data.get("value") or "").strip()}})
                    mm = self.mark_map(data.get("marks"))
                    for k in ("line-spacing", "space-before", "space-after"):
                        if mm.get(k) not in (None, ""):
                            para.setdefault(k, mm[k])
                elif t == "link":
                    sub, p2 = self.inline(n.get("nodes"), data.get("href") or data.get("url"))
                    out.extend(sub)
                    para["sizes"] += p2["sizes"]
                    for k, v in p2.items():
                        if k != "sizes":
                            para.setdefault(k, v)
                else:
                    sub, p2 = self.inline(n.get("nodes"), link)
                    out.extend(sub)
                    if t not in ("token",):
                        self.warnings.append(f"inline '{t}' kept as text")
        return out, para

    def paragraph(self, b, kind="paragraph"):
        content, para = self.inline(b.get("nodes"))
        attrs = {}
        data = b.get("data") or {}
        al = data.get("alignmentClass")
        if al in ("center", "right", "justify"):
            attrs["textAlign"] = al
        has_text = any((c["type"] == "text" and c["text"].strip()) or c["type"] in ("variable", "image") for c in content)
        try:
            ls = float(para.get("line-spacing")) if para.get("line-spacing") not in (None, "") else None
        except ValueError:
            ls = None
        if ls is not None:
            lh = round(max(ls, NATURAL_LINE), 3)
            if abs(lh - self.base_line) > 0.04:
                attrs["lineHeight"] = str(lh)
        for k, name in (("space-before", "spaceBefore"), ("space-after", "spaceAfter")):
            try:
                v = float(para.get(k) or 0)
            except ValueError:
                v = 0
            if v > 0:
                attrs[name] = round(v, 1)
        if not has_text:
            content = [c for c in content if c["type"] == "hardBreak"]
        node = {"type": "heading", "attrs": {"level": HEADINGS[kind]}} if kind in HEADINGS else {"type": "paragraph"}
        if attrs:
            node.setdefault("attrs", {}).update(attrs)
        if content:
            node["content"] = content
        return node

    def blocks(self, slate_nodes):
        out = []
        for b in slate_nodes or []:
            t = b.get("type")
            if t in ("unordered-list", "ordered-list"):
                items = []
                for li in b.get("nodes") or []:
                    if li.get("type") == "list-item":
                        inner = self.blocks(li.get("nodes")) if any(x.get("object") == "block" for x in li.get("nodes") or []) \
                            else [self.paragraph(li)]
                        items.append({"type": "listItem", "content": inner or [{"type": "paragraph"}]})
                    else:
                        sub = self.blocks([li])
                        if sub and items:
                            items[-1]["content"].extend(sub)
                if items:
                    out.append({"type": "bulletList" if t == "unordered-list" else "orderedList", "content": items})
            elif t == "list-item":
                out.append({"type": "bulletList", "content": [{"type": "listItem", "content": [self.paragraph(b)]}]})
            elif t in HEADINGS or t == "paragraph":
                out.append(self.paragraph(b, t))
            elif b.get("object") == "block":
                if t not in ("block-quote",):
                    self.warnings.append(f"text block '{t}' kept as paragraph")
                out.append(self.paragraph(b))
        return out

    def rich(self, value):
        doc = (value or {}).get("document") or {}
        return self.blocks(doc.get("nodes"))

    # ------------------------------------------------------------------ content blocks
    def image(self, n):
        d, st = n.get("data") or {}, n.get("style") or {}
        url = d.get("url") or ""
        name = re.sub(r"[^A-Za-z0-9]", "_", url.rsplit("/", 1)[-1])
        path = self.folder / "editor" / "images" / name
        if not url or not path.exists():
            self.warnings.append(f"picture missing: {d.get('name') or url}")
            return None
        key = f"asset:{len(self.assets)}"
        self.assets.append({"key": key, "name": name + ".png", "data": path.read_bytes()})
        attrs = {"src": key}
        if st.get("width"):
            attrs["width"] = round(float(st["width"]))
        if st.get("height"):
            attrs["height"] = round(float(st["height"]))
        p = {"type": "paragraph", "content": [{"type": "image", "attrs": attrs}]}
        if st.get("align") in ("center", "right"):
            p["attrs"] = {"textAlign": st["align"]}
        return p

    def table(self, n):
        d = n.get("data") or {}
        cells = d.get("content") or {}
        root = cells.get("root") or {}
        header_on = bool((d.get("settings") or {}).get("header"))
        row_ids = root.get("nodes") or []
        # Column widths (% of the table) live on the header row's cells, even when the header is switched off.
        head = next((cells.get(r) for r in row_ids if (cells.get(r) or {}).get("type") == "header"), None)
        pct = [float(((cells.get(c) or {}).get("meta") or {}).get("width") or 0) for c in (head or {}).get("nodes") or []]
        widths = [p / 100 * self.content_w for p in pct] if pct and all(pct) else None
        st = n.get("style") or {}
        pad = st.get("table_padding")
        pad = float(pad) if pad not in (None, "") else None
        border = (st.get("table_border-color") or "").lower() or None
        rows = []
        for ri, rid in enumerate(row_ids):
            r = cells.get(rid) or {}
            if r.get("type") == "header" and not header_on:
                continue  # PandaDoc keeps an empty, hidden header row when "header" is off
            out_cells = []
            for col, cid in enumerate(r.get("nodes") or []):  # every grid cell is listed, merged ones too
                c = cells.get(cid) or {}
                at = c.get("attributes") or {}
                cs, rs = int(at.get("colSpan") if at.get("colSpan") is not None else 1), int(at.get("rowSpan") if at.get("rowSpan") is not None else 1)
                if cs == 0 or rs == 0:
                    continue  # covered by a merged neighbour
                attrs = {"colspan": cs, "rowspan": rs}
                if pad is not None:
                    attrs["padding"] = pad
                if border:
                    attrs["borderColor"] = border
                if widths and col < len(widths):
                    attrs["colwidth"] = [round(w) for w in widths[col:col + cs]]
                content = self.rich(c.get("data")) or [{"type": "paragraph"}]
                kind = "tableHeader" if (r.get("type") == "header" and header_on) else "tableCell"
                out_cells.append({"type": kind, "attrs": attrs, "content": content})
            if out_cells:
                rows.append({"type": "tableRow", "content": out_cells})
        st = n.get("style") or {}
        if st.get("table_border-visibility-outline") is False:
            self.warnings.append("table without outline border (shown with borders for now)")
        return {"type": "table", "content": rows} if rows else None

    def pricing_table(self, n):
        """Same data as convert.py's pricing table: columns + rows from the API's template details (in order)."""
        data = self.pricing.pop(0) if self.pricing else None
        if not data:
            self.warnings.append("pricing table without pricing data")
            return None
        key_of = {"Name": "name", "Price": "price", "QTY": "qty", "Text": "text", "Discount": "discount", "Tax": "tax", "Subtotal": "subtotal"}
        cols, seen = [], set()
        for c in data.get("columns", []):
            key = key_of.get(c.get("name"))
            if key and key not in seen:
                seen.add(key)
                cols.append({"key": key, "header": c.get("header") or c.get("name"), "hidden": bool(c.get("hidden"))})
        if not cols:  # older tables: the editor data knows which columns are shown
            shown = self.pricing_columns(n)
            for key in ("name", "price", "qty", "text", "discount", "tax", "subtotal"):
                if key in shown:
                    seen.add(key)
                    cols.append({"key": key, "header": shown[key], "hidden": False})
        for key in ("name", "price", "qty", "text", "discount", "tax", "subtotal"):
            if key not in seen:
                cols.append({"key": key, "header": key.title(), "hidden": True})

        def adj(d):
            first = next(iter((d or {}).values()), None)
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
        for a in ((n.get("data") or {}).get("settings") or {}).get("attributes") or []:
            if a.get("refId") == "Total":
                txt = "".join(self.leaf_texts(a.get("title"))).replace("​", "").strip()
                total_label = txt or total_label
        return {"type": "pricingTable", "attrs": {"data": {
            "name": data.get("name") or "Pricing Table", "currency": data.get("currency") or "AUD", "headerColor": "#efefef",
            "columns": cols, "rows": rows, "summary": [], "totalLabel": total_label, "showTotal": True}}}

    def pricing_columns(self, n):
        out = {}
        key_of = {"Name": "name", "Price": "price", "QTY": "qty", "Text": "text", "Discount": "discount", "Tax": "tax", "Subtotal": "subtotal"}
        for c in ((n.get("data") or {}).get("settings") or {}).get("columns") or []:
            ref = c.get("refId") or (c.get("cell") or {}).get("refId")
            if ref in key_of and not c.get("hidden"):
                out[key_of[ref]] = "".join(self.leaf_texts((c.get("cell") or {}).get("content"))).strip() or ref
        return out

    @staticmethod
    def leaf_texts(x, out=None):
        out = [] if out is None else out
        if isinstance(x, dict):
            if x.get("object") == "leaf":
                out.append(x.get("text") or "")
            for v in x.values():
                NativeConverter.leaf_texts(v, out)
        elif isinstance(x, list):
            for v in x:
                NativeConverter.leaf_texts(v, out)
        return out

    def content_node(self, n):
        k = n.get("kind")
        if k == "text":
            return self.rich((n.get("data") or {}).get("text"))
        if k == "table":
            t = self.table(n)
            return [t] if t else []
        if k == "image":
            i = self.image(n)
            return [i] if i else []
        if k == "pricingTable":
            p = self.pricing_table(n)
            return [p] if p else []
        self.warnings.append(f"block '{k}' not converted")
        return []

    # ------------------------------------------------------------------ fields
    def field(self, n, block_id):
        kind = n.get("kind")
        ftype = FIELD_TYPES.get(kind)
        if not ftype:
            self.warnings.append(f"field type '{kind}' not supported")
            return None
        st, se = n.get("style") or {}, n.get("settings") or {}
        w, h = float(st.get("width") or 160), float(st.get("height") or 30)
        drawn = (self.geo.get("rects") or {}).get(n["id"])
        if drawn and drawn.get("w") and drawn.get("h"):
            w, h = drawn["w"], drawn["h"]  # PandaDoc may draw a field smaller than its stored size
        x, y = self.field_xy(n, block_id, w, h)
        name = n.get("uniqueFieldName") or ""
        f = {"id": "f" + n["id"].replace("-", "")[:8], "type": ftype, "role": self.owner.get(name, self.default_role),
             "x": round(x, 1), "y": round(y, 1), "w": round(w), "h": round(h), "fieldId": name}
        if name not in self.owner:
            self.warnings.append(f"field {name}: owner unknown → first role")
        if se.get("placeholder"):
            f["placeholder"] = str(se["placeholder"])
        if se.get("required"):
            f["required"] = True
        if se.get("masked"):
            f["masked"] = True
        opts = se.get("options")
        if opts:
            f["options"] = [str(o.get("text") if isinstance(o, dict) else o) for o in opts]
        val = (n.get("data") or {}).get("value")
        if val not in (None, "", [], {}):
            if ftype == "dropdown" and opts:
                f["value"] = next((str(o.get("text")) for o in opts if isinstance(o, dict) and o.get("value") == val), str(val))
            elif ftype == "checkbox":
                f["value"] = "true" if val else "false"
            elif isinstance(val, (str, int, float)):
                f["value"] = str(val)
        if st.get("fontSize") and ftype in ("text", "date", "dropdown"):
            f["fontSize"] = float(st["fontSize"])
        return f

    def field_xy(self, n, block_id, w, h):
        """Field position inside its block: measured from PandaDoc's page if we have it, else from the anchor."""
        g = self.geo.get("rects") or {}
        fr, br = g.get(n["id"]), g.get(block_id)
        if fr and br:
            return fr["x"] - br["x"], fr["y"] - br["y"]
        pos = n.get("position") or {}
        ox, oy = float(pos.get("offsetX") or 0), float(pos.get("offsetY") or 0)
        anchor = pos.get("anchorPoint") or "topleft"
        bw = self.content_w
        bh = (br or {}).get("h") or 0
        x = bw - ox - w if "right" in anchor else ox
        y = (bh - oy - h) if "bottom" in anchor and bh else oy
        if "bottom" in anchor and not bh:
            self.warnings.append(f"field {n.get('uniqueFieldName')}: bottom anchor without page geometry")
        return x, y

    def fields_under(self, nid):
        """All field nodes whose parent is this node or one of its descendants (depth-first)."""
        out = []
        n = self.nodes.get(nid) or {}
        for ch in n.get("nodes") or []:
            c = self.nodes.get(ch) or {}
            if c.get("type") == "field":
                out.append(c)
            else:
                out += self.fields_under(ch)
        return out

    # ------------------------------------------------------------------ layout
    def layout_blocks(self, nid, page_out, loose):
        n = self.nodes.get(nid) or {}
        kind = n.get("kind")
        if n.get("type") == "field":
            loose.append(n)
            return
        if n.get("type") == "layout" and kind == "block":
            content, fields = [], []
            for ch in n.get("nodes") or []:
                c = self.nodes.get(ch) or {}
                if c.get("type") == "content":
                    content += self.content_node(c)
                    fields += self.fields_under(ch)
                elif c.get("type") == "field":
                    fields.append(c)
                elif c.get("type") == "layout":
                    sub: list = []
                    self.layout_blocks(ch, sub, loose)
                    for s in sub:
                        content += s.get("content") or []
                        fields += s.get("_raw_fields") or []
            sec = {"type": "section", "content": content or [{"type": "paragraph"}], "_id": nid, "_raw_fields": fields}
            page_out.append(sec)
            return
        cols = [c for c in (n.get("nodes") or []) if (self.nodes.get(c) or {}).get("kind") == "column"]
        if len(cols) > 1:
            self.warnings.append(f"{len(cols)} columns side by side → placed one under the other")
        for ch in n.get("nodes") or []:
            self.layout_blocks(ch, page_out, loose)

    def convert(self):
        page = self.page_settings()
        out = []
        sections = self.doc.get("sections") or []
        items = self.doc.get("sectionItems") or {}
        first = True
        for s in sections:
            for item_id in s.get("items") or []:
                it = items.get(item_id) or {}
                if it.get("type") == "pdf":
                    sec = self.pdf_page(it)
                    if sec:
                        if not first:
                            out.append({"type": "pageBreak"})
                        first = False
                        out.append(sec)
                        page["margins"] = {"top": 0, "right": 0, "bottom": 0, "left": 0}
                    continue
                if it.get("type") not in (None, "content"):
                    self.warnings.append(f"page type '{it.get('type')}' skipped")
                    continue
                blocks, loose = [], []
                self.layout_blocks(it.get("rootNodeId"), blocks, loose)
                if not blocks:
                    blocks = [{"type": "section", "content": [{"type": "paragraph"}], "_id": None, "_raw_fields": []}]
                # a field hanging on the page/column (not on a block) goes to the block it sits over
                for f in loose:
                    target = self.block_at(f, blocks)
                    target["_raw_fields"].append(f)
                if not first:
                    out.append({"type": "pageBreak"})
                first = False
                for b in blocks:
                    fields = [x for x in (self.field(f, b["_id"]) for f in b.pop("_raw_fields")) if x]
                    b.pop("_id", None)
                    if fields:
                        b["attrs"] = {"fields": fields}
                    out.append(b)
        if not any(n["type"] == "section" for n in out):
            out.append({"type": "section", "content": [{"type": "paragraph"}]})
        return {"page_settings": page, "content": {"type": "doc", "content": out}, "assets": self.assets,
                "warnings": sorted(set(self.warnings))}

    # ------------------------------------------------------------------ uploaded-PDF pages
    def pdf_page(self, it):
        """A PandaDoc page made from an uploaded PDF: page picture + the text boxes typed on it (drawn into the
        picture) + fields on top. Needs the saved page image (editor/pdfpages) and the page geometry."""
        from io import BytesIO
        from PIL import Image, ImageDraw, ImageFont
        meta = it.get("meta") or {}
        pdf = (self.doc.get("pdfDocs") or {}).get(meta.get("pdfId")) or {}
        img_path = self.folder / "editor" / "pdfpages" / f"{meta.get('pdfPageId')}.jpg"
        root_id = it.get("rootNodeId")
        g = self.geo.get("rects") or {}
        root = g.get(root_id)
        if not img_path.exists() or not root:
            self.warnings.append("uploaded-PDF page: picture or page measurements missing → skipped")
            return None
        W, H = root["w"], root["h"]
        S = 2  # draw at 2× for sharp text
        im = Image.open(img_path).convert("RGB").resize((round(W * S), round(H * S)), Image.LANCZOS)
        draw = ImageDraw.Draw(im)
        fonts_dir = Path("C:/Windows/Fonts")

        def font(size, bold, text):
            cjk = any(ord(ch) > 0x2E80 for ch in text)
            names = (["msyhbd.ttc", "msyh.ttc"] if bold else ["msyh.ttc"]) if cjk else (["arialbd.ttf"] if bold else ["arial.ttf"])
            for nm in names:
                if (fonts_dir / nm).exists():
                    return ImageFont.truetype(str(fonts_dir / nm), round(size * S))
            return ImageFont.load_default()

        fields = []
        for nid in (self.nodes.get(root_id) or {}).get("nodes") or []:
            n = self.nodes.get(nid) or {}
            if n.get("type") == "field":
                f = self.field(n, root_id)
                if f:
                    fields.append(f)
            elif n.get("kind") == "absolute_block":
                r = g.get(nid)
                if not r:
                    self.warnings.append("text box on PDF page not measured → left out")
                    continue
                y = r["y"]
                for ch in n.get("nodes") or []:
                    c = self.nodes.get(ch) or {}
                    doc = (((c.get("data") or {}).get("text")) or {}).get("document") or {}
                    for b in doc.get("nodes") or []:
                        line_h = 0
                        x = r["x"]
                        for t in b.get("nodes") or []:
                            for leaf in t.get("leaves") or []:
                                mm = self.mark_map(leaf.get("marks"))
                                text = (leaf.get("text") or "").replace("\u200b", "")
                                size = float(mm.get("font-size") or self.base_px)
                                fnt = font(size, mm.get("bold") == "bold", text)
                                col = mm.get("color") or "#000000"
                                if text:
                                    draw.text((x * S, y * S), text, font=fnt, fill=col)
                                    x += draw.textlength(text, font=fnt) / S
                                line_h = max(line_h, size * 1.15)
                        y += line_h or self.base_px * 1.15
        buf = BytesIO()
        im.save(buf, "PNG", optimize=True)
        key = f"asset:{len(self.assets)}"
        self.assets.append({"key": key, "name": f"pdf-page-{meta.get('pdfPageId')}.png", "data": buf.getvalue()})
        self.warnings.append("uploaded-PDF page rebuilt as a picture with fields on top")
        sec = {"type": "section", "content": [{"type": "paragraph", "content": [
            {"type": "image", "attrs": {"src": key, "width": round(W), "height": round(H)}}]}]}
        if fields:
            sec["attrs"] = {"fields": fields}
        return sec

    def block_at(self, f, blocks):
        g = self.geo.get("rects") or {}
        fr = g.get(f["id"])
        if fr:
            best = None
            for b in blocks:
                br = g.get(b["_id"] or "")
                if br and br["y"] <= fr["y"] + 1:
                    best = b
            if best:
                # position will be measured against this block's own rect
                return best
        self.warnings.append(f"field {f.get('uniqueFieldName')}: on the page, not a block → put on the last block")
        return blocks[-1]


def convert(folder, details_path=None) -> dict:
    return NativeConverter(Path(folder), Path(details_path) if details_path else None).convert()


if __name__ == "__main__":
    import sys
    res = convert(sys.argv[1])
    res["assets"] = [{k: v for k, v in a.items() if k != "data"} for a in res["assets"]]
    print(json.dumps(res, indent=1, ensure_ascii=False)[:6000])
