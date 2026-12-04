/**
 * Which question does a box answer? Boxes in editor templates often have no label of their own (PandaDoc didn't need
 * one), so we read the document the way a person does: the text before the box on its line or in its table row,
 * next to a tick box, or else the line above.
 */
const BLANK = /^[\s_.…|=:–—-]*$/;
const MAX = 180;

type Word = { text: string; left: number; right: number; top: number; bottom: number; block: Element };

const tidy = (s: string) =>
  s
    .replace(/_{2,}|\.{4,}|…{2,}/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s|=:,;)•·●*–—-]+|[\s|=:,;(–—-]+$/g, "")
    .trim();
/** Long text: the end is closest to the box. */
const short = (s: string) => {
  const t = tidy(s);
  if (t.length <= MAX) return t;
  const cut = t.slice(-MAX);
  const sentence = cut.search(/[.!?]\s+\S/);
  return sentence >= 0 && sentence < MAX - 40 ? cut.slice(sentence + 1).trim() : `…${cut.slice(cut.indexOf(" ") + 1)}`;
};
const useful = (s: string) => /[\p{L}\p{N}]{2,}|\p{Script=Han}/u.test(tidy(s));
const join = (ws: Word[]) => ws.map((w) => w.text).join(" ");

function wordsIn(root: Element): Word[] {
  const out: Word[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(".docv-fields, .doc-hf, style") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const block = n.parentElement?.closest("p, li, h1, h2, h3, h4, h5, h6, td, th") ?? root;
    for (const m of (n.textContent ?? "").matchAll(/\S+/g)) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (r.width) out.push({ text: m[0], left: r.left, right: r.right, top: r.top, bottom: r.bottom, block });
    }
  }
  return out;
}

export function findQuestions(doc: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  const cache = new Map<Element, Word[]>();
  const words = (el: Element) => cache.get(el) ?? (cache.set(el, wordsIn(el)), cache.get(el)!);
  for (const layer of doc.querySelectorAll<HTMLElement>(".docv-fields")) {
    const section = layer.parentElement;
    if (!section) continue;
    const boxes = [...layer.querySelectorAll<HTMLElement>("[data-field-id]")].map((el) => ({ el, r: el.getBoundingClientRect() }));
    const cells = [...section.querySelectorAll<HTMLElement>("td, th")].map((el) => ({ el, r: el.getBoundingClientRect() }));
    for (const { el, r } of boxes) {
      const q = ask(section, el.dataset["fieldType"] ?? "", r, boxes.map((b) => b.r).filter((b) => b !== r), cells, words);
      if (q) out[el.dataset["fieldId"]!] = q;
    }
  }
  return out;
}

function ask(
  section: Element,
  type: string,
  box: DOMRect,
  others: DOMRect[],
  cells: { el: HTMLElement; r: DOMRect }[],
  words: (el: Element) => Word[],
): string {
  const midX = box.left + Math.min(box.width / 2, 20);
  const midY = box.top + box.height / 2;
  const cell = cells.find(({ r }) => midX >= r.left && midX <= r.right && midY >= r.top && midY <= r.bottom);
  const all = words(cell?.el ?? section);
  const slack = box.height * 0.35;
  const line = all.filter((w) => w.bottom > box.top + slack / 2 && w.top < box.bottom - slack / 2 && !BLANK.test(w.text));
  const closest = (ws: Word[]) => {
    // two text lines can touch the box: keep the one nearest its middle
    if (!ws.length) return ws;
    const dist = (w: Word) => Math.abs((w.top + w.bottom) / 2 - midY);
    const best = ws.reduce((a, b) => (dist(b) < dist(a) ? b : a));
    return ws.filter((w) => w.top < best.bottom - 1 && w.bottom > best.top + 1);
  };
  const before = others.filter((o) => o.right <= box.left + 4 && o.bottom > box.top + slack && o.top < box.bottom - slack);
  const from = Math.max(-Infinity, ...before.map((o) => o.right - 4));
  const left = closest(line.filter((w) => w.left < box.left + 2 && w.right <= box.left + Math.max(12, box.width * 0.25) && w.left >= from));
  // the question started on the line(s) above: take those words too (unless another box or blank sits in between)
  if (left.length && !before.length) {
    const block = left[0]!.block;
    const inBlock = all.filter((w) => w.block === block);
    const i = inBlock.indexOf(left[0]!);
    const earlier: Word[] = [];
    for (let j = i - 1; j >= 0 && !/_{3,}/.test(inBlock[j]!.text); j--) {
      const w = inBlock[j]!;
      if (others.some((o) => o.left < w.right && o.right > w.left && o.top < w.bottom - 3 && o.bottom > w.top + 3)) break;
      earlier.unshift(w);
    }
    left.unshift(...earlier.filter((w) => !BLANK.test(w.text)));
  }
  const after = others.filter((o) => o.left >= box.right - 4 && o.bottom > box.top + slack && o.top < box.bottom - slack);
  const until = Math.min(Infinity, ...after.map((o) => o.left + 4));
  const right = closest(line.filter((w) => w.left >= box.right - 6 && w.right <= until));

  if (type === "checkbox" && useful(join(right))) return short(join(right));
  if (cell) {
    const row = cell.el.closest("tr");
    const rowCells = row ? cells.filter((c) => c.el.closest("tr") === row && c.r.right <= cell.r.left + 2) : [];
    const rowText = rowCells.map((c) => join(words(c.el).filter((w) => !BLANK.test(w.text)))).filter(useful).pop() ?? "";
    const own = useful(join(left)) ? join(left) : "";
    if (rowText || own) return short([tidy(rowText), tidy(own)].filter(Boolean).join(" – "));
    const above = above_(all, box);
    if (above) return short(above);
    const head = cells.filter((c) => c.r.bottom <= cell.r.top + 2 && c.r.left < midX && c.r.right > midX).pop();
    if (head && useful(head.el.textContent ?? "")) return short(join(words(head.el)));
  } else {
    if (useful(join(left))) return short(join(left));
    const above = above_(all, box);
    if (above) return short(above);
  }
  if (useful(join(right))) return short(join(right));
  // nothing in its own block: the last words of the block(s) before it
  let prev = section.previousElementSibling;
  for (let i = 0; prev && i < 3; i++, prev = prev.previousElementSibling) {
    const ws = words(prev).filter((w) => !BLANK.test(w.text));
    if (ws.length && useful(join(ws))) {
      const last = ws[ws.length - 1]!.block;
      const t = join(ws.filter((w) => w.block === last));
      return short(useful(t) ? t : join(ws));
    }
  }
  return "";
}

/** The paragraph right above the box. */
function above_(all: Word[], box: DOMRect): string {
  const ws = all.filter((w) => w.bottom <= box.top + box.height * 0.35 && !BLANK.test(w.text));
  for (let i = ws.length - 1; i >= 0; ) {
    const block = ws[i]!.block;
    const t = join(ws.filter((w) => w.block === block));
    if (useful(t)) return box.top - ws[i]!.bottom < box.height * 8 ? t : "";
    while (i >= 0 && ws[i]!.block === block) i--;
  }
  return "";
}
