/**
 * TipTap set-up for editor templates (free / MIT parts only — no TipTap Pro).
 * The same node names are rendered by the backend for the signing page and the PDF (ROADMAP 14.2),
 * so add new nodes in both places.
 */
import { Extension, Node, ReactNodeViewRenderer, mergeAttributes, type Extensions } from "@tiptap/react";
import { PricingView } from "./pricing/pricing-view";
import { Variable } from "./variables";
import Image from "@tiptap/extension-image";
import { resolveAsset, unresolveAsset } from "./images";
import { ImageSlot, TemplateMeta } from "./image-slot";
import { Column, Columns } from "./columns";
import { VideoBlock } from "./video";

/** Pictures: inline in a paragraph (so the paragraph's alignment moves it), resizable by the corners. */
const DocImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        parseHTML: (el: HTMLElement) => unresolveAsset(el.getAttribute("src")),
        renderHTML: (a: { src?: string | null }) => ({ src: resolveAsset(a.src) }),
      },
    };
  },
}).configure({
  inline: true,
  allowBase64: false,
  resize: { enabled: true, directions: ["top-left", "top-right", "bottom-left", "bottom-right"], minWidth: 24, minHeight: 24, alwaysPreserveAspectRatio: true },
});
import StarterKit from "@tiptap/starter-kit";
import { TextStyleKit } from "@tiptap/extension-text-style";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import { TableKit, TableCell, TableHeader } from "@tiptap/extension-table";
import { TableOfContents } from "./design/toc";
import { PageChrome } from "./design/page-chrome";
import { Placeholder } from "@tiptap/extensions";

declare module "@tiptap/react" {
  interface Commands<ReturnType> {
    pageBreak: { setPageBreak: () => ReturnType };
  }
}

/**
 * The page is a list of blocks (PandaDoc style): a block holds text, lists, tables …
 * Enter adds a new line *inside* the block; new blocks come only from "Add blocks".
 */
export const Doc = Node.create({ name: "doc", topNode: true, content: "(section | pageBreak)+" });
export const Section = Node.create({
  name: "section",
  content: "block+",
  defining: true,
  isolating: true, // Backspace/Delete never merge two blocks (use the block toolbar to delete)
  addAttributes() {
    return {
      // Floating fields anchored to this block (fields/fields.ts).
      fields: {
        default: [],
        parseHTML: (el: HTMLElement) => JSON.parse(el.getAttribute("data-fields") || "[]"),
        renderHTML: (a: { fields?: unknown[] }) => (a.fields?.length ? { "data-fields": JSON.stringify(a.fields) } : {}),
      },
    };
  },
  parseHTML: () => [{ tag: "div[data-block]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-block": "", class: "doc-block" }), 0],
});

/** Older saves had text straight on the page — wrap each piece in its own block. */
export function toBlocks(content: { type?: string; content?: unknown[] } | null | undefined) {
  const nodes = (content?.type === "doc" && Array.isArray(content.content) ? content.content : []) as { type?: string }[];
  const out = nodes.map((n) => (n.type === "section" || n.type === "pageBreak" ? n : { type: "section", content: [n] }));
  if (!out.some((n) => n.type === "section")) out.push({ type: "section", content: [{ type: "paragraph" }] });
  return { type: "doc", content: out };
}

/** Table cells with a background colour (PandaDoc's coloured header rows). */
const cellColor = {
  backgroundColor: {
    default: null,
    parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
    renderHTML: (a: { backgroundColor?: string | null }) => (a.backgroundColor ? { style: `background-color: ${a.backgroundColor}` } : {}),
  },
  // PandaDoc tables set their own cell padding and border colour (imported templates keep them).
  padding: {
    default: null,
    parseHTML: (el: HTMLElement) => (el.dataset["pad"] ? Number(el.dataset["pad"]) : null),
    renderHTML: (a: { padding?: number | null }) => (a.padding != null ? { "data-pad": a.padding, style: `padding: ${a.padding}px` } : {}),
  },
  borderColor: {
    default: null,
    parseHTML: (el: HTMLElement) => el.dataset["border"] || null,
    renderHTML: (a: { borderColor?: string | null }) => (a.borderColor ? { "data-border": a.borderColor, style: `border-color: ${a.borderColor}` } : {}),
  },
};
const ColorCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellColor }; } });
const ColorHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellColor }; } });

/**
 * Paragraph formatting PandaDoc templates use (and the PandaDoc importer fills in): line spacing,
 * space before/after (px), indents (px) and a background colour (grey panels).
 */
