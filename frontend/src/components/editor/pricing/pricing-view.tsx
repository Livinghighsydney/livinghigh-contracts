/**
 * Pricing table block in the editor (React node view). Same look as PandaDoc:
 * red + under the rows adds a row, green + under the total adds a summary line (discount / tax / fee),
 * every amount recalculates as you type. Read-only when the editor isn't editable.
 */
import { useState, type ReactNode } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Eye, EyeOff, MoreHorizontal, Plus, Rows3, Settings2, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  COLUMN_LABEL,
  NUMERIC,
  adjustLabel,
  defaultPricing,
  money,
  newId,
  newRow,
  num,
  rowTotals,
  tableTotals,
  type Adjust,
  type ColumnKey,
  type PriceRow,
  type PricingData,
  type SummaryLine,
} from "./pricing";

export function PricingView({ node, updateAttributes, editor }: NodeViewProps) {
  const d: PricingData = (node.attrs["data"] as PricingData | null) ?? defaultPricing();
  const edit = editor.isEditable;
  const set = (patch: Partial<PricingData>) => updateAttributes({ data: { ...d, ...patch } });
  const setRow = (id: string, patch: Partial<PriceRow>) => set({ rows: d.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const setLine = (id: string, patch: Partial<SummaryLine>) => set({ summary: d.summary.map((l) => (l.id === id ? { ...l, ...patch } : l)) });
  const cols = d.columns.filter((c) => !c.hidden);
  const totals = tableTotals(d);
  const align = (k: ColumnKey) => (NUMERIC.includes(k) ? "right" : "left");

  function cell(r: PriceRow, k: ColumnKey): ReactNode {
    const t = rowTotals(r);
    if (k === "subtotal") return <span>{money(t.subtotal, d.currency)}</span>;
    if (!edit) {
      if (k === "price") return money(num(r.price), d.currency);
      if (k === "discount" || k === "tax") return adjustLabel(r[k], d.currency);
      if (k === "name")
        return (
          <>
            {r.name}
            {clean(r.description) && <div className="pt-desc">{r.description}</div>}
          </>
        );
      return k === "qty" ? r.qty : (r.text ?? "");
    }
    if (k === "name")
      return (
        <>
          <input className="pt-in" value={r.name} placeholder="Item name" onChange={(e) => setRow(r.id, { name: e.target.value })} />
          {clean(r.description) && (
            <input className="pt-in pt-desc" value={r.description} placeholder="Description" onChange={(e) => setRow(r.id, { description: e.target.value })} />
          )}
        </>
      );
    if (k === "price") return <MoneyInput value={r.price} currency={d.currency} onChange={(v) => setRow(r.id, { price: v })} />;
    if (k === "qty") return <input className="pt-in num" inputMode="decimal" value={r.qty} onChange={(e) => setRow(r.id, { qty: e.target.value.replace(/[^0-9.]/g, "") })} />;
    if (k === "discount" || k === "tax") return <AdjustInput value={r[k]} currency={d.currency} onChange={(v) => setRow(r.id, { [k]: v })} />;
    return <input className="pt-in" value={r.text ?? ""} onChange={(e) => setRow(r.id, { text: e.target.value })} />;
  }

  return (
    <NodeViewWrapper className={`pt ${edit ? "pt-edit" : ""}`} data-pricing-table="">
      {edit && (
        <div className="pt-tools" contentEditable={false}>
          <span className="pt-tag">Pricing table</span>
          <ColumnsMenu d={d} set={set} />
          <label className="pt-tool" title="Header colour">
            <span className="pt-swatch" style={{ background: d.headerColor }} />
            <input type="color" value={d.headerColor} onChange={(e) => set({ headerColor: e.target.value })} aria-label="Header colour" />
          </label>
        </div>
      )}
      <table className="pt-table">
        <colgroup>
          {cols.map((c) => (
            <col key={c.key} style={c.width ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} style={{ background: d.headerColor && d.headerColor !== "#efefef" ? d.headerColor : "var(--pt-head-bg, #efefef)", textAlign: align(c.key) }}>
                {edit ? (
                  <input
                    className="pt-in pt-head"
                    style={{ textAlign: align(c.key) }}
                    value={c.header}
                    onChange={(e) => set({ columns: d.columns.map((x) => (x.key === c.key ? { ...x, header: e.target.value } : x)) })}
                  />
                ) : (
                  c.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {d.rows.map((r, i) =>
            r.kind === "section" ? (
              <tr key={r.id} className="pt-section">
                <td colSpan={cols.length}>
                  {edit ? <input className="pt-in" value={r.name} onChange={(e) => setRow(r.id, { name: e.target.value })} /> : r.name}
                  {edit && <RowMenu r={r} d={d} set={set} setRow={setRow} index={i} />}
                </td>
              </tr>
            ) : (
              <tr key={r.id}>
                {cols.map((c, ci) => (
                  <td key={c.key} style={{ textAlign: align(c.key) }}>
                    {cell(r, c.key)}
                    {edit && ci === cols.length - 1 && <RowMenu r={r} d={d} set={set} setRow={setRow} index={i} />}
                  </td>
                ))}
              </tr>
            ),
          )}
        </tbody>
      </table>
      {edit && (
        <div className="pt-add-row" contentEditable={false}>
          <button type="button" className="pt-plus" title="Add row" aria-label="Add row" onClick={() => set({ rows: [...d.rows, newRow()] })}>
            <Plus size={13} />
          </button>
          <button type="button" className="pt-link" onClick={() => set({ rows: [...d.rows, { ...newRow(), kind: "section", name: "Section" }] })}>
            <Rows3 size={12} /> Section
          </button>
        </div>
      )}

      {d.showTotal && (
        <div className="pt-summary">
          {d.summary.length > 0 && (
            <div className="pt-line">
              <span>Subtotal</span>
              <span className="pt-amt">{money(totals.subtotal, d.currency)}</span>
            </div>
          )}
          {totals.lines.map(({ line, amount }) => (
            <div className="pt-line" key={line.id}>
              {edit ? (
                <>
                  <input className="pt-in pt-line-label" value={line.label} onChange={(e) => setLine(line.id, { label: e.target.value })} />
                  <AdjustInput
                    value={{ value: line.value, type: line.type }}
                    currency={d.currency}
                    small
                    onChange={(v) => setLine(line.id, { value: v?.value ?? "", type: v?.type ?? "percent" })}
                  />
                </>
              ) : (
                <span>
                  {line.label}
                  {line.type === "percent" ? ` (${num(line.value)}%)` : ""}
                </span>
              )}
              <span className="pt-amt">{money(amount, d.currency)}</span>
              {edit && (
                <button type="button" className="pt-x" title="Remove line" aria-label="Remove line" onClick={() => set({ summary: d.summary.filter((l) => l.id !== line.id) })}>
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          ))}
          <div className="pt-line pt-total">
            {edit ? <input className="pt-in pt-line-label" value={d.totalLabel} onChange={(e) => set({ totalLabel: e.target.value })} /> : <span>{d.totalLabel}</span>}
            <span className="pt-amt">{money(totals.total, d.currency)}</span>
          </div>
        </div>
      )}
      {edit && d.showTotal && (
        <div className="pt-add-summary" contentEditable={false}>
          <SummaryMenu onAdd={(kind) => set({ summary: [...d.summary, { id: newId(), kind, label: kind[0]!.toUpperCase() + kind.slice(1), value: "0", type: "percent" }] })} />
        </div>
      )}
    </NodeViewWrapper>
  );
}

const clean = (s?: string) => (s ?? "").replace(/​/g, "").trim();

function MoneyInput({ value, currency, onChange }: { value: string; currency: string; onChange: (v: string) => void }) {
  const [focus, setFocus] = useState(false);
  return (
    <input
      className="pt-in num"
      inputMode="decimal"
      value={focus ? value : money(num(value), currency)}
      onFocus={(e) => {
        setFocus(true);
        requestAnimationFrame(() => e.target.select());
      }}
      onBlur={() => setFocus(false)}
      onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))}
    />
  );
}

/** "3.65%" = percent, "20" = flat dollars. */
function AdjustInput({ value, currency, onChange, small }: { value: Adjust | null | undefined; currency: string; onChange: (v: Adjust | null) => void; small?: boolean }) {
  const [focus, setFocus] = useState(false);
  const raw = value && value.value !== "" ? `${value.value}${value.type === "percent" ? "%" : ""}` : "";
  return (
    <input
      className={`pt-in num ${small ? "pt-adj" : ""}`}
      value={focus ? raw : adjustLabel(value, currency)}
      placeholder="0%"
      title="Type 10% for a percentage or 10 for a dollar amount"
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      onChange={(e) => {
        const t = e.target.value;
        const v = t.replace(/[^0-9.]/g, "");
        onChange(v === "" && !t.includes("%") ? null : { value: v, type: t.includes("%") ? "percent" : "flat" });
      }}
    />
  );
}

function RowMenu({
  r,
  d,
  set,
  setRow,
  index,
}: {
  r: PriceRow;
  d: PricingData;
  set: (p: Partial<PricingData>) => void;
  setRow: (id: string, p: Partial<PriceRow>) => void;
  index: number;
}) {
  const move = (to: number) => {
    const rows = [...d.rows];
    const [x] = rows.splice(index, 1);
    rows.splice(to, 0, x!);
    set({ rows });
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="pt-row-menu" title="Row settings" aria-label="Row settings">
          <MoreHorizontal size={14} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="pt-pop w-[250px]" align="end">
        {r.kind !== "section" && (
          <>
            <label>
              Description
              <input value={clean(r.description)} onChange={(e) => setRow(r.id, { description: e.target.value })} placeholder="Shown under the name" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label>
                QTY
                <input inputMode="decimal" value={r.qty} onChange={(e) => setRow(r.id, { qty: e.target.value.replace(/[^0-9.]/g, "") })} />
              </label>
              <label>
                Price
                <input inputMode="decimal" value={r.price} onChange={(e) => setRow(r.id, { price: e.target.value.replace(/[^0-9.]/g, "") })} />
              </label>
            </div>
            <AdjustField label="Discount" value={r.discount} onChange={(v) => setRow(r.id, { discount: v })} />
            <AdjustField label="Tax / fee" value={r.tax} onChange={(v) => setRow(r.id, { tax: v })} />
            <p className="pt-note">Works even when the column is hidden (e.g. the 3.65% merchant fee).</p>
          </>
        )}
        <div className="pt-pop-actions">
          <button type="button" disabled={index === 0} onClick={() => move(index - 1)}>
            Move up
          </button>
          <button type="button" disabled={index === d.rows.length - 1} onClick={() => move(index + 1)}>
            Move down
          </button>
          <button type="button" onClick={() => set({ rows: [...d.rows.slice(0, index + 1), { ...r, id: newId() }, ...d.rows.slice(index + 1)] })}>
            Duplicate
          </button>
          <button type="button" className="danger" disabled={d.rows.length === 1} onClick={() => set({ rows: d.rows.filter((x) => x.id !== r.id) })}>
            Delete row
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function AdjustField({ label, value, onChange }: { label: string; value: Adjust | null | undefined; onChange: (v: Adjust | null) => void }) {
  return (
    <label>
      {label}
      <span className="flex gap-1">
        <input
          inputMode="decimal"
          value={value?.value ?? ""}
          placeholder="none"
          onChange={(e) => {
            const v = e.target.value.replace(/[^0-9.]/g, "");
            onChange(v === "" ? null : { value: v, type: value?.type ?? "percent" });
          }}
        />
        <select value={value?.type ?? "percent"} onChange={(e) => onChange({ value: value?.value ?? "0", type: e.target.value as Adjust["type"] })}>
          <option value="percent">%</option>
          <option value="flat">$</option>
        </select>
      </span>
    </label>
  );
}

function ColumnsMenu({ d, set }: { d: PricingData; set: (p: Partial<PricingData>) => void }) {
  const upd = (key: ColumnKey, patch: Partial<PricingData["columns"][number]>) =>
    set({ columns: d.columns.map((c) => (c.key === key ? { ...c, ...patch } : c)) });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="pt-tool" title="Columns">
          <Settings2 size={13} /> Columns
        </button>
      </PopoverTrigger>
      <PopoverContent className="pt-pop w-[290px]" align="start">
        <p className="pt-note">Hidden columns still count in the maths.</p>
        {d.columns.map((c) => (
          <div key={c.key} className="pt-col-row">
            <button type="button" onClick={() => upd(c.key, { hidden: !c.hidden })} title={c.hidden ? "Show column" : "Hide column"} aria-label={c.hidden ? "Show column" : "Hide column"}>
              {c.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            <span className="pt-col-key">{COLUMN_LABEL[c.key]}</span>
            <input value={c.header} onChange={(e) => upd(c.key, { header: e.target.value })} aria-label={`${COLUMN_LABEL[c.key]} header`} />
          </div>
        ))}
        <label className="pt-check">
          <input type="checkbox" checked={d.showTotal} onChange={(e) => set({ showTotal: e.target.checked })} /> Show total
        </label>
      </PopoverContent>
    </Popover>
  );
}

function SummaryMenu({ onAdd }: { onAdd: (k: SummaryLine["kind"]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="pt-plus" title="Add discount, tax or fee to the total" aria-label="Add summary line">
          <Plus size={13} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="pt-pop w-[160px] p-1">
        {(["discount", "tax", "fee"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className="pt-menu-item"
            onClick={() => {
              onAdd(k);
              setOpen(false);
            }}
          >
            {k[0]!.toUpperCase() + k.slice(1)}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
