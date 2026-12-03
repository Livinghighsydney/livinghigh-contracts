/**
 * Floating fields on the page (PandaDoc style). Each field belongs to a block and is drawn at
 * block position + (x, y). Drag from the Fields panel to add, drag a box to move (it re-anchors to
 * the block it lands on), drag the corner to resize, Delete removes the selected field.
 * Every change is a normal ProseMirror transaction, so Undo and autosave just work.
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { CalendarDays, ChevronDown, Copy, Lock, PenLine, Stamp, Trash2, Upload } from "lucide-react";
import { FIELD_META, FIELD_MIME, MIN_SIZE, isShown, newField, newFieldId, roleOf, type DocField, type FieldType, type Role } from "./fields";

type Block = { pos: number; dom: HTMLElement; fields: DocField[] };
type Placed = { f: DocField; block: Block; top: number; left: number; width: number };

/** Position of an element inside the page sheet (unaffected by zoom; .ProseMirror is positioned). */
export function pageRect(dom: HTMLElement, page: HTMLElement | null) {
  let top = 0;
  let left = 0;
  let el: HTMLElement | null = dom;
  while (el && el !== page) {
    top += el.offsetTop;
    left += el.offsetLeft;
    el = el.offsetParent as HTMLElement | null;
  }
  return { top, left, width: dom.offsetWidth, height: dom.offsetHeight };
}

function blocks(editor: Editor): Block[] {
  const out: Block[] = [];
  editor.state.doc.forEach((node, pos) => {
    if (node.type.name !== "section") return;
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) out.push({ pos, dom, fields: (node.attrs["fields"] as DocField[] | null) ?? [] });
  });
  return out;
}

export function allFields(editor: Editor): DocField[] {
  const out: DocField[] = [];
  editor.state.doc.forEach((n) => out.push(...((n.attrs["fields"] as DocField[] | null) ?? [])));
  return out;
}

export function findField(editor: Editor, id: string) {
  let hit: { pos: number; field: DocField; fields: DocField[] } | null = null;
  editor.state.doc.forEach((node, pos) => {
    const list = (node.attrs["fields"] as DocField[] | null) ?? [];
    const field = list.find((f) => f.id === id);
    if (field && !hit) hit = { pos, field, fields: list };
  });
  return hit as { pos: number; field: DocField; fields: DocField[] } | null;
}
export function updateField(editor: Editor, id: string, patch: Partial<DocField>) {
  const hit = findField(editor, id);
  if (!hit) return;
  const next = hit.fields.map((f) => (f.id === id ? { ...f, ...patch } : f));
  editor.view.dispatch(editor.state.tr.setNodeAttribute(hit.pos, "fields", next));
}
export function removeField(editor: Editor, id: string) {
  const hit = findField(editor, id);
  if (!hit) return;
  editor.view.dispatch(editor.state.tr.setNodeAttribute(hit.pos, "fields", hit.fields.filter((f) => f.id !== id)));
}
export function addField(editor: Editor, blockPos: number, field: DocField) {
  const node = editor.state.doc.nodeAt(blockPos);
  if (!node) return;
  const list = (node.attrs["fields"] as DocField[] | null) ?? [];
  editor.view.dispatch(editor.state.tr.setNodeAttribute(blockPos, "fields", [...list, field]));
}
export function duplicateField(editor: Editor, id: string) {
  const hit = findField(editor, id);
  if (!hit) return null;
  const copy = { ...hit.field, id: newFieldId(), x: hit.field.x + 12, y: hit.field.y + 12 };
  addField(editor, hit.pos, copy);
  return copy.id;
}
/** Where a clicked field tile goes: at the text cursor, inside the block that holds it. */
export function cursorSpot(editor: Editor): { pos: number; x: number; y: number } | null {
  const pos = cursorBlockPos(editor);
  if (pos < 0) return null;
  const dom = editor.view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return { pos, x: 0, y: 0 };
  const box = dom.getBoundingClientRect();
  const zoom = dom.offsetWidth ? box.width / dom.offsetWidth : 1;
  const sel = editor.state.selection;
  const inBlock = sel.from > pos && sel.from < pos + (editor.state.doc.nodeAt(pos)?.nodeSize ?? 0);
  if (!inBlock) return { pos, x: 0, y: Math.round(dom.offsetHeight) + 6 }; // under the block
  const c = editor.view.coordsAtPos(sel.from);
  return { pos, x: Math.max(0, Math.round((c.left - box.left) / zoom)), y: Math.round((c.top - box.top) / zoom) };
}

/** Block holding the cursor (for "click a field tile"), else the first block. */
export function cursorBlockPos(editor: Editor) {
  const { $from } = editor.state.selection;
  const pos = $from.depth > 0 ? $from.before(1) : editor.state.selection.from;
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name === "section") return pos;
  let first = -1;
  editor.state.doc.forEach((n, p) => {
    if (first < 0 && n.type.name === "section") first = p;
  });
  return first;
}