const pxAttr = (css: string, name: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => {
    const v = parseFloat(el.style.getPropertyValue(css));
    return Number.isFinite(v) ? v : null;
  },
  renderHTML: (a: Record<string, unknown>) => (a[name] != null ? { style: `${css}: ${a[name]}px` } : {}),
});
export const ParagraphFormat = Extension.create({
  name: "paragraphFormat",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (el: HTMLElement) => el.style.lineHeight || null,
            renderHTML: (a: Record<string, unknown>) => (a["lineHeight"] ? { style: `line-height: ${a["lineHeight"]}` } : {}),
          },
          spaceBefore: pxAttr("margin-top", "spaceBefore"),
          spaceAfter: pxAttr("margin-bottom", "spaceAfter"),
          indentLeft: pxAttr("margin-left", "indentLeft"),
          indentRight: pxAttr("margin-right", "indentRight"),
          indentFirst: pxAttr("text-indent", "indentFirst"),
          indentHanging: {
            default: null,
            parseHTML: () => null,
            renderHTML: (a: Record<string, unknown>) => (a["indentHanging"] != null ? { style: `text-indent: -${a["indentHanging"]}px; padding-left: ${a["indentHanging"]}px` } : {}),
          },
          background: {
            default: null,
            parseHTML: (el: HTMLElement) => el.style.backgroundColor || null,
            renderHTML: (a: Record<string, unknown>) => (a["background"] ? { style: `background-color: ${a["background"]}` } : {}),
          },
        },
      },
    ];
  },
});

/** PandaDoc pricing table: rows, hidden tax/discount columns, summary lines and a live total (pricing/). */
export const PricingTable = Node.create({
  name: "pricingTable",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      data: {
        default: null,
        parseHTML: (el: HTMLElement) => JSON.parse(el.getAttribute("data-pricing") || "null"),
        renderHTML: (a: { data?: unknown }) => ({ "data-pricing": JSON.stringify(a.data ?? null) }),
      },
    };
  },
  parseHTML: () => [{ tag: "div[data-pricing]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { class: "pricing-table" })],
  addNodeView() {
    return ReactNodeViewRenderer(PricingView);
  },
});

/** Forces the next content onto a new page (shown as a gap between two sheets in the editor). */
export const PageBreak = Node.create({
  name: "pageBreak",
  group: "pageLevel",
  atom: true,
  selectable: true,
  parseHTML: () => [{ tag: "div[data-page-break]" }],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-page-break": "", class: "doc-page-break" }),
    ["span", {}, "Page break"],
  ],
  addCommands() {
    return {
      setPageBreak:
        () =>
        ({ state, chain }) => {
          const { selection } = state;
          const at = selection.$from.depth > 0 ? selection.$from.after(1) : selection.to;
          return chain()
            .insertContentAt(at, [{ type: this.name }, { type: "section", content: [{ type: "paragraph" }] }])
            .setTextSelection(at + 3)
            .run();
        },
    };
  },
  addKeyboardShortcuts() {
    return { "Mod-Enter": () => this.editor.commands.setPageBreak() };
  },
});

export function documentExtensions(): Extensions {
  return [
    Doc,
    Section,
    StarterKit.configure({
      document: false,
      heading: { levels: [1, 2, 3, 4] },
      link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
      dropcursor: { color: "#2563eb", width: 3 },
    }),
    TextStyleKit,
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    Highlight.configure({ multicolor: true }),
    TableKit.configure({ table: { resizable: true, allowTableNodeSelection: true }, tableCell: false, tableHeader: false }),
    ColorCell,
    ColorHeader,
    Placeholder.configure({
      placeholder: ({ node }) => (node.type.name === "heading" ? "Heading" : "Type here, or add a block from the right panel…"),
      showOnlyCurrent: true,
    }),
    PageBreak,
    PricingTable,
    ParagraphFormat,
    Variable,
    DocImage,
    ImageSlot,
    Columns,
    Column,
    VideoBlock,
    TemplateMeta,
    TableOfContents,
    PageChrome,
  ];
}

export const FONT_FAMILIES = [
  "DM Sans",
  "Manrope",
  "Arial",
  "Helvetica",
  "Times New Roman",
  "Georgia",
  "Garamond",
  "Verdana",
  "Tahoma",
  "Courier New",
];
/** px like PandaDoc's size box (PandaDoc body text = Arial 15). */
export const FONT_SIZES = ["8px", "9px", "10px", "11px", "12px", "13px", "14px", "15px", "16px", "18px", "20px", "21px", "22px", "24px", "26px", "28px", "30px", "32px", "36px", "40px", "48px", "56px", "64px", "72px"];
export const LINE_HEIGHTS = ["1", "1.15", "1.3", "1.5", "1.75", "2"];
export const TEXT_COLORS = [
  "#111827", "#374151", "#6b7280", "#9ca3af", "#ffffff",
  "#b91c1c", "#c2410c", "#a16207", "#15803d", "#0e7490",
  "#1d4ed8", "#4338ca", "#7e22ce", "#be185d", "#1e3a8a",
];
export const CELL_COLORS = ["#a5f0fc", "#bae6fd", "#dbeafe", "#dcfce7", "#fef9c3", "#ffedd5", "#fce7f3", "#ede9fe", "#f1f5f9", "#e5e7eb"];
export const HIGHLIGHTS = ["#fef08a", "#bbf7d0", "#bae6fd", "#ddd6fe", "#fbcfe8", "#fed7aa", "#e5e7eb", "#a5f3fc"];
