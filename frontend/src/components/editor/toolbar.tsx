import { useState, type ReactNode } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Highlighter,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Table as TableIcon,
  Underline,
  Undo2,
  Baseline,
  SeparatorHorizontal,
  Rows3,
  Columns3,
  Trash2,
  PaintBucket,
  Merge,
  Split,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CELL_COLORS, FONT_FAMILIES, FONT_SIZES, HIGHLIGHTS, LINE_HEIGHTS, TEXT_COLORS } from "./extensions";

function Btn({
  on,
  active,
  disabled,
  label,
  children,
}: {
  on: () => void;
  active?: boolean;
  disabled?: boolean;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`dt-btn ${active ? "active" : ""}`}
      onMouseDown={(e) => e.preventDefault()} // keep the text selection
      onClick={on}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}

const Sep = () => <span className="dt-sep" aria-hidden />;

export function EditorToolbar({ editor, defaultFont, defaultSize }: { editor: Editor; defaultFont: string; defaultSize: string }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      block: e.isActive("heading", { level: 1 })
        ? "h1"
        : e.isActive("heading", { level: 2 })
          ? "h2"
          : e.isActive("heading", { level: 3 })
            ? "h3"
            : e.isActive("heading", { level: 4 })
              ? "h4"
              : "p",
      font: (e.getAttributes("textStyle")["fontFamily"] as string | undefined) ?? "",
      size: (e.getAttributes("textStyle")["fontSize"] as string | undefined) ?? "",
      lineHeight: (e.getAttributes("textStyle")["lineHeight"] as string | undefined) ?? "",
      color: (e.getAttributes("textStyle")["color"] as string | undefined) ?? "",
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      highlight: e.isActive("highlight"),
      link: e.isActive("link"),
      align: (["left", "center", "right", "justify"] as const).find((a) => e.isActive({ textAlign: a })) ?? "left",
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      inTable: e.isActive("table"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
      canMerge: e.can().mergeCells(),
      canSplit: e.can().splitCell(),
    }),
  });
  const c = () => editor.chain().focus();
  return (
    <div className="doc-toolbar" role="toolbar" aria-label="Text formatting">
      <Btn label="Undo (Ctrl+Z)" on={() => c().undo().run()} disabled={!s.canUndo}>
        <Undo2 size={16} />
      </Btn>
      <Btn label="Redo (Ctrl+Y)" on={() => c().redo().run()} disabled={!s.canRedo}>
        <Redo2 size={16} />
      </Btn>
      <Sep />
      <select
        className="dt-select w-[118px]"
        aria-label="Text style"
        value={s.block}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "p") c().setParagraph().run();
          else c().setHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 | 4 }).run();
        }}
      >
        <option value="p">Normal text</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
        <option value="h4">Heading 4</option>
      </select>
      <select
        className="dt-select w-[130px]"
        aria-label="Font"
        value={s.font}
        onChange={(e) => (e.target.value ? c().setFontFamily(e.target.value).run() : c().unsetFontFamily().run())}
      >
        <option value="">{defaultFont} (default)</option>
        {FONT_FAMILIES.map((f) => (
          <option key={f} value={f} style={{ fontFamily: f }}>
            {f}
          </option>
        ))}
      </select>
      <select
        className="dt-select w-[84px]"
        aria-label="Font size"
        value={s.size}
        onChange={(e) => (e.target.value ? c().setFontSize(e.target.value).run() : c().unsetFontSize().run())}
      >
        <option value="">{defaultSize.replace("px", "")}</option>
        {(s.size && !FONT_SIZES.includes(s.size) ? [s.size, ...FONT_SIZES] : FONT_SIZES).map((f) => (
          <option key={f} value={f}>
            {f.replace("px", "")}
          </option>
        ))}
      </select>
      <Sep />
      <Btn label="Bold (Ctrl+B)" active={s.bold} on={() => c().toggleBold().run()}>
        <Bold size={16} />
      </Btn>
      <Btn label="Italic (Ctrl+I)" active={s.italic} on={() => c().toggleItalic().run()}>
        <Italic size={16} />
      </Btn>
      <Btn label="Underline (Ctrl+U)" active={s.underline} on={() => c().toggleUnderline().run()}>
        <Underline size={16} />
      </Btn>
      <Btn label="Strikethrough" active={s.strike} on={() => c().toggleStrike().run()}>
        <Strikethrough size={16} />
      </Btn>
      <ColorPicker
        label="Text colour"
        icon={<Baseline size={16} />}
        current={s.color}
        colors={TEXT_COLORS}
        onPick={(col) => (col ? c().setColor(col).run() : c().unsetColor().run())}
      />
      <ColorPicker
        label="Highlight"
        icon={<Highlighter size={16} />}
        current={s.highlight ? "on" : ""}
        colors={HIGHLIGHTS}
        onPick={(col) => (col ? c().setHighlight({ color: col }).run() : c().unsetHighlight().run())}
      />
      <LinkButton editor={editor} active={s.link} />
      <Sep />
      <Btn label="Align left" active={s.align === "left"} on={() => c().setTextAlign("left").run()}>
        <AlignLeft size={16} />
      </Btn>
      <Btn label="Align centre" active={s.align === "center"} on={() => c().setTextAlign("center").run()}>
        <AlignCenter size={16} />
      </Btn>
      <Btn label="Align right" active={s.align === "right"} on={() => c().setTextAlign("right").run()}>
        <AlignRight size={16} />
      </Btn>
      <Btn label="Justify" active={s.align === "justify"} on={() => c().setTextAlign("justify").run()}>
        <AlignJustify size={16} />
      </Btn>
      <select
        className="dt-select w-[70px]"
        aria-label="Line spacing"
        title="Line spacing"
        value={s.lineHeight}
        onChange={(e) => (e.target.value ? c().setLineHeight(e.target.value).run() : c().unsetLineHeight().run())}
      >
        <option value="">↕ auto</option>
        {LINE_HEIGHTS.map((l) => (
          <option key={l} value={l}>
            ↕ {l}
          </option>
        ))}
      </select>
      <Sep />
      <Btn label="Bulleted list" active={s.bullet} on={() => c().toggleBulletList().run()}>
        <List size={16} />
      </Btn>
      <Btn label="Numbered list" active={s.ordered} on={() => c().toggleOrderedList().run()}>
        <ListOrdered size={16} />
      </Btn>
      <Btn label="Quote" active={s.quote} on={() => c().toggleBlockquote().run()}>
        <Quote size={16} />
      </Btn>
      <Btn label="Divider line" on={() => c().setHorizontalRule().run()}>
        <Minus size={16} />
      </Btn>
      <Btn label="Page break (Ctrl+Enter)" on={() => c().setPageBreak().run()}>
        <SeparatorHorizontal size={16} />
      </Btn>
      <Btn label="Insert table" on={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
        <TableIcon size={16} />
      </Btn>
      <Btn label="Clear formatting" on={() => c().unsetAllMarks().clearNodes().run()}>
        <RemoveFormatting size={16} />
      </Btn>
      {s.inTable && (
        <>
          <Sep />
          <span className="dt-group-label">Table</span>
          <Btn label="Add row below" on={() => c().addRowAfter().run()}>
            <Rows3 size={16} />
          </Btn>
          <Btn label="Add column right" on={() => c().addColumnAfter().run()}>
            <Columns3 size={16} />
          </Btn>
          <ColorPicker
            label="Cell colour"
            icon={<PaintBucket size={16} />}
            current=""
            colors={CELL_COLORS}
            onPick={(col) => c().setCellAttribute("backgroundColor", col).run()}
          />
          <Btn label="Merge cells" on={() => c().mergeCells().run()} disabled={!s.canMerge}>
            <Merge size={16} />
          </Btn>
          <Btn label="Split cell" on={() => c().splitCell().run()} disabled={!s.canSplit}>
            <Split size={16} />
          </Btn>
          <Btn label="Header row on/off" on={() => c().toggleHeaderRow().run()}>
            <span className="text-[11px] font-bold">H</span>
          </Btn>
          <Btn label="Delete row" on={() => c().deleteRow().run()}>
            <span className="text-[11px] font-semibold">−R</span>
          </Btn>
          <Btn label="Delete column" on={() => c().deleteColumn().run()}>
            <span className="text-[11px] font-semibold">−C</span>
          </Btn>
          <Btn label="Delete table" on={() => c().deleteTable().run()}>
            <Trash2 size={16} />
          </Btn>
        </>
      )}
    </div>
  );
}