type Drag = { id: string; mode: "move" | "resize"; sx: number; sy: number; dx: number; dy: number };

export function FieldLayer({
  editor,
  pageRef,
  zoom,
  roles,
  selected,
  onSelect,
  readOnly,
  previewRole = null,
}: {
  editor: Editor;
  pageRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  roles: Role[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  readOnly: boolean;
  /** "Preview as": this role's fields are active, everyone else's greyed out; conditions applied. */
  previewRole?: string | null;
}) {
  const [, setTick] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  // Re-draw when the document changes or the text reflows.
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    editor.on("transaction", bump);
    const ro = new ResizeObserver(bump);
    ro.observe(editor.view.dom);
    return () => {
      editor.off("transaction", bump);
      ro.disconnect();
    };
  }, [editor]);

  // Clicking into the text deselects the field.
  useEffect(() => {
    const off = () => onSelect(null);
    editor.on("focus", off);
    return () => {
      editor.off("focus", off);
    };
  }, [editor, onSelect]);

  // Delete / Backspace removes the selected field; Escape deselects.
  useEffect(() => {
    if (!selected || readOnly) return;
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removeField(editor, selected);
        onSelect(null);
      } else if (e.key === "Escape") onSelect(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editor, selected, onSelect, readOnly]);

  // Drop a field dragged in from the Fields panel (captured before ProseMirror sees it).
  useEffect(() => {
    const page = pageRef.current;
    if (!page || readOnly) return;
    const isField = (e: DragEvent) => !!e.dataTransfer?.types.includes(FIELD_MIME);
    const over = (e: DragEvent) => {
      if (!isField(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer!.dropEffect = "copy";
    };
    const drop = (e: DragEvent) => {
      if (!isField(e)) return;
      e.preventDefault();
      e.stopPropagation();
      let data: { type: FieldType; role: string };
      try {
        data = JSON.parse(e.dataTransfer!.getData(FIELD_MIME));
      } catch {
        return;
      }
      const r = page.getBoundingClientRect();
      const px = (e.clientX - r.left) / zoom;
      const py = (e.clientY - r.top) / zoom;
      const target = blockAt(editor, page, py);
      if (!target) return;
      const m = FIELD_META[data.type];
      const br = pageRect(target.dom, page);
      const f = newField(data.type, data.role, clamp(px - br.left - m.w / 2, 0, Math.max(0, br.width - m.w)), Math.round(py - br.top - m.h / 2));
      addField(editor, target.pos, f);
      onSelect(f.id);
    };
    page.addEventListener("dragover", over, true);
    page.addEventListener("drop", drop, true);
    return () => {
      page.removeEventListener("dragover", over, true);
      page.removeEventListener("drop", drop, true);
    };
  }, [editor, pageRef, zoom, onSelect, readOnly]);

  const page = pageRef.current;
  const placed: Placed[] = [];
  const everyField = blocks(editor).flatMap((b) => b.fields);
  for (const b of blocks(editor)) {
    const r = pageRect(b.dom, page);
    for (const f of b.fields) {
      if (previewRole && !isShown(f, everyField)) continue; // conditional field not shown for this answer
      placed.push({ f, block: b, top: r.top, left: r.left, width: r.width });
    }
  }

  function start(e: RPointerEvent, p: Placed, mode: Drag["mode"]) {
    if (readOnly || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(p.f.id);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ id: p.f.id, mode, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0 });
  }
  function move(e: RPointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    setDrag({ ...d, dx: (e.clientX - d.sx) / zoom, dy: (e.clientY - d.sy) / zoom });
  }
  function end(p: Placed) {
    const d = dragRef.current;
    setDrag(null);
    if (!d || (Math.abs(d.dx) < 2 && Math.abs(d.dy) < 2)) return;
    if (d.mode === "resize") {
      updateField(editor, p.f.id, { w: Math.round(Math.max(MIN_SIZE, p.f.w + d.dx)), h: Math.round(Math.max(MIN_SIZE, p.f.h + d.dy)) });
      return;
    }
    // Move: re-anchor to the block under the field's new top edge.
    const absTop = p.top + p.f.y + d.dy;
    const absLeft = p.left + p.f.x + d.dx;
    const target = blockAt(editor, page, absTop + 1) ?? p.block;
    const tr = pageRect(target.dom, page);
    const x = Math.round(clamp(absLeft, 0, (page?.offsetWidth ?? 800) - p.f.w) - tr.left); // anywhere on the sheet
    const y = Math.round(absTop - tr.top);
    if (target.pos === p.block.pos) {
      updateField(editor, p.f.id, { x, y });
      return;
    }
    // Different block: remove + add in one transaction.
    const state = editor.state;
    const from = state.doc.nodeAt(p.block.pos);
    const to = state.doc.nodeAt(target.pos);
    if (!from || !to) return;
    const tx = state.tr
      .setNodeAttribute(p.block.pos, "fields", ((from.attrs["fields"] as DocField[]) ?? []).filter((f) => f.id !== p.f.id))
      .setNodeAttribute(target.pos, "fields", [...(((to.attrs["fields"] as DocField[]) ?? []) as DocField[]), { ...p.f, x, y }]);
    editor.view.dispatch(tx);
  }

  return (
    <>
      {placed.map((p) => {
        const role = roleOf(roles, p.f.role);
        const color = role?.color ?? "#7c3aed";
        const d = drag?.id === p.f.id ? drag : null;
        const w = Math.max(MIN_SIZE, p.f.w + (d?.mode === "resize" ? d.dx : 0));
        const h = Math.max(MIN_SIZE, p.f.h + (d?.mode === "resize" ? d.dy : 0));
        const isSel = selected === p.f.id && !previewRole;
        const locked = !!previewRole && p.f.role !== previewRole;
        return (
          <div
            key={p.f.id}
            className={`fld ${isSel ? "selected" : ""} ${d ? "dragging" : ""} ${readOnly || previewRole ? "ro" : ""} ${locked ? "locked" : ""}`}
            style={{
              top: p.top + p.f.y + (d?.mode === "move" ? d.dy : 0),
              left: p.left + p.f.x + (d?.mode === "move" ? d.dx : 0),
              width: w,
              height: h,
              ["--fc" as string]: color,
            }}
            onPointerDown={(e) => !previewRole && start(e, p, "move")}
            onPointerMove={move}
            onPointerUp={() => end(p)}
            title={locked ? `Filled in by ${role?.name ?? "someone else"} — greyed out until they have done it` : `${p.f.label || FIELD_META[p.f.type].label} — ${role?.name ?? ""}`}
          >
            {locked && <Lock size={11} className="fld-lock" />}
            <FieldFace f={p.f} />
            {p.f.required && <span className="fld-req">*</span>}
            {p.f.showIf && <span className="fld-if" title="Conditional: only shown for a certain answer">if</span>}
            {isSel && !readOnly && (
              <>
                <span className="fld-role">{role?.name}</span>
                <span className="fld-resize" onPointerDown={(e) => start(e, p, "resize")} onPointerMove={move} onPointerUp={() => end(p)} />
                <div className="fld-tools" onPointerDown={(e) => e.stopPropagation()}>
                  <button type="button" title="Duplicate" aria-label="Duplicate field" onClick={() => onSelect(duplicateField(editor, p.f.id))}>
                    <Copy size={13} />
                  </button>
                  <button
                    type="button"
                    title="Delete field"
                    aria-label="Delete field"
                    className="danger"
                    onClick={() => {
                      removeField(editor, p.f.id);
                      onSelect(null);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

function blockAt(editor: Editor, page: HTMLElement | null, y: number): Block | null {
  const list = blocks(editor);
  let best: Block | null = null;
  for (const b of list) {
    const r = pageRect(b.dom, page);
    if (y >= r.top) best = b; // last block that starts above y
  }
  return best ?? list[0] ?? null;
}

/** What a field looks like on the template (PandaDoc look, tinted with the role colour). */
export function FieldFace({ f }: { f: DocField }) {
  const fs = f.fontSize ? { fontSize: f.fontSize } : undefined;
  switch (f.type) {
    case "signature":
      return (
        <span className="fld-face center">
          <PenLine size={15} /> {f.label && f.label !== "Signature" ? f.label : "Signature"}
        </span>
      );
    case "initials":
      return <span className="fld-face center fld-initials">IN</span>;
    case "checkbox":
      return <span className={`fld-check ${f.value === "true" ? "on" : ""}`} />;
    case "radio":
      return (
        <span className={`fld-radio ${f.direction === "horizontal" ? "row" : ""}`} style={fs}>
          {(f.options ?? []).map((o, i) => (
            <span key={i}>
              <i className={f.value === o ? "on" : ""} /> {o}
            </span>
          ))}
        </span>
      );
    case "dropdown":
      return (
        <span className="fld-face" style={fs}>
          <span className="fld-ph">{f.value || f.placeholder || "Please select..."}</span>
          <ChevronDown size={14} />
        </span>
      );
    case "date":
      return (
        <span className="fld-face" style={fs}>
          <span className="fld-ph">{f.value || f.dateFormat || "DD/MM/YYYY"}</span>
          <CalendarDays size={14} />
        </span>
      );
    case "file":
      return (
        <span className="fld-face center">
          <Upload size={15} /> {f.label && f.label !== "Collect files" ? f.label : "Collect files"}
        </span>
      );
    case "stamp":
      return (
        <span className="fld-face center col">
          <Stamp size={22} /> Stamp
        </span>
      );
    default:
      return (
        <span className="fld-face" style={fs}>
          <span className="fld-ph">{f.value || f.placeholder || f.label || "Text"}</span>
        </span>
      );
  }
}
