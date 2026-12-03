/**
 * Right-hand panels for fields and roles (PandaDoc look):
 *  - Fields: "Fillable fields for [role]" + tiles (drag onto the page or click); when a field is
 *    selected the panel shows its settings.
 *  - Roles: add / rename / recolour / delete roles, who they are (staff, signer, CC) and order.
 */
import { useState, type ReactNode } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  ArrowLeft,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  CircleDot,
  GripVertical,
  PenLine,
  Plus,
  Stamp,
  Trash2,
  Type,
  Upload,
  X,
} from "lucide-react";
import { addField, allFields, cursorSpot, findField, removeField, updateField } from "./field-layer";
import { CHOICE_TYPES, FIELD_META, FIELD_MIME, FIELD_ORDER, ROLE_COLORS, dependants, fieldName, newField, type DocField, type FieldType, type Role, type RoleKind } from "./fields";

const ICON: Record<FieldType, ReactNode> = {
  signature: <PenLine size={16} />,
  initials: <span className="text-[13px] font-bold">IN</span>,
  text: <Type size={16} />,
  date: <CalendarDays size={16} />,
  checkbox: <CheckSquare size={16} />,
  radio: <CircleDot size={16} />,
  dropdown: <ChevronDown size={16} />,
  file: <Upload size={16} />,
  stamp: <Stamp size={16} />,
};
const KIND_LABEL: Record<RoleKind, string> = { staff: "Living High staff (fills / signs first)", signer: "Signer (tenant, occupant …)", viewer: "Viewer (CC — gets a copy)" };

/** Count fields per role across the whole document. */
function fieldCounts(editor: Editor) {
  const c: Record<string, number> = {};
  editor.state.doc.forEach((n) => {
    for (const f of (n.attrs["fields"] as DocField[] | null) ?? []) c[f.role] = (c[f.role] ?? 0) + 1;
  });
  return c;
}

