import { useEditorState, type Editor, type JSONContent } from "@tiptap/react";
import { endBlockDrag, insertBlocks, startBlockDrag } from "./block-controls";
import { defaultPricing } from "./pricing/pricing";
import { FieldsPanel, RolesPanel } from "./fields/fields-panel";
import { WorkflowPanel } from "./fields/workflow-panel";
import { VariablesPanel } from "./variables-panel";
import { DesignPanel } from "./design/design-panel";
import { AttachmentsPanel } from "./attachments-panel";
import { pickImage } from "./images";
import { newField, type Role } from "./fields/fields";
import { AutomationsPanel } from "./automations-panel";
import { LibraryPanel } from "./library-panel";
import { COLUMN_LAYOUTS, columnsAt, columnsJSON, setColumns } from "./columns";
import {
  CirclePlus,
  UsersRound,
  Shapes,
  Library,
  Braces,
  Palette,
  Workflow,
  Paperclip,
  Zap,
  CircleDollarSign,
  X,
  Type,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Table as TableIcon,
  Minus,
  SeparatorHorizontal,
  Quote,
  Image as ImageIcon,
  Video,
  Columns2,
  ListTree,
  PenLine,
  GripVertical,
} from "lucide-react";
import { PAGE_MM, type PageSettings } from "@/api/documents";
import { useFeature } from "@/api/features";
import { InDev } from "@/components/workspace/feature-switches";

/** Width of the text area in px. */
function textWidth(page: PageSettings) {
  const size = PAGE_MM[page.size];
  return ((page.orientation === "landscape" ? size.h : size.w) - page.margins.left - page.margins.right) * (96 / 25.4);
}

export type PanelId =
  | "blocks"
  | "roles"
  | "fields"
  | "library"
  | "variables"
  | "design"
  | "workflow"
  | "attachments"
  | "automations"
  | "pricing";

/** Same icons and order as PandaDoc's right-hand rail. */
export const PANELS: { id: PanelId; label: string; icon: typeof CirclePlus }[] = [
  { id: "blocks", label: "Add blocks", icon: CirclePlus },
  { id: "roles", label: "Roles", icon: UsersRound },
  { id: "fields", label: "Fields", icon: Shapes },
  { id: "library", label: "Content library", icon: Library },
  { id: "variables", label: "Variables", icon: Braces },
  { id: "design", label: "Design", icon: Palette },
  { id: "workflow", label: "Workflow", icon: Workflow },
  { id: "attachments", label: "Attachments", icon: Paperclip },
  { id: "automations", label: "Automations", icon: Zap },
  { id: "pricing", label: "Pricing", icon: CircleDollarSign },
];

export function SideRail({ open, onOpen, hide = [], soon = [] }: { open: PanelId | null; onOpen: (id: PanelId | null) => void; hide?: PanelId[]; soon?: PanelId[] }) {
  return (
    <nav className="doc-rail" aria-label="Editor panels">
      {PANELS.filter((p) => !hide.includes(p.id)).map((p, i) => (
        <span key={p.id} className="contents">
          {(i === 6 || i === 9) && <span className="doc-rail-sep" aria-hidden />}
          <button
            type="button"
            className={`doc-rail-btn ${open === p.id ? "active" : ""} ${soon.includes(p.id) ? "soon" : ""}`}
            disabled={soon.includes(p.id)}
            onClick={() => onOpen(open === p.id ? null : p.id)}
            aria-label={soon.includes(p.id) ? `${p.label} (in development)` : p.label}
            title={soon.includes(p.id) ? `${p.label} — in development` : p.label}
            aria-pressed={open === p.id}
          >
            <p.icon size={19} />
          </button>
        </span>
      ))}
    </nav>
  );
}

