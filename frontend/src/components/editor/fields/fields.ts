/**
 * Fields on editor templates (PandaDoc "fillable fields"): floating boxes anchored to a block.
 * Stored on the block (section node attr `fields`), x/y in CSS px from the block's top-left,
 * so a field moves with its block. Roles live in page settings (`roles`).
 */
export type FieldType = "signature" | "initials" | "text" | "date" | "checkbox" | "radio" | "dropdown" | "file" | "stamp";

export type DocField = {
  id: string;
  type: FieldType;
  role: string; // Role.id
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string | undefined; // field name shown to staff (PandaDoc "title")
  placeholder?: string | undefined;
  required?: boolean | undefined;
  options?: string[] | undefined; // dropdown + radio
  value?: string | undefined; // default / pre-filled answer (checkbox: "true")
  masked?: boolean | undefined; // text: hide answer from others
  maxLength?: number | undefined; // text
  multiline?: boolean | undefined; // text
  dateFormat?: string | undefined; // date
  fontSize?: number | undefined; // px, text-like fields
  maxFiles?: number | undefined; // collect files
  direction?: "vertical" | "horizontal" | undefined; // radio
  fieldId?: string | undefined; // PandaDoc field_id / merge name (kept from migration)
  /** Conditional field: only shown (and only required) when another field has this answer. Checkbox: "true" / "false". */
  showIf?: { field: string; value: string } | undefined;
};

export type RoleKind = "staff" | "signer" | "viewer";
/** Pre-assigned person (PandaDoc): "sender" = whoever sends the document, or a fixed person; unset = picked when sending. */
export type RoleAssign = "sender" | { email: string; name: string };
export type Role = { id: string; name: string; color: string; kind: RoleKind; order: number; assign?: RoleAssign | undefined };

export const ROLE_COLORS = ["#f97316", "#7c3aed", "#0ea5e9", "#16a34a", "#db2777", "#ca8a04", "#4f46e5", "#0d9488"];

/** New templates: Living High staff first (orange), then the tenant (violet) — CLAUDE.md colours. */
export function defaultRoles(): Role[] {
  return [
    { id: "operator", name: "Operator", color: "#f97316", kind: "staff", order: 1 },
    { id: "tenant", name: "Tenant", color: "#7c3aed", kind: "signer", order: 2 },
  ];
}

export const FIELD_META: Record<FieldType, { label: string; w: number; h: number }> = {
  signature: { label: "Signature", w: 168, h: 54 },
  initials: { label: "Initials", w: 90, h: 54 },
  text: { label: "Text field", w: 168, h: 30 },
  date: { label: "Date", w: 130, h: 30 },
  checkbox: { label: "Checkbox", w: 22, h: 22 },
  radio: { label: "Radio buttons", w: 150, h: 54 },
  dropdown: { label: "Dropdown", w: 168, h: 30 },
  file: { label: "Collect files", w: 168, h: 54 },
  stamp: { label: "Stamp", w: 140, h: 140 },
};
export const FIELD_ORDER: FieldType[] = ["signature", "initials", "text", "date", "file", "checkbox", "radio", "dropdown", "stamp"];
export const FIELD_MIME = "application/x-lh-field";

export const newFieldId = () => "f" + Math.random().toString(36).slice(2, 10);

export function newField(type: FieldType, role: string, x = 0, y = 0): DocField {
  const m = FIELD_META[type];
  const f: DocField = { id: newFieldId(), type, role, x, y, w: m.w, h: m.h, required: type !== "checkbox", label: m.label };
  if (type === "text") f.placeholder = "Enter value";
  if (type === "dropdown") {
    f.placeholder = "Please select...";
    f.options = ["Option 1", "Option 2"];
  }
  if (type === "radio") f.options = ["Option 1", "Option 2"];
  if (type === "date") f.dateFormat = "DD/MM/YYYY";
  if (type === "file") f.maxFiles = 1;
  return f;
}

export const roleOf = (roles: Role[], id: string) => roles.find((r) => r.id === id) ?? roles[0];
export const MIN_SIZE = 14;
export const CHOICE_TYPES: FieldType[] = ["dropdown", "radio", "checkbox"];

/** Answer used for "Show only if": the given answers, else the field's pre-filled value. */
export function answerOf(f: DocField | undefined, answers: Record<string, string> = {}) {
  if (!f) return "";
  const v = answers[f.id] ?? f.value ?? "";
  return f.type === "checkbox" ? (v === "true" ? "true" : "false") : v;
}
/** Is this field shown? (hidden when its condition isn't met — also through a chain of conditions). */
export function isShown(f: DocField, all: DocField[], answers: Record<string, string> = {}, depth = 0): boolean {
  if (!f.showIf || depth > 20) return true;
  const src = all.find((x) => x.id === f.showIf!.field);
  if (!src) return true;
  return isShown(src, all, answers, depth + 1) && answerOf(src, answers) === f.showIf.value;
}

/** Ids of every field whose visibility depends (directly or not) on `id` — those can't be its condition. */
export function dependants(all: DocField[], id: string): Set<string> {
  const out = new Set<string>();
  const walk = (src: string) => {
    for (const f of all) if (f.showIf?.field === src && !out.has(f.id)) {
      out.add(f.id);
      walk(f.id);
    }
  };
  walk(id);
  return out;
}

/** How the signing page/PDF and the editor should talk about a field. */
export function fieldName(f: DocField, roles: Role[]) {
  const role = roles.find((r) => r.id === f.role);
  const opts = f.options?.length ? ` (${f.options.slice(0, 3).join(" / ")}${f.options.length > 3 ? " …" : ""})` : "";
  return `${role?.name ?? "?"} · ${f.label || FIELD_META[f.type].label}${opts}`;
}

/** Workflow (PandaDoc Workflow panel), stored in page settings. */
export type Workflow = {
  signingOrder: boolean; // false = all signers get the link together (staff still first)
  redirectUrl: string; // after the last signature (credit-card templates → payment form)
  reminderDays: number; // 0 = off
  expiryDays: number; // signing link lifetime
  emailSubject: string;
  emailMessage: string;
  /** PandaDoc "Manage" settings. */
  approvalRequired: boolean; // a manager approves before it can be sent
  approvers: string[]; // staff emails who can approve
  /** Recipient permissions. */
  documentForwarding: boolean; // forward to someone else as a CC (view only)
  signatureForwarding: boolean; // hand their signing over to someone else
  suggestEdits: boolean;
  resolveSuggestedEdits: boolean;
  download: boolean; // recipients may download the document
  attachPdf: boolean; // completed email carries the signed PDF
  /** Automations panel: when this happens → email these people. */
  automations: Automation[];
};
export type Automation = {
  id: string;
  when: "sent" | "viewed" | "completed" | "declined";
  action: "notify" | "email_copy"; // email_copy: the signed PDF, only when completed
  emails: string[];
};
export const DEFAULT_WORKFLOW: Workflow = {
  signingOrder: true,
  redirectUrl: "",
  reminderDays: 0,
  expiryDays: 30,
  emailSubject: "",
  emailMessage: "",
  approvalRequired: false,
  approvers: [],
  documentForwarding: false,
  signatureForwarding: false,
  suggestEdits: false,
  resolveSuggestedEdits: false,
  download: true,
  attachPdf: true,
  automations: [],
};