export function FieldsPanel({
  editor,
  roles,
  selected,
  onSelect,
  readOnly,
}: {
  editor: Editor;
  roles: Role[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  readOnly: boolean;
}) {
  const fillers = roles.filter((r) => r.kind !== "viewer");
  const [roleId, setRoleId] = useState(() => (fillers.find((r) => r.kind === "signer") ?? fillers[0])?.id ?? "");
  const role = fillers.find((r) => r.id === roleId) ?? fillers[0];
  if (selected) return <FieldSettings editor={editor} id={selected} roles={roles} onSelect={onSelect} readOnly={readOnly} />;
  return (
    <>
      <p className="doc-panel-hint">Drag a field onto the page (or click to add it to the block with the cursor). Fields stay with their block.</p>
      <p className="doc-panel-section">Fillable fields for</p>
      {fillers.length === 0 ? (
        <p className="doc-panel-hint">Add a role that fills in the document first (Roles panel).</p>
      ) : (
        <>
          <label className="fp-role">
            <span className="fp-dot" style={{ background: role?.color }} />
            <select value={role?.id} onChange={(e) => setRoleId(e.target.value)} aria-label="Fillable fields for role">
              {fillers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <div className="doc-block-grid">
            {FIELD_ORDER.map((t) => (
              <button
                key={t}
                type="button"
                className="doc-block-tile fp-tile"
                style={{ ["--fc" as string]: role?.color }}
                disabled={readOnly || !role}
                draggable={!readOnly && !!role}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData(FIELD_MIME, JSON.stringify({ type: t, role: role!.id }));
                }}
                onClick={() => {
                  const spot = cursorSpot(editor);
                  if (!spot || !role) return;
                  const f = newField(t, role.id, spot.x, spot.y);
                  addField(editor, spot.pos, f);
                  onSelect(f.id);
                }}
                title={`${FIELD_META[t].label} for ${role?.name ?? ""} — drag onto the page or click`}
              >
                <GripVertical size={12} className="grip" aria-hidden />
                <span>{FIELD_META[t].label}</span>
                {ICON[t]}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function FieldSettings({
  editor,
  id,
  roles,
  onSelect,
  readOnly,
}: {
  editor: Editor;
  id: string;
  roles: Role[];
  onSelect: (id: string | null) => void;
  readOnly: boolean;
}) {
  const f = useEditorState({ editor, selector: ({ editor: e }) => (e ? findField(e, id)?.field ?? null : null) });
  if (!f)
    return (
      <button type="button" className="fp-back" onClick={() => onSelect(null)}>
        <ArrowLeft size={14} /> All fields
      </button>
    );
  const set = (patch: Partial<DocField>) => updateField(editor, id, patch);
  const has = (...t: FieldType[]) => t.includes(f.type);
  const role = roles.find((r) => r.id === f.role);
  return (
    <fieldset disabled={readOnly} className="doc-design fp-settings">
      <button type="button" className="fp-back" onClick={() => onSelect(null)}>
        <ArrowLeft size={14} /> All fields
      </button>
      <div className="fp-head" style={{ ["--fc" as string]: role?.color }}>
        {ICON[f.type]} {FIELD_META[f.type].label}
      </div>
      <label>
        Who fills this field
        <select value={f.role} onChange={(e) => set({ role: e.target.value })}>
          {roles
            .filter((r) => r.kind !== "viewer")
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
        </select>
      </label>
      <label>
        Field name
        <input type="text" value={f.label ?? ""} onChange={(e) => set({ label: e.target.value })} placeholder={FIELD_META[f.type].label} />
      </label>
      {has("text", "dropdown", "date") && (
        <label>
          Placeholder
          <input type="text" value={f.placeholder ?? ""} onChange={(e) => set({ placeholder: e.target.value })} />
        </label>
      )}
      <label className="fp-check">
        <input type="checkbox" checked={!!f.required} onChange={(e) => set({ required: e.target.checked })} /> Required
      </label>

      {has("text") && (
        <>
          <label>
            Pre-filled value
            <input type="text" value={f.value ?? ""} onChange={(e) => set({ value: e.target.value })} />
          </label>
          <label>
            Character limit
            <input type="number" min={0} value={f.maxLength ?? ""} onChange={(e) => set({ maxLength: e.target.value ? Number(e.target.value) : undefined })} placeholder="No limit" />
          </label>
          <label className="fp-check">
            <input type="checkbox" checked={!!f.multiline} onChange={(e) => set({ multiline: e.target.checked })} /> Several lines
          </label>
          <label className="fp-check">
            <input type="checkbox" checked={!!f.masked} onChange={(e) => set({ masked: e.target.checked })} /> Hide the answer from other people (masked)
          </label>
        </>
      )}
      {has("date") && (
        <label>
          Date format
          <select value={f.dateFormat ?? "DD/MM/YYYY"} onChange={(e) => set({ dateFormat: e.target.value })}>
            {["DD/MM/YYYY", "D MMMM YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD.MM.YYYY"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      )}
      {has("dropdown", "radio") && <OptionsEditor editor={editor} f={f} set={set} />}
      {has("radio") && (
        <label>
          Layout
          <select value={f.direction ?? "vertical"} onChange={(e) => set({ direction: e.target.value as DocField["direction"] })}>
            <option value="vertical">Under each other</option>
            <option value="horizontal">Next to each other</option>
          </select>
        </label>
      )}
      {has("checkbox") && (
        <label className="fp-check">
          <input type="checkbox" checked={f.value === "true"} onChange={(e) => set({ value: e.target.checked ? "true" : "" })} /> Ticked by default
        </label>
      )}
      {has("file") && (
        <label>
          Max files
          <input type="number" min={1} max={10} value={f.maxFiles ?? 1} onChange={(e) => set({ maxFiles: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })} />
        </label>
      )}
      {has("text", "dropdown", "date", "radio") && (
        <label>
          Font size (px)
          <input type="number" min={6} max={48} value={f.fontSize ?? ""} placeholder="Like the text" onChange={(e) => set({ fontSize: e.target.value ? Number(e.target.value) : undefined })} />
        </label>
      )}
      <p className="doc-panel-section">Size (px)</p>
      <div className="grid grid-cols-2 gap-2">
        <label>
          Width
          <input type="number" min={14} value={f.w} onChange={(e) => set({ w: Math.max(14, Number(e.target.value) || 14) })} />
        </label>
        <label>
          Height
          <input type="number" min={14} value={f.h} onChange={(e) => set({ h: Math.max(14, Number(e.target.value) || 14) })} />
        </label>
      </div>
      <ConditionEditor editor={editor} f={f} roles={roles} set={set} />
      {f.fieldId && <p className="doc-panel-hint">PandaDoc field ID: {f.fieldId}</p>}
      <button
        type="button"
        className="fp-delete"
        onClick={() => {
          removeField(editor, id);
          onSelect(null);
        }}
      >
        <Trash2 size={14} /> Delete field
      </button>
    </fieldset>
  );
}

/** "Show only if" — PandaDoc conditional fields: shown (and required) only for a certain answer. */
function ConditionEditor({ editor, f, roles, set }: { editor: Editor; f: DocField; roles: Role[]; set: (p: Partial<DocField>) => void }) {
  const all = useEditorState({ editor, selector: ({ editor: e }) => (e ? allFields(e) : []) });
  const blocked = dependants(all, f.id);
  const sources = all.filter((x) => x.id !== f.id && CHOICE_TYPES.includes(x.type) && !blocked.has(x.id));
  const src = f.showIf ? all.find((x) => x.id === f.showIf!.field) : undefined;
  const values = src?.type === "checkbox" ? [{ v: "true", t: "is ticked" }, { v: "false", t: "is not ticked" }] : (src?.options ?? []).map((o) => ({ v: o, t: `is “${o}”` }));
  return (
    <>
      <p className="doc-panel-section">Show only if</p>
      <label>
        Another answer
        <select
          value={f.showIf?.field ?? ""}
          onChange={(e) => {
            const s = all.find((x) => x.id === e.target.value);
            if (!s) return set({ showIf: undefined });
            set({ showIf: { field: s.id, value: s.type === "checkbox" ? "true" : (s.options?.[0] ?? "") } });
          }}
        >
          <option value="">— always show —</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {fieldName(s, roles)}
            </option>
          ))}
        </select>
      </label>
      {f.showIf && !src && <p className="doc-panel-hint text-destructive">The field this depended on was deleted — it now always shows.</p>}
      {src && (
        <label>
          …when it
          <select value={f.showIf?.value ?? ""} onChange={(e) => set({ showIf: { field: src.id, value: e.target.value } })}>
            {values.map((x) => (
              <option key={x.v} value={x.v}>
                {x.t}
              </option>
            ))}
          </select>
        </label>
      )}
      {sources.length === 0 && !f.showIf && <p className="doc-panel-hint">Add a dropdown, radio buttons or checkbox first to make this field conditional.</p>}
    </>
  );
}

function OptionsEditor({ editor, f, set }: { editor: Editor; f: DocField; set: (p: Partial<DocField>) => void }) {
  const opts = f.options ?? [];
  const put = (next: string[]) => {
    // A renamed option keeps the conditional fields that depended on it.
    if (next.length === opts.length)
      next.forEach((n, i) => {
        const old = opts[i];
        if (old !== undefined && n !== old)
          for (const d of allFields(editor)) if (d.showIf?.field === f.id && d.showIf.value === old) updateField(editor, d.id, { showIf: { field: f.id, value: n } });
      });
    set({ options: next, value: f.value && next.includes(f.value) ? f.value : opts.indexOf(f.value ?? "") >= 0 ? next[opts.indexOf(f.value!)] : "" });
  };
  return (
    <>
      <p className="doc-panel-section">Options</p>
      {opts.map((o, i) => (
        <div key={i} className="fp-opt">
          <input type="text" value={o} onChange={(e) => put(opts.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Option ${i + 1}`} />
          <button type="button" onClick={() => put(opts.filter((_, j) => j !== i))} disabled={opts.length <= 1} aria-label="Remove option" title="Remove option">
            <X size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="fp-add" onClick={() => put([...opts, `Option ${opts.length + 1}`])}>
        <Plus size={14} /> Add option
      </button>
      <label>
        Pre-selected
        <select value={f.value ?? ""} onChange={(e) => set({ value: e.target.value })}>
          <option value="">— none —</option>
          {opts.map((o, i) => (
            <option key={i} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function RolesPanel({ editor, roles, onRoles, readOnly, onManage }: { editor: Editor; roles: Role[]; onRoles: (r: Role[]) => void; readOnly: boolean; onManage: () => void }) {
  const counts = useEditorState({ editor, selector: ({ editor: e }) => (e ? fieldCounts(e) : {}) });
  const set = (id: string, patch: Partial<Role>) => onRoles(roles.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const sorted = [...roles].sort((a, b) => a.order - b.order);
  return (
    <fieldset disabled={readOnly} className="doc-design">
      <p className="doc-panel-hint">Who takes part in this document. People are picked for each role when you send it. Lower number = goes first.</p>
      <button type="button" className="dz-btn w-full justify-center" onClick={onManage}>
        Manage roles and settings…
      </button>
      {sorted.map((r) => (
        <div key={r.id} className="fp-roleCard" style={{ ["--fc" as string]: r.color }}>
          <div className="flex items-center gap-2">
            <label className="fp-color" title="Colour">
              <span style={{ background: r.color }} />
              <input type="color" value={r.color} onChange={(e) => set(r.id, { color: e.target.value })} aria-label={`${r.name} colour`} />
            </label>
            <input type="text" className="flex-1" value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} aria-label="Role name" />
            <input type="number" className="w-[52px]" min={1} value={r.order} onChange={(e) => set(r.id, { order: Math.max(1, Number(e.target.value) || 1) })} aria-label="Order" title="Signing order" />
            <button
              type="button"
              className="fp-x"
              disabled={roles.length <= 1 || (counts[r.id] ?? 0) > 0}
              title={(counts[r.id] ?? 0) > 0 ? "Move or delete this role's fields first" : "Delete role"}
              aria-label="Delete role"
              onClick={() => onRoles(roles.filter((x) => x.id !== r.id))}
            >
              <Trash2 size={14} />
            </button>
          </div>
          <select value={r.kind} onChange={(e) => set(r.id, { kind: e.target.value as RoleKind })} aria-label="Role type">
            {(Object.keys(KIND_LABEL) as RoleKind[]).map((k) => (
              <option key={k} value={k} disabled={k === "viewer" && (counts[r.id] ?? 0) > 0}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
          <span className="fp-count">{counts[r.id] ?? 0} field(s)</span>
        </div>
      ))}
      <button
        type="button"
        className="fp-add"
        onClick={() => {
          const n = roles.length + 1;
          const color = ROLE_COLORS.find((c) => !roles.some((r) => r.color === c)) ?? ROLE_COLORS[n % ROLE_COLORS.length]!;
          onRoles([...roles, { id: "r" + Math.random().toString(36).slice(2, 8), name: `Role ${n}`, color, kind: "signer", order: Math.max(0, ...roles.map((r) => r.order)) + 1 }]);
        }}
      >
        <Plus size={14} /> Add role
      </button>
    </fieldset>
  );
}