export function SidePanel({
  id,
  editor,
  page,
  onPage,
  readOnly,
  onClose,
  selectedField,
  onSelectField,
  templateId,
  onManage,
}: {
  id: PanelId;
  editor: Editor;
  page: PageSettings;
  onPage: (p: PageSettings) => void;
  readOnly: boolean;
  onClose: () => void;
  selectedField: string | null;
  onSelectField: (id: string | null) => void;
  templateId: string;
  onManage: () => void;
}) {
  const roles: Role[] = page.roles ?? [];
  const meta = PANELS.find((p) => p.id === id)!;
  return (
    <aside className="doc-panel" aria-label={meta.label}>
      <header className="doc-panel-head">
        <h2>{meta.label}</h2>
        <button type="button" onClick={onClose} aria-label="Close panel" className="dt-btn">
          <X size={16} />
        </button>
      </header>
      <div className="doc-panel-body">
        {id === "blocks" && <BlocksPanel editor={editor} readOnly={readOnly} templateId={templateId} roles={roles} width={textWidth(page)} />}
        {id === "design" && <DesignPanel page={page} onPage={onPage} readOnly={readOnly} />}
        {id === "roles" && <RolesPanel editor={editor} roles={roles} readOnly={readOnly} onRoles={(r) => onPage({ ...page, roles: r })} onManage={onManage} />}
        {id === "fields" && <FieldsPanel editor={editor} roles={roles} selected={selectedField} onSelect={onSelectField} readOnly={readOnly} />}
        {id === "library" && <LibraryPanel editor={editor} roles={roles} contentWidth={textWidth(page)} readOnly={readOnly} />}
        {id === "variables" && (
          <VariablesPanel editor={editor} roles={roles} variables={page.variables ?? []} readOnly={readOnly} onVariables={(v) => onPage({ ...page, variables: v })} />
        )}
        {id === "workflow" && (
          <WorkflowPanel roles={roles} workflow={page.workflow} readOnly={readOnly} onChange={(r, wf) => onPage({ ...page, roles: r, workflow: wf })} onManage={onManage} />
        )}
        {id === "attachments" && <AttachmentsPanel templateId={templateId} readOnly={readOnly} />}
        {id === "automations" && <AutomationsPanel workflow={page.workflow} readOnly={readOnly} onChange={(wf) => onPage({ ...page, workflow: wf })} />}
        {id === "pricing" && <Coming step="later" items={["Pricing tables and credit card payments (decided: after the migration)"]} />}
      </div>
    </aside>
  );
}

