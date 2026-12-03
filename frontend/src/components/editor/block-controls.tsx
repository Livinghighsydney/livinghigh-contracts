/**
 * PandaDoc-style block controls on the page: hover outline + drag handle (⋮⋮) on every top-level block,
 * and a dark floating toolbar on the block you clicked (move up/down, duplicate, delete).
 * Dragging uses ProseMirror's own drop handling (view.dragging), so undo and the drop line just work.
 */
import { useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import type { Editor, JSONContent } from "@tiptap/react";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import { ArrowDown, ArrowUp, Copy, GripVertical, Trash2 } from "lucide-react";

/** dataTransfer type used by the "Add blocks" tiles (see dragCopies in document-editor.tsx). */
export const BLOCK_MIME = "application/x-lh-block";

type Block = { dom: HTMLElement; pos: number; index: number; node: PMNode };

function blockList(editor: Editor): Block[] {
  const out: Block[] = [];
  editor.state.doc.forEach((node, pos, index) => {
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) out.push({ dom, pos, index, node });
  });
  return out;
}

function blockAtPos(editor: Editor, pos: number): Block | null {
  const node = editor.state.doc.nodeAt(pos);
  const dom = editor.view.nodeDOM(pos);
  if (!node || !(dom instanceof HTMLElement)) return null;
  return { dom, pos, index: editor.state.doc.resolve(pos).index(0), node };
}

/**
 * Position of a block inside the page sheet. offsetTop/Left are not affected by the zoom, so the
 * overlay lines up at every zoom level; we add up offsets because .ProseMirror is itself positioned.
 */
function rect(dom: HTMLElement, page: HTMLElement | null) {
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
function outline(r: ReturnType<typeof rect>) {
  return { top: r.top - 4, left: r.left - 6, width: r.width + 12, height: r.height + 8 };
}

/** Start dragging a new block from the side panel; ProseMirror drops it between blocks. */
export function startBlockDrag(e: DragEvent, editor: Editor, id: string, json: JSONContent[]) {
  const nodes = json.map((j) => editor.schema.nodeFromJSON(j));
  editor.view.dragging = { slice: new Slice(Fragment.fromArray(nodes), 0, 0), move: false };
  e.dataTransfer.effectAllowed = "copy";
  e.dataTransfer.setData(BLOCK_MIME, id);
  e.dataTransfer.setData("text/plain", "");
}
/** "Add blocks" click: the new block goes right after the block with the cursor (never inside it). */
export function insertBlocks(editor: Editor, json: JSONContent[]) {
  const { selection } = editor.state;
  const at = selection.$from.depth > 0 ? selection.$from.after(1) : selection.to;
  editor.chain().insertContentAt(at, json).run();
  const { view } = editor;
  view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(Math.min(at + 1, view.state.doc.content.size)))).scrollIntoView());
  view.focus();
}
export function endBlockDrag(editor: Editor) {
  window.setTimeout(() => {
    editor.view.dragging = null;
  }, 50);
}

