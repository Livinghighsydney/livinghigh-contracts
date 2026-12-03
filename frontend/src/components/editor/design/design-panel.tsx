/**
 * Design panel (PandaDoc "Design"): THEME (save as new / choose another) · COLORS · TYPOGRAPHY (Headings, Text) ·
 * TABLES (Table, Pricing table, Table of contents) · PAGE (Page setup, Background, Header and Footer).
 * Every change lands in page settings `design` (or the page's default text) and shows on the page at once.
 */
import { useEffect, useState } from "react";
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowLeft, Bold, ChevronRight, Italic, RotateCcw, Underline } from "lucide-react";
import { toast } from "sonner";
import type { PageSettings } from "@/api/documents";
import { themeApi, type SavedTheme } from "@/api/documents";
import { FONT_FAMILIES } from "../extensions";
import { BASIC, type Design, type HeaderFooter, type TableStyle, type TocStyle, type Typo } from "./design";

type View = "main" | "headings" | "text" | "table" | "pricing" | "toc" | "setup" | "background" | "hf";
const TITLES: Record<View, string> = {
  main: "",
  headings: "Headings",
  text: "Text",
  table: "Table",
  pricing: "Pricing table",
  toc: "Table of contents",
  setup: "Page setup",
  background: "Background",
  hf: "Header and Footer",
};

const strip = (d: Design | undefined) => {
  const { themeId: _t, ...rest } = d ?? {};
  return JSON.stringify(rest);
};

