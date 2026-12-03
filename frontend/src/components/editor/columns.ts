/**
 * Columns: 2 or 3 pieces of text next to each other inside one block. The widths are grid tracks ("1fr 2fr"),
 * so the editor, the signing page and the PDF share one line of CSS (document-content.css).
 */
import { Node, mergeAttributes, type Editor, type JSONContent } from "@tiptap/react";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";

export const COLUMN_LAYOUTS = [
  { id: "1fr 1fr", label: "2 equal" },
  { id: "1fr 2fr", label: "Wide right" },
  { id: "2fr 1fr", label: "Wide left" },
  { id: "1fr 1fr 1fr", label: "3 equal" },
] as const;
const known = (v: unknown) => (COLUMN_LAYOUTS.some((l) => l.id === v) ? (v as string) : "1fr 1fr");

export const Columns = Node.create({
  name: "columns",
  group: "block",
  content: "column{2,3}",
  isolating: true,
  addAttributes() {
    return {
      layout: {
        default: "1fr 1fr",
        parseHTML: (el: HTMLElement) => known(el.getAttribute("data-columns")),
        renderHTML: (a: { layout?: string }) => ({ "data-columns": known(a.layout), style: `grid-template-columns: ${known(a.layout).replaceAll("1fr", "minmax(0, 1fr)").replaceAll("2fr", "minmax(0, 2fr)")}` }),
      },
    };
  },
  parseHTML: () => [{ tag: "div[data-columns]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { class: "doc-columns" }), 0],
});

export const Column = Node.create({
  name: "column",
  content: "block+",
  isolating: true,
  parseHTML: () => [{ tag: "div[data-column]" }],
  renderHTML: () => ["div", { "data-column": "", class: "doc-column" }, 0],
});

export const columnsJSON = (...cols: JSONContent[][]): JSONContent => ({
  type: "columns",
  attrs: { layout: cols.length === 3 ? "1fr 1fr 1fr" : "1fr 1fr" },
  content: cols.map((content) => ({ type: "column", content })),
});

/** The columns around the cursor. */
export function columnsAt(editor: Editor): { pos: number; node: PMNode } | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "columns") return { pos: $from.before(d), node: $from.node(d) };
  return null;
}

/** Change the layout; going from 3 to 2 columns keeps the third one's text (it moves under the second). */
export function setColumns(editor: Editor, layout: string) {
  const hit = columnsAt(editor);
  if (!hit) return;
  const want = layout.split(" ").length;
  const cols: PMNode[] = [];
  hit.node.forEach((c) => cols.push(c));
  const type = editor.schema.nodes["column"]!;
  while (cols.length < want) cols.push(type.createAndFill()!);
  while (cols.length > want) {
    const last = cols.pop()!;
    const empty = last.childCount === 1 && last.firstChild?.type.name === "paragraph" && last.firstChild.childCount === 0;
    if (!empty) cols.push(type.create(null, cols.pop()!.content.append(last.content)));
  }
  editor.view.dispatch(editor.state.tr.replaceWith(hit.pos, hit.pos + hit.node.nodeSize, hit.node.type.create({ layout }, Fragment.fromArray(cols))));
  editor.chain().focus(hit.pos + 3).run();
}
