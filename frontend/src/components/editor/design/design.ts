/**
 * Design (PandaDoc "Design" panel): theme colour, typography, table / pricing table / table of contents styles,
 * page background, header and footer. Stored in page settings `design`; turned into CSS variables on the page
 * (document-content.css reads them, with PandaDoc's look as the fallback). Same values drive signing page + PDF.
 */
export type TextTransform = "none" | "uppercase" | "lowercase" | "capitalize";
export type Align = "left" | "center" | "right" | "justify";

/** One typography block (PandaDoc: Font, Color, Font size, Text style, Capitalization, Line spacing, Alignment). */
export type Typo = {
  font?: string | undefined;
  color?: string | undefined;
  size?: number | undefined; // px
  bold?: boolean | undefined;
  italic?: boolean | undefined;
  underline?: boolean | undefined;
  transform?: TextTransform | undefined;
  lineHeight?: number | undefined;
  align?: Align | undefined;
};

export type TableStyle = {
  headerBg?: string | undefined;
  header?: Typo | undefined;
  sectionHeader?: Typo | undefined; // pricing table section rows
  text?: Typo | undefined;
  description?: Typo | undefined; // pricing table item description
  borderH?: boolean | undefined;
  borderV?: boolean | undefined;
  borderOutline?: boolean | undefined;
  borderStyle?: "solid" | "dashed" | "dotted" | undefined;
  borderWidth?: number | undefined;
  borderColor?: string | undefined;
  rowColor?: string | undefined;
  altRowColor?: string | undefined;
  padding?: number | undefined;
};

export type TocStyle = {
  entry?: Typo | undefined;
  pageNumbers?: boolean | undefined;
  dots?: boolean | undefined;
  levels?: 1 | 2 | 3 | undefined;
};

export type HeaderFooter = {
  enabled?: boolean | undefined;
  left?: string | undefined;
  center?: string | undefined;
  right?: string | undefined;
  /** Footer: "Page 1 of 3" on the right when no text is set there. */
  pageNumbers?: boolean | undefined;
  skipFirstPage?: boolean | undefined;
  typo?: Typo | undefined;
  border?: boolean | undefined;
};

export type Design = {
  themeId?: string | undefined; // saved theme this design started from ("" = Basic)
  themeColor?: string | undefined;
  h1?: Typo | undefined;
  h2?: Typo | undefined;
  h3?: Typo | undefined;
  text?: Typo | undefined; // extras on top of the page's default font/size/colour/line spacing
  table?: TableStyle | undefined;
  pricing?: TableStyle | undefined;
  toc?: TocStyle | undefined;
  background?: string | undefined;
  header?: HeaderFooter | undefined;
  footer?: HeaderFooter | undefined;
};

/** PandaDoc "Basic" theme values, shown as placeholders so staff see what applies when a box is empty. */
export const BASIC = {
  themeColor: "#1b58c5",
  h1: { size: 32, bold: true, lineHeight: 1.25 },
  h2: { size: 24, bold: true, lineHeight: 1.25 },
  h3: { size: 19.5, bold: true, lineHeight: 1.25 },
  table: { headerBg: "#efefef", borderColor: "#666666", borderWidth: 1, padding: 7 },
  pricing: { headerBg: "#efefef", borderColor: "#666666", borderWidth: 1, padding: 7 },
} as const;

type Vars = Record<string, string>;

function typoVars(prefix: string, t: Typo | undefined, out: Vars) {
  if (!t) return;
  if (t.font) out[`--${prefix}-font`] = `"${t.font}", "DM Sans", sans-serif`;
  if (t.color) out[`--${prefix}-color`] = t.color;
  if (t.size) out[`--${prefix}-size`] = `${t.size}px`;
  if (t.bold !== undefined) out[`--${prefix}-weight`] = t.bold ? "700" : "400";
  if (t.italic !== undefined) out[`--${prefix}-style`] = t.italic ? "italic" : "normal";
  if (t.underline !== undefined) out[`--${prefix}-deco`] = t.underline ? "underline" : "none";
  if (t.transform) out[`--${prefix}-transform`] = t.transform;
  if (t.lineHeight) out[`--${prefix}-line`] = String(t.lineHeight);
  if (t.align) out[`--${prefix}-align`] = t.align;
}

function tableVars(p: string, t: TableStyle | undefined, out: Vars, attrs: Record<string, string>) {
  if (!t) return;
  if (t.headerBg) out[`--${p}-head-bg`] = t.headerBg;
  typoVars(`${p}-head`, t.header, out);
  typoVars(`${p}-sec`, t.sectionHeader, out);
  typoVars(`${p}-text`, t.text, out);
  typoVars(`${p}-desc`, t.description, out);
  if (t.borderStyle) out[`--${p}-bs`] = t.borderStyle;
  if (t.borderWidth !== undefined) out[`--${p}-bw`] = `${t.borderWidth}px`;
  if (t.borderColor) out[`--${p}-bc`] = t.borderColor;
  if (t.rowColor) out[`--${p}-row`] = t.rowColor;
  if (t.altRowColor) out[`--${p}-alt`] = t.altRowColor;
  if (t.padding !== undefined) out[`--${p}-pad`] = `${t.padding}px`;
  if (t.borderH === false) attrs[`data-${p}-h`] = "off";
  if (t.borderV === false) attrs[`data-${p}-v`] = "off";
  if (t.borderOutline === false) attrs[`data-${p}-o`] = "off";
}

/** CSS variables + data attributes for the page element. */
export function designStyle(d: Design | undefined): { vars: Vars; attrs: Record<string, string> } {
  const vars: Vars = {};
  const attrs: Record<string, string> = {};
  if (!d) return { vars, attrs };
  if (d.themeColor) vars["--theme-color"] = d.themeColor;
  typoVars("h1", d.h1, vars);
  typoVars("h2", d.h2, vars);
  typoVars("h3", d.h3, vars);
  typoVars("text", d.text, vars);
  tableVars("tb", d.table, vars, attrs);
  tableVars("pt", d.pricing, vars, attrs);
  typoVars("toc", d.toc?.entry, vars);
  if (d.toc?.dots === false) attrs["data-toc-dots"] = "off";
  if (d.background) vars["--page-bg"] = d.background;
  return { vars, attrs };
}

/** Values shown in the header / footer: variables in [brackets] stay as chips until the document is created. */
export function headerFooterText(text: string | undefined, page: number, pages: number) {
  return (text ?? "").replace(/\{page\}/gi, String(page)).replace(/\{pages\}/gi, String(pages));
}