function Coming({ step, items }: { step: string; items: string[] }) {
  return (
    <div className="doc-coming">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Being built — step {step}</p>
      <ul>
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

const para = (): JSONContent => ({ type: "paragraph" });
const block = (...content: JSONContent[]): JSONContent => ({ type: "section", content });
function tableJSON(rows = 3, cols = 3): JSONContent {
  return {
    type: "table",
    content: Array.from({ length: rows }, (_, r) => ({
      type: "tableRow",
      content: Array.from({ length: cols }, () => ({ type: r === 0 ? "tableHeader" : "tableCell", content: [para()] })),
    })),
  };
}

/**
 * Signature block: for everyone who signs a signature box, their name and the date, two people next to each other.
 * The lines have fixed heights because the boxes float on top of them.
 */
function signatureBlocks(roles: Role[], width: number): JSONContent[] {
  const people = [...roles].filter((r) => r.kind !== "viewer").sort((a, b) => a.order - b.order);
  const gap = 24;
  const colW = (width - gap) / 2;
  const line = (attrs: Record<string, unknown>, ...content: JSONContent[]): JSONContent => ({ type: "paragraph", attrs: { lineHeight: "22px", ...attrs }, content });
  const text = (t: string, bold = false): JSONContent => ({ type: "text", text: t, ...(bold ? { marks: [{ type: "bold" }] } : {}) });
  const column = (r: Role): JSONContent[] => {
    const who = r.name.replace(/\s+/g, "");
    return [
      line({}, text(r.name, true)),
      line({ spaceBefore: 64 }, { type: "variable", attrs: { name: `${who}.FirstName` } }, text(" "), { type: "variable", attrs: { name: `${who}.LastName` } }),
      line({ spaceBefore: 10, spaceAfter: 8 }, text("Date:")),
    ];
  };
  const out: JSONContent[] = [];
  for (let i = 0; i < people.length; i += 2) {
    const pair = people.slice(i, i + 2);
    const fields = pair.flatMap((r, k) => {
      const x = Math.round(k * (colW + gap));
      return [newField("signature", r.id, x, 26), { ...newField("date", r.id, x + 48, 114), h: 26 }];
    });
    out.push({ type: "section", attrs: { fields }, content: [columnsJSON(column(pair[0]!), pair[1] ? column(pair[1]) : [para()])] });
  }
  return out;
}

/** Blocks in the "Add blocks" panel: click = add at the cursor, drag = drop between blocks on the page. */
const BLOCKS: { id: string; label: string; icon: typeof Type; json: (roles: Role[], width: number) => JSONContent[] }[] = [
  { id: "text", label: "Text", icon: Type, json: () => [block(para())] },
  { id: "h1", label: "Heading 1", icon: Heading1, json: () => [block({ type: "heading", attrs: { level: 1 } })] },
  { id: "h2", label: "Heading 2", icon: Heading2, json: () => [block({ type: "heading", attrs: { level: 2 } })] },
  { id: "h3", label: "Heading 3", icon: Heading3, json: () => [block({ type: "heading", attrs: { level: 3 } })] },
  { id: "bullets", label: "Bullet list", icon: List, json: () => [block({ type: "bulletList", content: [{ type: "listItem", content: [para()] }] })] },
  { id: "numbers", label: "Numbered list", icon: ListOrdered, json: () => [block({ type: "orderedList", content: [{ type: "listItem", content: [para()] }] })] },
  { id: "table", label: "Table", icon: TableIcon, json: () => [block(tableJSON())] },
  { id: "quote", label: "Quote", icon: Quote, json: () => [block({ type: "blockquote", content: [para()] })] },
  { id: "divider", label: "Divider", icon: Minus, json: () => [block({ type: "horizontalRule" }, para())] },
  { id: "pricing", label: "Pricing table", icon: CircleDollarSign, json: () => [block({ type: "pricingTable", attrs: { data: defaultPricing() } })] },
  { id: "pagebreak", label: "Page break", icon: SeparatorHorizontal, json: () => [{ type: "pageBreak" }, block(para())] },
  { id: "image", label: "Image", icon: ImageIcon, json: () => [block({ type: "imageSlot" })] },
  { id: "video", label: "Video", icon: Video, json: () => [block({ type: "video" })] },
  { id: "columns", label: "Columns", icon: Columns2, json: () => [block(columnsJSON([para()], [para()]))] },
  { id: "toc", label: "Table of contents", icon: ListTree, json: () => [block({ type: "tableOfContents" })] },
  { id: "signature", label: "Signature block", icon: PenLine, json: signatureBlocks },
];

function BlocksPanel({ editor, readOnly, templateId, roles, width }: { editor: Editor; readOnly: boolean; templateId: string; roles: Role[]; width: number }) {
  const has = useFeature();
  const layout = useEditorState({ editor, selector: ({ editor: e }) => (columnsAt(e)?.node.attrs["layout"] as string | undefined) ?? null });
  return (
    <>
      {layout && !readOnly && (
        <>
          <p className="doc-panel-section">Columns</p>
          <div className="col-layouts">
            {COLUMN_LAYOUTS.map((l) => (
              <button key={l.id} type="button" className={layout === l.id ? "on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => setColumns(editor, l.id)}>
                {l.label}
              </button>
            ))}
          </div>
        </>
      )}
      <p className="doc-panel-hint">Drag a block onto the page, or click to add it where the cursor is.</p>
      <p className="doc-panel-section">Blocks</p>
      <div className="doc-block-grid">
        {BLOCKS.map((b) => {
          const isImage = b.id === "image";
          const dev = !has(`block.${b.id}`);
          const off = readOnly || dev;
          return (
            <button
              key={b.id}
              type="button"
              className="doc-block-tile"
              disabled={off}
              draggable={!off}
              title={dev ? `${b.label} — in development` : isImage ? "Drag onto the page to place it exactly, or click to choose a picture" : `${b.label} — drag onto the page or click`}
              onClick={() => (isImage ? pickImage(editor, templateId) : insertBlocks(editor, b.json(roles, width)))}
              onDragStart={(e) => startBlockDrag(e, editor, b.id, b.json(roles, width))}
              onDragEnd={() => endBlockDrag(editor)}
            >
              {!off && <GripVertical size={12} className="grip" aria-hidden />}
              <span>
                {b.label}
                {dev && <InDev />}
              </span>
              <b.icon size={17} aria-hidden />
            </button>
          );
        })}
      </div>
    </>
  );
}
