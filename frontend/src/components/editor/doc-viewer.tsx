/**
 * Read-only document view for editor templates — the signing page, the print page Chromium turns into the PDF,
 * and staff previews all use it, so everyone sees exactly the same layout (ROADMAP 14.2).
 *  - [Variables] are swapped for their values (kept as chips where no value is known yet)
 *  - fields are drawn by the caller (`renderField`) at their block position, like the editor
 *  - "print" mode: no screen chrome; the page box becomes the @page size + margins (Chromium does page flow)
 *  - "screen" mode: dashed lines show where automatic page breaks will fall in the PDF; scales to fit phones
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { PAGE_MM, withDefaults, type PageSettings } from "@/api/documents";
import { documentExtensions, toBlocks } from "./extensions";
import { designStyle } from "./design/design";
import { pageChromeKey } from "./design/page-chrome";
import type { DocField } from "./fields/fields";
import { PageFlowMarkers } from "./page-flow";
import "./document.css";

const MM = 96 / 25.4;

/** Replace variable chips with their values (same marks as the chip had). */
export function fillVariables(node: JSONContent, values: Record<string, string>): JSONContent {
  if (node.type === "variable") {
    const v = values[String(node.attrs?.["name"] ?? "")];
    return v ? { type: "text", text: v, ...(node.marks ? { marks: node.marks } : {}) } : node;
  }
  if (!node.content) return node;
  return { ...node, content: node.content.map((c) => fillVariables(c, values)) };
}

export type FieldBox = { top: number; left: number; width: number; height: number };

export function DocViewer({
  content,
  pageSettings,
  variables = {},
  renderField,
  mode = "screen",
  fitWidth = true,
  onReady,
}: {
  content: JSONContent;
  pageSettings: Partial<PageSettings>;
  variables?: Record<string, string>;
  renderField?: (f: DocField, box: FieldBox) => ReactNode;
  mode?: "screen" | "print";
  fitWidth?: boolean;
  onReady?: () => void;
}) {
  const page = useMemo(() => withDefaults(pageSettings), [pageSettings]);
  const filled = useMemo(() => fillVariables(toBlocks(content as { type?: string; content?: unknown[] }) as JSONContent, variables), [content, variables]);
  const editor = useEditor({
    extensions: documentExtensions(),
    content: filled,
    editable: false,
    immediatelyRender: false,
    editorProps: { attributes: { class: "doc-content" } },
  });
  const sheet = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState(0);
  const [scale, setScale] = useState(1);

  // header / footer (screen only — Chromium draws them on every printed page), table of contents styles
  useEffect(() => {
    if (!editor) return;
    const st = (editor.storage as unknown as { pageChrome: { design: unknown; onOpen: (() => void) | undefined } }).pageChrome;
    const d = page.design ?? {};
    const fill = (hf: Record<string, unknown> | undefined) =>
      hf ? { ...hf, ...Object.fromEntries(["left", "center", "right"].map((k) => [k, String(hf[k] ?? "").replace(/\[([^\]]+)\]/g, (m, n) => variables[n] ?? m)])) } : hf;
    st.design = mode === "print" ? { ...d, header: undefined, footer: undefined } : { ...d, header: fill(d.header as Record<string, unknown>), footer: fill(d.footer as Record<string, unknown>) };
    st.onOpen = undefined;
    editor.view.dispatch(editor.state.tr.setMeta(pageChromeKey, true).setMeta("addToHistory", false));
  }, [editor, page.design, variables, mode]);

  // redraw fields when the text reflows; tell the print page when everything (pictures too) is laid out
  useEffect(() => {
    if (!editor) return;
    const bump = () => setTick((t) => t + 1);
    const ro = new ResizeObserver(bump);
    ro.observe(editor.view.dom);
    let alive = true;
    void (async () => {
      const imgs = [...editor.view.dom.querySelectorAll("img")];
      await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => ((i.onload = r), (i.onerror = r))))));
      await document.fonts?.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (alive) {
        bump();
        onReady?.();
      }
    })();
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [editor, onReady]);

  const size = PAGE_MM[page.size];
  const pageW = (page.orientation === "landscape" ? size.h : size.w) * MM;
  const pageH = (page.orientation === "landscape" ? size.w : size.h) * MM;

  // phones: scale the page down to the screen width
  useEffect(() => {
    if (mode === "print" || !fitWidth || !wrap.current) return;
    const el = wrap.current;
    const fit = () => setScale(Math.min(1, (el.clientWidth - 2) / pageW));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, fitWidth, pageW]);

  const design = designStyle(page.design);
  const m = page.margins;
  const style: CSSProperties = {
    ...design.vars,
    ["--doc-font" as string]: `"${page.fontFamily}", "DM Sans", sans-serif`,
    ["--doc-size" as string]: page.fontSize,
    ["--doc-color" as string]: page.color,
    ["--doc-line" as string]: page.lineHeight,
    ["--doc-margin-x" as string]: `${m.left * MM}px`,
    ["--doc-margin-r" as string]: `${m.right * MM}px`,
    ...(mode === "print"
      ? { width: pageW - (m.left + m.right) * MM, padding: 0 }
      : { width: pageW, minHeight: pageH, padding: `${m.top * MM}px ${m.right * MM}px ${m.bottom * MM}px ${m.left * MM}px` }),
  };

  // Fields live inside their own block (block + (x, y), like the editor) so they move with it — also when the
  // print engine pushes a block onto the next page.
  const groups: { el: HTMLElement; fields: DocField[] }[] = [];
  if (editor && renderField) {
    void tick;
    editor.state.doc.forEach((node, pos) => {
      if (node.type.name !== "section") return;
      const fields = (node.attrs["fields"] as DocField[] | null) ?? [];
      if (!fields.length) return;
      const dom = editor.view.nodeDOM(pos);
      if (!(dom instanceof HTMLElement)) return;
      let layer = dom.querySelector<HTMLElement>(":scope > .docv-fields");
      if (!layer) {
        layer = document.createElement("div");
        layer.className = "docv-fields";
        layer.contentEditable = "false";
        dom.appendChild(layer);
      }
      groups.push({ el: layer, fields });
    });
  }

  return (
    <div ref={wrap} className={`docv docv-${mode}`}>
      {mode === "print" && (
        <style>{`@page { size: ${pageW / MM}mm ${pageH / MM}mm; margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm; } html, body { margin: 0; background: #fff; }`}</style>
      )}
      <div style={mode === "screen" && scale < 1 ? { zoom: scale } : undefined}>
        <div ref={sheet} className={`doc-page docv-sheet ${mode === "print" ? "print" : ""}`} {...design.attrs} style={style}>
          <EditorContent editor={editor} />
          {groups.map(({ el, fields }) =>
            createPortal(
              fields.map((f) => (
                <div key={f.id} className="docv-field" style={{ top: f.y, left: f.x, width: f.w, height: f.h }}>
                  {renderField?.(f, { top: f.y, left: f.x, width: f.w, height: f.h })}
                </div>
              )),
              el,
            ),
          )}
          {mode === "screen" && editor && <PageFlowMarkers editor={editor} sheetRef={sheet} contentHeight={pageH - (m.top + m.bottom) * MM} padTop={m.top * MM} tick={tick} />}
        </div>
      </div>
    </div>
  );
}