function ColorPicker({
  label,
  icon,
  current,
  colors,
  onPick,
}: {
  label: string;
  icon: ReactNode;
  current: string;
  colors: string[];
  onPick: (color: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={`dt-btn ${current ? "active" : ""}`} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()}>
          {icon}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[188px] p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="grid grid-cols-5 gap-1.5">
          {colors.map((col) => (
            <button
              key={col}
              type="button"
              className="h-7 w-7 rounded border border-border"
              style={{ background: col }}
              aria-label={col}
              onClick={() => {
                onPick(col);
                setOpen(false);
              }}
            />
          ))}
        </div>
        <button
          type="button"
          className="mt-2 w-full rounded border border-border py-1 text-xs hover:bg-muted"
          onClick={() => {
            onPick(null);
            setOpen(false);
          }}
        >
          None
        </button>
      </PopoverContent>
    </Popover>
  );
}

function LinkButton({ editor, active }: { editor: Editor; active: boolean }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setUrl((editor.getAttributes("link")["href"] as string | undefined) ?? "");
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className={`dt-btn ${active ? "active" : ""}`} aria-label="Link" title="Link" onMouseDown={(e) => e.preventDefault()}>
          <Link2 size={16} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-3">
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const href = url.trim();
            if (!href) editor.chain().focus().extendMarkRange("link").unsetLink().run();
            else editor.chain().focus().extendMarkRange("link").setLink({ href: /^(https?:|mailto:|tel:)/.test(href) ? href : `https://${href}` }).run();
            setOpen(false);
          }}
        >
          <label className="text-xs font-medium">
            Link address
            <input
              autoFocus
              className="mt-1 w-full rounded border border-border px-2 py-1.5 text-sm"
              value={url}
              placeholder="https://…"
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <div className="flex justify-end gap-2">
            {active && (
              <button
                type="button"
                className="rounded px-2 py-1 text-xs text-destructive hover:bg-muted"
                onClick={() => {
                  editor.chain().focus().extendMarkRange("link").unsetLink().run();
                  setOpen(false);
                }}
              >
                Remove
              </button>
            )}
            <button className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground">Apply</button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
