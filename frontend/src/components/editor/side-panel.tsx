import type { Editor, JSONContent } from "@tiptap/react";
import { endBlockDrag, insertBlocks, startBlockDrag } from "./block-controls";
import { defaultPricing } from "./pricing/pricing";
import { FieldsPanel, RolesPanel } from "./fields/fields-panel";
import { WorkflowPanel } from "./fields/workflow-panel";
import { VariablesPanel } from "./variables-panel";
import { DesignPanel } from "./design/design-panel";
import { AttachmentsPanel } from "./attachments-panel";
import { pickImage } from "./images";
import type { Role } from "./fields/fields";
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
import type { PageSettings } from "@/api/documents";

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

export function SideRail({ open, onOpen, hide = [] }: { open: PanelId | null; onOpen: (id: PanelId | null) => void; hide?: PanelId[] }) {
  return (
    <nav className="doc-rail" aria-label="Editor panels">
      {PANELS.filter((p) => !hide.includes(p.id)).map((p, i) => (
        <span key={p.id} className="contents">
          {(i === 6 || i === 9) && <span className="doc-rail-sep" aria-hidden />}
          <button
            type="button"
            className={`doc-rail-btn ${open === p.id ? "active" : ""}`}
            onClick={() => onOpen(open === p.id ? null : p.id)}
            aria-label={p.label}
            title={p.label}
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
        {id === "blocks" && <BlocksPanel editor={editor} readOnly={readOnly} templateId={templateId} />}
        {id === "design" && <DesignPanel page={page} onPage={onPage} readOnly={readOnly} />}
        {id === "roles" && <RolesPanel editor={editor} roles={roles} readOnly={readOnly} onRoles={(r) => onPage({ ...page, roles: r })} onManage={onManage} />}
        {id === "fields" && <FieldsPanel editor={editor} roles={roles} selected={selectedField} onSelect={onSelectField} readOnly={readOnly} />}
        {id === "library" && <Coming step="14.7" items={["Insert a saved content block into this template", "Save a selection as a new content block"]} />}
        {id === "variables" && (
          <VariablesPanel editor={editor} roles={roles} variables={page.variables ?? []} readOnly={readOnly} onVariables={(v) => onPage({ ...page, variables: v })} />
        )}
        {id === "workflow" && (
          <WorkflowPanel roles={roles} workflow={page.workflow} readOnly={readOnly} onChange={(r, wf) => onPage({ ...page, roles: r, workflow: wf })} onManage={onManage} />
        )}
        {id === "attachments" && <AttachmentsPanel templateId={templateId} readOnly={readOnly} />}
        {id === "automations" && <Coming step="14.7" items={["When completed / viewed → notify staff, email a copy, move to a folder"]} />}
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

/** Blocks in the "Add blocks" panel: click = add at the cursor, drag = drop between blocks on the page. */
const BLOCKS: { id: string; label: string; icon: typeof Type; json?: () => JSONContent[] }[] = [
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
  { id: "video", label: "Video", icon: Video },
  { id: "columns", label: "Columns", icon: Columns2 },
  { id: "toc", label: "Table of contents", icon: ListTree, json: () => [block({ type: "tableOfContents" })] },
  { id: "signature", label: "Signature block", icon: PenLine },
];

function BlocksPanel({ editor, readOnly, templateId }: { editor: Editor; readOnly: boolean; templateId: string }) {
  return (
    <>
      <p className="doc-panel-hint">Drag a block onto the page, or click to add it where the cursor is.</p>
      <p className="doc-panel-section">Blocks</p>
      <div className="doc-block-grid">
        {BLOCKS.map((b) => {
          const isImage = b.id === "image";
          const soon = !b.json;
          const off = readOnly || soon;
          return (
            <button
              key={b.id}
              type="button"
              className="doc-block-tile"
              disabled={off}
              draggable={!off}
              title={soon ? `${b.label} — coming in the next part` : isImage ? "Drag onto the page to place it exactly, or click to choose a picture" : `${b.label} — drag onto the page or click`}
              onClick={() => (isImage ? pickImage(editor, templateId) : b.json && insertBlocks(editor, b.json()))}
              onDragStart={(e) => b.json && startBlockDrag(e, editor, b.id, b.json())}
              onDragEnd={() => endBlockDrag(editor)}
            >
              {!off && <GripVertical size={12} className="grip" aria-hidden />}
              <span>{b.label}</span>
              <b.icon size={17} aria-hidden />
              {soon && <em>soon</em>}
            </button>
          );
        })}
      </div>
    </>
  );
}