export function BlockControls({ editor, pageRef }: { editor: Editor; pageRef: RefObject<HTMLDivElement | null> }) {
  const [, setTick] = useState(0);
  const [hover, setHover] = useState<HTMLElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragFrom = useRef<Block | null>(null);
  const [dropY, setDropY] = useState<number | null>(null);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    editor.on("transaction", bump);
    editor.on("focus", bump);
    editor.on("blur", bump);
    return () => {
      editor.off("transaction", bump);
      editor.off("focus", bump);
      editor.off("blur", bump);
    };
  }, [editor]);

  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    // Hover by row (like PandaDoc): anywhere at the height of a block, including the margin, picks it.
    const move = (e: MouseEvent) => {
      const hit = blockList(editor).find((b) => {
        const r = b.dom.getBoundingClientRect();
        return e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6;
      });
      setHover((prev) => (prev === (hit?.dom ?? null) ? prev : (hit?.dom ?? null)));
    };
    const leave = () => setHover(null);
    page.addEventListener("mousemove", move);
    page.addEventListener("mouseleave", leave);
    return () => {
      page.removeEventListener("mousemove", move);
      page.removeEventListener("mouseleave", leave);
    };
  }, [editor, pageRef]);

  // Blocks can be dropped ANYWHERE on the sheet (empty space below the text, margins …):
  // they go into the nearest gap between blocks, shown by a blue line. Captured before ProseMirror,
  // which would only accept drops right on the text. Inline drags (variables) are left to ProseMirror.
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const blockDrag = () => {
      const d = editor.view.dragging;
      const first = d?.slice.content.firstChild;
      return d && first && (first.type.name === "section" || first.type.name === "pageBreak") ? d : null;
    };
    const gap = (clientY: number) => {
      const list = blockList(editor);
      for (const b of list) {
        const r = b.dom.getBoundingClientRect();
        if (clientY < r.top + r.height / 2) return { pos: b.pos, y: rect(b.dom, page).top - 2 };
      }
      const last = list[list.length - 1];
      return { pos: editor.state.doc.content.size, y: last ? rect(last.dom, page).top + last.dom.offsetHeight + 2 : 0 };
    };
    const over = (e: globalThis.DragEvent) => {
      const d = blockDrag();
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = d.move ? "move" : "copy";
      setDropY(gap(e.clientY).y);
    };
    const leave = (e: globalThis.DragEvent) => {
      if (!page.contains(e.relatedTarget as globalThis.Node | null)) setDropY(null);
    };
    const drop = (e: globalThis.DragEvent) => {
      const d = blockDrag();
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      setDropY(null);
      editor.view.dragging = null;
      let at = gap(e.clientY).pos;
      const tr = editor.state.tr;
      const from = d.move ? dragFrom.current : null;
      if (from) {
        const node = editor.state.doc.nodeAt(from.pos);
        if (!node) return;
        const end = from.pos + node.nodeSize;
        if (at >= from.pos && at <= end) return; // dropped onto itself: nothing to do
        tr.delete(from.pos, end);
        at = tr.mapping.map(at);
      }
      tr.insert(at, d.slice.content);
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at + 1, tr.doc.content.size))));
      editor.view.dispatch(tr.scrollIntoView());
      editor.view.focus();
    };
    const end = () => setDropY(null);
    page.addEventListener("dragover", over, true);
    page.addEventListener("dragleave", leave, true);
    page.addEventListener("drop", drop, true);
    window.addEventListener("dragend", end);
    return () => {
      page.removeEventListener("dragover", over, true);
      page.removeEventListener("dragleave", leave, true);
      page.removeEventListener("drop", drop, true);
      window.removeEventListener("dragend", end);
    };
  }, [editor, pageRef]);

  // The block that holds the cursor (only while the editor has focus).
  const sel = editor.state.selection;
  let selected: Block | null = null;
  if (editor.isFocused) {
    if (sel.$from.depth > 0) selected = blockAtPos(editor, sel.$from.before(1));
    else selected = blockAtPos(editor, sel.from); // node selection (divider, page break) or gap cursor
  }
  const hovered = hover?.isConnected ? (blockList(editor).find((b) => b.dom === hover) ?? null) : null;
  // While dragging keep the handle mounted (removing the drag source cancels the drag), hide the rest.
  const handleFor = dragging ? dragFrom.current : (hovered ?? selected);
  if (dragging) selected = null;
  const page = pageRef.current;
  const hoverRect = hovered && rect(hovered.dom, page);
  const selRect = selected && rect(selected.dom, page);
  const handleRect = handleFor && rect(handleFor.dom, page);

  function onDragStart(e: DragEvent, b: Block) {
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, b.pos)));
    view.dragging = { slice: view.state.selection.content(), move: true };
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData("text/plain", b.node.textContent);
    e.dataTransfer.setDragImage(b.dom, 0, 0);
    dragFrom.current = b;
    setDragging(true);
  }
  function onDragEnd() {
    setDragging(false);
    setHover(null);
    endBlockDrag(editor);
  }

  function act(kind: "up" | "down" | "duplicate" | "delete", b: Block) {
    const { state, view } = editor;
    const { doc } = state;
    const node = doc.child(b.index);
    const end = b.pos + node.nodeSize;
    const tr = state.tr;
    let at = b.pos;
    if (kind === "up") {
      if (b.index === 0) return;
      const prev = doc.child(b.index - 1);
      at = b.pos - prev.nodeSize;
      tr.replaceWith(at, end, Fragment.fromArray([node, prev]));
    } else if (kind === "down") {
      if (b.index >= doc.childCount - 1) return;
      const next = doc.child(b.index + 1);
      tr.replaceWith(b.pos, end + next.nodeSize, Fragment.fromArray([next, node]));
      at = b.pos + next.nodeSize;
    } else if (kind === "duplicate") {
      // A copy gets its own field ids (two fields must never share one).
      const fields = ((node.attrs["fields"] as { id: string }[] | null) ?? []).map((f) => ({ ...f, id: "f" + Math.random().toString(36).slice(2, 10) }));
      tr.insert(end, node.type.name === "section" ? node.type.create({ ...node.attrs, fields }, node.content, node.marks) : node);
      at = end;
    } else if (doc.childCount === 1) {
      tr.replaceWith(0, end, state.schema.nodes["section"]!.create(null, state.schema.nodes["paragraph"]!.create()));
      at = 0;
    } else {
      tr.delete(b.pos, end);
      at = Math.min(b.pos, tr.doc.content.size);
    }
    if (kind !== "delete" && node.isAtom) tr.setSelection(NodeSelection.create(tr.doc, at));
    else tr.setSelection(Selection.near(tr.doc.resolve(kind === "delete" ? at : Math.min(at + 1, tr.doc.content.size))));
    view.dispatch(tr.scrollIntoView());
    view.focus();
  }

  const keep = (e: { preventDefault: () => void }) => e.preventDefault(); // don't steal focus from the editor
  const first = blockList(editor)[0];
  const lineBox = first ? rect(first.dom, page) : null;
  return (
    <>
      {dropY !== null && lineBox && <div className="blk-drop" style={{ top: dropY - 1, left: lineBox.left - 6, width: lineBox.width + 12 }} aria-hidden />}
      {!dragging && hovered && hovered.dom !== selected?.dom && <div className="blk-hover" style={outline(hoverRect!)} aria-hidden />}
      {selected && <div className="blk-selected" style={outline(selRect!)} aria-hidden />}
      {/* One handle element that is never remounted (a remount mid-drag cancels the browser drag). */}
      <span
        className={`blk-handle ${dragging ? "dragging" : ""} ${handleFor ? "" : "hidden-handle"}`}
        style={handleRect ? { top: handleRect.top + Math.min(handleRect.height / 2 - 12, 6), left: handleRect.left - 30 } : undefined}
        draggable={!!handleFor}
        onDragStart={(e) => handleFor && onDragStart(e, handleFor)}
        onDragEnd={onDragEnd}
        title="Drag to move"
        aria-label="Drag to move this block"
        aria-hidden={!handleFor}
      >
        <GripVertical size={14} />
      </span>
      {selected && (
        <div
          className="blk-toolbar"
          style={{ top: Math.max(-36, selRect!.top - 44), left: selRect!.left + selRect!.width / 2 }}
          onMouseDown={keep}
          role="toolbar"
          aria-label="Block actions"
        >
          <button type="button" title="Move up" aria-label="Move up" disabled={selected.index === 0} onClick={() => act("up", selected)}>
            <ArrowUp size={15} />
          </button>
          <button
            type="button"
            title="Move down"
            aria-label="Move down"
            disabled={selected.index >= editor.state.doc.childCount - 1}
            onClick={() => act("down", selected)}
          >
            <ArrowDown size={15} />
          </button>
          <button type="button" title="Duplicate" aria-label="Duplicate" onClick={() => act("duplicate", selected)}>
            <Copy size={15} />
          </button>
          <span className="blk-toolbar-sep" />
          <button type="button" className="danger" title="Delete block" aria-label="Delete block" onClick={() => act("delete", selected)}>
            <Trash2 size={15} />
          </button>
        </div>
      )}
    </>
  );
}
