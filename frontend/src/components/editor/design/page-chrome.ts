/**
 * Header and footer (Design → Page → Header and Footer): drawn at the top of every page and at the end of every page
 * (pages end at page breaks until automatic page flow arrives). Not part of the document text — staff change it
 * in the Design panel; [Variables] are filled in when the document is created.
 */
import { Extension } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Design, HeaderFooter } from "./design";

export const pageChromeKey = new PluginKey("pageChrome");

declare module "@tiptap/react" {
  interface Storage {
    pageChrome: { design: Design | undefined; onOpen: (() => void) | undefined };
  }
}

function render(kind: "head" | "foot", hf: HeaderFooter, page: number, pages: number, onOpen?: () => void) {
  const el = document.createElement("div");
  el.className = `doc-hf ${kind}${hf.border ? " border" : ""}`;
  el.contentEditable = "false";
  el.title = "Header and footer — change them in Design → Page → Header and Footer";
  const t = hf.typo;
  if (t?.size) el.style.setProperty("--hf-size", `${t.size}px`);
  if (t?.color) el.style.setProperty("--hf-color", t.color);
  if (t?.font) el.style.setProperty("--hf-font", `"${t.font}", sans-serif`);
  if (t?.bold) el.style.fontWeight = "700";
  if (t?.italic) el.style.fontStyle = "italic";
  const fill = (s: string | undefined) => (s ?? "").replace(/\{page\}/gi, String(page)).replace(/\{pages\}/gi, String(pages));
  const right = hf.right || (kind === "foot" && hf.pageNumbers ? `Page {page} of {pages}` : "");
  for (const text of [hf.left, hf.center, right]) {
    const span = document.createElement("span");
    span.textContent = fill(text);
    el.appendChild(span);
  }
  if (onOpen) el.addEventListener("mousedown", (e) => (e.preventDefault(), onOpen()));
  return el;
}

export const PageChrome = Extension.create({
  name: "pageChrome",
  addStorage() {
    return { design: undefined as Design | undefined, onOpen: undefined as (() => void) | undefined };
  },
  addProseMirrorPlugins() {
    const storage = this.storage as { design: Design | undefined; onOpen: (() => void) | undefined };
    return [
      new Plugin({
        key: pageChromeKey,
        props: {
          decorations(state) {
            const head = storage.design?.header;
            const foot = storage.design?.footer;
            const showHead = !!head?.enabled;
            const showFoot = !!foot?.enabled;
            if (!showHead && !showFoot) return null;
            const breaks: number[] = [];
            state.doc.forEach((n, pos) => n.type.name === "pageBreak" && breaks.push(pos));
            const pages = breaks.length + 1;
            const decos: Decoration[] = [];
            const sig = JSON.stringify([head, foot, pages]);
            const add = (pos: number, kind: "head" | "foot", page: number, side: number) => {
              const hf = kind === "head" ? head! : foot!;
              if (hf.skipFirstPage && page === 1) return;
              decos.push(Decoration.widget(pos, () => render(kind, hf, page, pages, storage.onOpen), { side, key: `${kind}${page}${sig}`, ignoreSelection: true }));
            };
            // page 1 starts at 0; page k+1 starts after the k-th page break, ends before it
            const starts = [0, ...breaks.map((b) => b + (state.doc.nodeAt(b)?.nodeSize ?? 1))];
            const ends = [...breaks, state.doc.content.size];
            for (let i = 0; i < pages; i++) {
              if (showHead) add(starts[i]!, "head", i + 1, -1);
              if (showFoot) add(ends[i]!, "foot", i + 1, 1);
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});
