/**
 * Table of contents block (PandaDoc): lists the document's headings with their page number (pages end at
 * page breaks) and keeps itself up to date. Style: Design → Tables → Table of contents.
 */
import { Node, mergeAttributes, NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type NodeViewProps } from "@tiptap/react";
import type { Editor } from "@tiptap/react";
import type { Design } from "./design";

export type TocEntry = { level: number; text: string; page: number; pos: number };

export function tocEntries(editor: Editor, maxLevel: number): TocEntry[] {
  const out: TocEntry[] = [];
  let page = 1;
  editor.state.doc.forEach((top, offset) => {
    if (top.type.name === "pageBreak") {
      page++;
      return;
    }
    top.descendants((n, pos) => {
      if (n.type.name === "heading" && n.attrs["level"] <= maxLevel && n.textContent.trim()) {
        out.push({ level: n.attrs["level"], text: n.textContent.trim(), page, pos: offset + 1 + pos });
      }
      return n.type.name !== "table"; // headings inside tables don't count
    });
  });
  return out;
}

function TocView({ editor, node }: NodeViewProps) {
  const design = (editor.storage as { pageChrome?: { design?: Design } }).pageChrome?.design;
  const levels = design?.toc?.levels ?? 3;
  const numbers = design?.toc?.pageNumbers ?? true;
  const entries = useEditorState({ editor, selector: ({ editor: e }) => (e ? JSON.stringify(tocEntries(e, levels)) : "[]") });
  const list: TocEntry[] = JSON.parse(entries);
  const go = (pos: number) => {
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  return (
    <NodeViewWrapper className="toc" data-toc="" contentEditable={false}>
      {node.attrs["title"] && <div className="toc-title">{node.attrs["title"]}</div>}
      {list.length === 0 && <div className="toc-empty">Add headings (Heading 1–{levels}) and they appear here.</div>}
      {list.map((e, i) => (
        <a
          key={i}
          href={`#h${i}`}
          className={`toc-row l${e.level}`}
          onClick={(ev) => {
            ev.preventDefault();
            go(e.pos);
          }}
        >
          <span>{e.text}</span>
          {numbers && <span className="toc-fill" />}
          {numbers && <span>{e.page}</span>}
        </a>
      ))}
    </NodeViewWrapper>
  );
}

export const TableOfContents = Node.create({
  name: "tableOfContents",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { title: { default: "Table of contents" } };
  },
  parseHTML: () => [{ tag: "div[data-toc]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-toc": "", class: "toc" })],
  addNodeView() {
    return ReactNodeViewRenderer(TocView);
  },
});