export function DesignPanel({ page, onPage, readOnly }: { page: PageSettings; onPage: (p: PageSettings) => void; readOnly: boolean }) {
  const [view, setView] = useState<View>("main");
  const [themes, setThemes] = useState<SavedTheme[]>([]);
  const design = page.design ?? {};
  const setDesign = (patch: Partial<Design>) => onPage({ ...page, design: { ...design, ...patch } });

  useEffect(() => {
    themeApi.list().then((r) => setThemes(r.themes), () => setThemes([]));
  }, []);

  if (view !== "main")
    return (
      <div className="dz">
        <button type="button" className="dz-back" onClick={() => setView("main")}>
          <ArrowLeft size={14} /> {TITLES[view]}
        </button>
        <fieldset disabled={readOnly} className="doc-design">
          {view === "headings" && <HeadingsView design={design} setDesign={setDesign} />}
          {view === "text" && <TextView page={page} onPage={onPage} />}
          {view === "table" && <TableView value={design.table} onChange={(t) => setDesign({ table: t })} basic={BASIC.table} />}
          {view === "pricing" && <TableView value={design.pricing} onChange={(t) => setDesign({ pricing: t })} basic={BASIC.pricing} pricing />}
          {view === "toc" && <TocView value={design.toc} onChange={(t) => setDesign({ toc: t })} />}
          {view === "setup" && <SetupView page={page} onPage={onPage} />}
          {view === "background" && (
            <>
              <ColorRow label="Page colour" value={design.background} fallback="#ffffff" onChange={(v) => setDesign({ background: v })} />
              <p className="doc-panel-hint">Pictures behind the text (watermarks) come with the PDF step.</p>
            </>
          )}
          {view === "hf" && <HeaderFooterView design={design} setDesign={setDesign} />}
        </fieldset>
      </div>
    );

  const current = themes.find((t) => t.id === design.themeId);
  const changed = strip(design) !== strip(current?.design ?? {});
  const saveAsNew = async () => {
    const name = window.prompt("Name of the new theme", current ? `${current.name} copy` : "Living High")?.trim();
    if (!name) return;
    const theme: SavedTheme = { id: "t" + Math.random().toString(36).slice(2, 9), name, design: { ...design, themeId: undefined } };
    try {
      const r = await themeApi.save([...themes, theme]);
      setThemes(r.themes);
      setDesign({ themeId: theme.id });
      toast.success(`Theme “${name}” saved — the whole team can use it.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t save the theme.");
    }
  };
  const choose = (id: string) => {
    const t = themes.find((x) => x.id === id);
    onPage({ ...page, design: t ? { ...t.design, themeId: t.id } : {} });
  };

  return (
    <fieldset disabled={readOnly} className="doc-design dz">
      <p className="doc-panel-section">Theme</p>
      <div className="dz-theme">
        <div>
          <strong>{current?.name ?? "Basic"}</strong>
          {changed && <em>Changes made</em>}
        </div>
        <span className="dz-aa" style={{ fontFamily: page.fontFamily, color: design.themeColor ?? BASIC.themeColor }}>
          Aa
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="dz-btn" onClick={() => void saveAsNew()}>
          Save as new
        </button>
        {changed && (
          <button type="button" className="dz-btn" onClick={() => choose(design.themeId ?? "")} title="Go back to the theme’s own settings">
            <RotateCcw size={12} /> Reset
          </button>
        )}
      </div>
      <label>
        Choose another theme
        <select value={design.themeId ?? ""} onChange={(e) => choose(e.target.value)}>
          <option value="">Basic</option>
          {themes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>

      <p className="doc-panel-section">Colors</p>
      <ColorRow label="Theme color" value={design.themeColor} fallback={BASIC.themeColor} onChange={(v) => setDesign({ themeColor: v })} />
      <p className="doc-panel-hint">Used for links and highlights.</p>

      <p className="doc-panel-section">Typography</p>
      <NavRow label="Headings" onClick={() => setView("headings")} />
      <NavRow label="Text" onClick={() => setView("text")} />

      <p className="doc-panel-section">Tables</p>
      <NavRow label="Table" onClick={() => setView("table")} />
      <NavRow label="Pricing table" onClick={() => setView("pricing")} />
      <NavRow label="Table of contents" onClick={() => setView("toc")} />

      <p className="doc-panel-section">Page</p>
      <NavRow label="Page setup" hint={`${page.size}, ${page.orientation}`} onClick={() => setView("setup")} />
      <NavRow label="Background" onClick={() => setView("background")} />
      <NavRow label="Header and Footer" hint={design.header?.enabled || design.footer?.enabled ? "On" : "Off"} onClick={() => setView("hf")} />
    </fieldset>
  );
}

function NavRow({ label, hint, onClick }: { label: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" className="dz-nav" onClick={onClick}>
      <span>{label}</span>
      {hint && <em>{hint}</em>}
      <ChevronRight size={14} />
    </button>
  );
}

function ColorRow({ label, value, fallback, onChange }: { label: string; value: string | undefined; fallback: string; onChange: (v: string | undefined) => void }) {
  return (
    <div className="dz-color">
      <span>{label}</span>
      <label className="fp-color" title={label}>
        <span style={{ background: value ?? fallback }} />
        <input type="color" value={value ?? fallback} onChange={(e) => onChange(e.target.value)} aria-label={label} />
      </label>
      {value && (
        <button type="button" className="dz-reset" onClick={() => onChange(undefined)} title="Back to the theme value" aria-label={`Reset ${label}`}>
          <RotateCcw size={12} />
        </button>
      )}
    </div>
  );
}

/** PandaDoc typography block: Font · Color · Font size · Text style · Capitalization · Line spacing · Text alignment. */
function TypoEditor({ value, onChange, basic, noAlign }: { value: Typo | undefined; onChange: (t: Typo) => void; basic?: Partial<Typo> | undefined; noAlign?: boolean | undefined }) {
  const t = value ?? {};
  const set = (patch: Partial<Typo>) => onChange({ ...t, ...patch });
  const toggle = (k: "bold" | "italic" | "underline") => set({ [k]: !(t[k] ?? basic?.[k] ?? false) });
  return (
    <div className="dz-typo">
      <label>
        Font
        <select value={t.font ?? ""} onChange={(e) => set({ font: e.target.value || undefined })}>
          <option value="">Same as text</option>
          {FONT_FAMILIES.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <ColorRow label="Color" value={t.color} fallback={basic?.color ?? "#000000"} onChange={(v) => set({ color: v })} />
        <label>
          Font size
          <input type="number" min={6} max={96} step={0.5} placeholder={String(basic?.size ?? "")} value={t.size ?? ""} onChange={(e) => set({ size: e.target.value ? Number(e.target.value) : undefined })} />
        </label>
      </div>
      <div className="dz-row">
        <span>Text style</span>
        <div className="dz-seg">
          <button type="button" aria-pressed={!!(t.bold ?? basic?.bold)} onClick={() => toggle("bold")} title="Bold">
            <Bold size={13} />
          </button>
          <button type="button" aria-pressed={!!(t.italic ?? basic?.italic)} onClick={() => toggle("italic")} title="Italic">
            <Italic size={13} />
          </button>
          <button type="button" aria-pressed={!!(t.underline ?? basic?.underline)} onClick={() => toggle("underline")} title="Underline">
            <Underline size={13} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label>
          Capitalization
          <select value={t.transform ?? "none"} onChange={(e) => set({ transform: e.target.value as Typo["transform"] })}>
            <option value="none">None</option>
            <option value="uppercase">UPPERCASE</option>
            <option value="lowercase">lowercase</option>
            <option value="capitalize">Capitalize Each</option>
          </select>
        </label>
        <label>
          Line spacing
          <input type="number" min={0.8} max={3} step={0.05} placeholder={String(basic?.lineHeight ?? "")} value={t.lineHeight ?? ""} onChange={(e) => set({ lineHeight: e.target.value ? Number(e.target.value) : undefined })} />
        </label>
      </div>
      {!noAlign && (
        <div className="dz-row">
          <span>Text alignment</span>
          <div className="dz-seg">
            {(
              [
                ["left", AlignLeft],
                ["center", AlignCenter],
                ["right", AlignRight],
                ["justify", AlignJustify],
              ] as const
            ).map(([a, Icon]) => (
              <button key={a} type="button" aria-pressed={t.align === a} onClick={() => set({ align: t.align === a ? undefined : a })} title={a}>
                <Icon size={13} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Group({ title, children, open }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="dz-group" open={open}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

function HeadingsView({ design, setDesign }: { design: Design; setDesign: (p: Partial<Design>) => void }) {
  return (
    <>
      {(["h1", "h2", "h3"] as const).map((h, i) => (
        <Group key={h} title={`Heading ${i + 1}`} open={i === 0}>
          <TypoEditor value={design[h]} basic={BASIC[h]} onChange={(t) => setDesign({ [h]: t })} />
        </Group>
      ))}
    </>
  );
}

function TextView({ page, onPage }: { page: PageSettings; onPage: (p: PageSettings) => void }) {
  const d = page.design ?? {};
  const px = parseFloat(page.fontSize ?? "15") || 15;
  const value: Typo = { ...d.text, font: page.fontFamily, color: page.color, size: px, lineHeight: Number(page.lineHeight ?? 1.5) };
  return (
    <>
      <p className="doc-panel-hint">The normal text of the whole document. Text you formatted by hand keeps its own look.</p>
      <TypoEditor
        value={value}
        onChange={(t) =>
          onPage({
            ...page,
            fontFamily: t.font ?? "Arial",
            color: t.color ?? "#000000",
            fontSize: `${t.size ?? 15}px`,
            lineHeight: String(t.lineHeight ?? 1.5),
            design: { ...d, text: { bold: t.bold, italic: t.italic, underline: t.underline, transform: t.transform, align: t.align } },
          })
        }
      />
    </>
  );
}

function TableView({ value, onChange, basic, pricing }: { value: TableStyle | undefined; onChange: (t: TableStyle) => void; basic: Partial<TableStyle>; pricing?: boolean }) {
  const t = value ?? {};
  const set = (patch: Partial<TableStyle>) => onChange({ ...t, ...patch });
  return (
    <>
      <p className="doc-panel-hint">
        Applies to every {pricing ? "pricing table" : "table"} in this document.{!pricing && " Tables copied from PandaDoc keep their own padding and border colour."}
      </p>
      <Group title="Header" open>
        <ColorRow label="Background color" value={t.headerBg} fallback={basic.headerBg ?? "#efefef"} onChange={(v) => set({ headerBg: v })} />
      </Group>
      <Group title="Header typography">
        <TypoEditor value={t.header} basic={{ bold: true }} onChange={(v) => set({ header: v })} />
      </Group>
      {pricing && (
        <Group title="Section header typography">
          <TypoEditor value={t.sectionHeader} basic={{ bold: true }} onChange={(v) => set({ sectionHeader: v })} noAlign />
        </Group>
      )}
      <Group title="Text typography">
        <TypoEditor value={t.text} onChange={(v) => set({ text: v })} noAlign={pricing} />
      </Group>
      {pricing && (
        <Group title="Description typography">
          <TypoEditor value={t.description} basic={{ size: 13, color: "#8d8d8d" }} onChange={(v) => set({ description: v })} noAlign />
        </Group>
      )}
      <Group title="Borders" open>
        <div className="dz-row">
          <span>Show borders</span>
        </div>
        <div className="flex flex-wrap gap-3">
          {(
            [
              ["borderH", "Horizontal"],
              ["borderV", "Vertical"],
              ["borderOutline", "Outline"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="fp-check">
              <input type="checkbox" checked={t[k] !== false} onChange={(e) => set({ [k]: e.target.checked })} /> {label}
            </label>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label>
            Border style
            <select value={t.borderStyle ?? "solid"} onChange={(e) => set({ borderStyle: e.target.value as TableStyle["borderStyle"] })}>
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
            </select>
          </label>
          <label>
            Border width (px)
            <input type="number" min={0} max={6} step={0.5} placeholder={String(basic.borderWidth ?? 1)} value={t.borderWidth ?? ""} onChange={(e) => set({ borderWidth: e.target.value === "" ? undefined : Number(e.target.value) })} />
          </label>
        </div>
        <ColorRow label="Border color" value={t.borderColor} fallback={basic.borderColor ?? "#666666"} onChange={(v) => set({ borderColor: v })} />
      </Group>
      <Group title="Row style">
        <ColorRow label="Row color" value={t.rowColor} fallback="#ffffff" onChange={(v) => set({ rowColor: v })} />
        <ColorRow label="Alternate row color" value={t.altRowColor} fallback="#ffffff" onChange={(v) => set({ altRowColor: v })} />
      </Group>
      <Group title="Cell style">
        <label>
          Padding (px)
          <input type="number" min={0} max={30} placeholder={String(basic.padding ?? 7)} value={t.padding ?? ""} onChange={(e) => set({ padding: e.target.value === "" ? undefined : Number(e.target.value) })} />
        </label>
      </Group>
    </>
  );
}

function TocView({ value, onChange }: { value: TocStyle | undefined; onChange: (t: TocStyle) => void }) {
  const t = value ?? {};
  const set = (patch: Partial<TocStyle>) => onChange({ ...t, ...patch });
  return (
    <>
      <p className="doc-panel-hint">Add a “Table of contents” block from Add blocks — it lists your headings and stays up to date.</p>
      <label>
        Headings to list
        <select value={t.levels ?? 3} onChange={(e) => set({ levels: Number(e.target.value) as 1 | 2 | 3 })}>
          <option value={1}>Heading 1 only</option>
          <option value={2}>Heading 1 and 2</option>
          <option value={3}>Heading 1, 2 and 3</option>
        </select>
      </label>
      <label className="fp-check">
        <input type="checkbox" checked={t.pageNumbers !== false} onChange={(e) => set({ pageNumbers: e.target.checked })} /> Show page numbers
      </label>
      <label className="fp-check">
        <input type="checkbox" checked={t.dots !== false} onChange={(e) => set({ dots: e.target.checked })} /> Dotted line to the page number
      </label>
      <Group title="Typography" open>
        <TypoEditor value={t.entry} onChange={(v) => set({ entry: v })} noAlign />
      </Group>
    </>
  );
}

function SetupView({ page, onPage }: { page: PageSettings; onPage: (p: PageSettings) => void }) {
  const set = (patch: Partial<PageSettings>) => onPage({ ...page, ...patch });
  return (
    <>
      <label>
        Size
        <select value={page.size} onChange={(e) => set({ size: e.target.value as PageSettings["size"] })}>
          <option value="A4">A4 (210 × 297 mm)</option>
          <option value="Letter">US Letter</option>
          <option value="Legal">US Legal</option>
        </select>
      </label>
      <label>
        Orientation
        <select value={page.orientation} onChange={(e) => set({ orientation: e.target.value as PageSettings["orientation"] })}>
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </select>
      </label>
      <p className="doc-panel-section">Margins (mm)</p>
      <div className="grid grid-cols-2 gap-2">
        {(["top", "bottom", "left", "right"] as const).map((k) => (
          <label key={k}>
            {k[0]!.toUpperCase() + k.slice(1)}
            <input
              type="number"
              min={0}
              max={60}
              value={page.margins[k]}
              onChange={(e) => set({ margins: { ...page.margins, [k]: Math.max(0, Math.min(60, Number(e.target.value) || 0)) } })}
            />
          </label>
        ))}
      </div>
    </>
  );
}

function HFEditor({ value, onChange, footer }: { value: HeaderFooter | undefined; onChange: (v: HeaderFooter) => void; footer?: boolean }) {
  const v = value ?? {};
  const set = (patch: Partial<HeaderFooter>) => onChange({ ...v, ...patch });
  return (
    <>
      <label className="fp-check">
        <input type="checkbox" checked={!!v.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Show {footer ? "footer" : "header"}
      </label>
      {v.enabled && (
        <>
          {(["left", "center", "right"] as const).map((k) => (
            <label key={k}>
              {k[0]!.toUpperCase() + k.slice(1)}
              <input type="text" maxLength={200} value={v[k] ?? ""} placeholder={k === "right" && footer && v.pageNumbers ? "Page {page} of {pages}" : "Text or [Variable]"} onChange={(e) => set({ [k]: e.target.value })} />
            </label>
          ))}
          {footer && (
            <label className="fp-check">
              <input type="checkbox" checked={!!v.pageNumbers} onChange={(e) => set({ pageNumbers: e.target.checked })} /> Page numbers
            </label>
          )}
          <label className="fp-check">
            <input type="checkbox" checked={!!v.skipFirstPage} onChange={(e) => set({ skipFirstPage: e.target.checked })} /> Not on the first page
          </label>
          <label className="fp-check">
            <input type="checkbox" checked={!!v.border} onChange={(e) => set({ border: e.target.checked })} /> Line {footer ? "above" : "below"}
          </label>
          <Group title="Typography">
            <TypoEditor value={v.typo} basic={{ size: 11 }} onChange={(t) => set({ typo: t })} noAlign />
          </Group>
        </>
      )}
    </>
  );
}

function HeaderFooterView({ design, setDesign }: { design: Design; setDesign: (p: Partial<Design>) => void }) {
  return (
    <>
      <p className="doc-panel-hint">
        Shown on every page. Use <code>{"{page}"}</code> and <code>{"{pages}"}</code> for page numbers and <code>[Document.Name]</code>-style variables.
      </p>
      <p className="doc-panel-section">Header</p>
      <HFEditor value={design.header} onChange={(v) => setDesign({ header: v })} />
      <p className="doc-panel-section">Footer</p>
      <HFEditor value={design.footer} onChange={(v) => setDesign({ footer: v })} footer />
    </>
  );
}
