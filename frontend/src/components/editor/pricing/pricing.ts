/**
 * Pricing table (PandaDoc "Pricing table" block): data model + the maths.
 * Per row:   base = price × qty → − discount → + tax → subtotal (discount/tax are % of the amount or a flat $).
 * Table:     subtotal = Σ row subtotals → − summary discounts → + summary taxes → + summary fees = total.
 * PandaDoc check: $740 × 1 + 3.65 % tax = $767.01 (matches a real sent document).
 * Keep in step with the backend renderer (ROADMAP 14.2) when that is written.
 */
export type Adjust = { value: string; type: "percent" | "flat" };
export type ColumnKey = "name" | "price" | "qty" | "text" | "discount" | "tax" | "subtotal";
export type PriceColumn = { key: ColumnKey; header: string; hidden: boolean; width?: number };
export type PriceRow = {
  id: string;
  kind?: "item" | "section"; // section = group header row ("+ Section")
  name: string;
  description?: string;
  price: string;
  qty: string;
  text?: string; // free-text column (e.g. "3.65%")
  discount?: Adjust | null;
  tax?: Adjust | null;
};
export type SummaryLine = { id: string; kind: "discount" | "tax" | "fee"; label: string; value: string; type: "percent" | "flat" };
export type PricingData = {
  name: string;
  currency: string;
  headerColor: string;
  columns: PriceColumn[];
  rows: PriceRow[];
  summary: SummaryLine[];
  totalLabel: string;
  showTotal: boolean;
};

export const COLUMN_LABEL: Record<ColumnKey, string> = {
  name: "Name",
  price: "Price",
  qty: "QTY",
  text: "Text",
  discount: "Discount",
  tax: "Tax",
  subtotal: "Subtotal",
};
export const NUMERIC: ColumnKey[] = ["price", "qty", "discount", "tax", "subtotal"];

export const newId = () => Math.random().toString(36).slice(2, 10);

export function defaultPricing(): PricingData {
  return {
    name: "Pricing Table 1",
    currency: "AUD",
    headerColor: "#efefef",
    columns: [
      { key: "name", header: "Name", hidden: false },
      { key: "price", header: "Price", hidden: false, width: 120 },
      { key: "qty", header: "QTY", hidden: false, width: 80 },
      { key: "text", header: "Text", hidden: true },
      { key: "discount", header: "Discount", hidden: true },
      { key: "tax", header: "Tax", hidden: true },
      { key: "subtotal", header: "Subtotal", hidden: false, width: 120 },
    ],
    rows: [newRow()],
    summary: [],
    totalLabel: "Total",
    showTotal: true,
  };
}
export function newRow(): PriceRow {
  return { id: newId(), kind: "item", name: "", description: "", price: "0", qty: "1", text: "", discount: null, tax: null };
}

export const num = (v: string | undefined | null) => {
  const n = Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
/** Cents, halves away from zero (10.365 → 10.37; plain Math.round gets 10.36 from float noise). */
const round2 = (n: number) => (Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toFixed(6)))) / 100;
const apply = (amount: number, a: Adjust | null | undefined) =>
  !a || a.value === "" ? 0 : a.type === "percent" ? (amount * num(a.value)) / 100 : num(a.value);

export function rowTotals(r: PriceRow) {
  const base = num(r.price) * num(r.qty);
  const discount = apply(base, r.discount);
  const tax = apply(base - discount, r.tax);
  return { base, discount, tax, subtotal: round2(base - discount + tax) };
}

export function tableTotals(d: PricingData) {
  const subtotal = round2(d.rows.filter((r) => r.kind !== "section").reduce((s, r) => s + rowTotals(r).subtotal, 0));
  let running = subtotal;
  const lines = d.summary.map((l) => {
    const raw = l.type === "percent" ? (running * num(l.value)) / 100 : num(l.value);
    const amount = round2(l.kind === "discount" ? -raw : raw);
    running = round2(running + amount);
    return { line: l, amount };
  });
  return { subtotal, lines, total: running };
}

export function money(n: number, currency = "AUD") {
  try {
    return new Intl.NumberFormat("en-AU", { style: "currency", currency }).format(n);
  } catch {
    return `$${n.toFixed(2)}`;
  }
}
export const adjustLabel = (a: Adjust | null | undefined, currency: string) =>
  !a || a.value === "" ? "" : a.type === "percent" ? `${num(a.value)}%` : money(num(a.value), currency);
