import type { DataKey, FieldType, Template, TemplateField } from "./types";
import { createCache } from "./store";
import { API_BASE, http } from "./http";

interface BackendField {
  id: string;
  type: FieldType;
  page: number;
  positionX: number;
  positionY: number;
  width: number;
  height: number;
  label?: string | null;
  dataKey?: DataKey | null;
  [extra: string]: unknown;
}

interface BackendTemplate {
  id: string;
  name: string;
  template_key: string;
  description: string;
  documenso_template_id: string | null;
  engine?: "own" | "documenso";
  pdf_storage_key: string | null;
  fields_json: BackendField[];
  kind?: "pdf" | "document";
  doc_field_count?: number;
  folder_id?: string | null;
  archived_at?: string | null;
  created_by?: string;
  created_at: string;
  updated_at?: string | null;
}

// The editor shows data boxes with these icons; Documenso stores every data box as a TEXT field.
const DATA_TYPE: Record<DataKey, FieldType> = {
  tenant_name: "NAME",
  tenant_email: "EMAIL",
  property_address: "TEXT",
  room_number: "TEXT",
  weekly_rent: "TEXT",
  bond_amount: "TEXT",
  start_date: "DATE",
  end_date: "DATE",
};
const DEFAULT_LABEL: Record<string, string> = {
  SIGNATURE: "Signature", INITIALS: "Initials", DATE: "Date signed", NAME: "Full name",
  EMAIL: "Email", TEXT: "Text box", NUMBER: "Number", CHECKBOX: "Checkbox",
  RADIO: "Radio buttons", DROPDOWN: "Dropdown", ATTACHMENT: "Attachment", PHOTO: "Photo",
};
const DATA_LABEL: Record<DataKey, string> = {
  tenant_name: "Tenant name", tenant_email: "Tenant email", property_address: "Property address",
  room_number: "Room number", weekly_rent: "Weekly rent", bond_amount: "Bond amount",
  start_date: "Start date", end_date: "End date",
};

function fromBackend(f: BackendField): TemplateField {
  const { dataKey, label, ...rest } = f;
  if (dataKey) return { ...rest, type: DATA_TYPE[dataKey], dataKey, label: label || DATA_LABEL[dataKey] };
  return { ...rest, label: label || DEFAULT_LABEL[f.type] || f.type };
}

function toBackend(f: TemplateField) {
  // Staff/detail boxes always belong to the operator (backend sets it); other boxes keep who fills them.
  return { ...f, type: f.dataKey ? "TEXT" : f.type, recipient: f.recipient === "operator" ? "operator" : "tenant" };
}

/** Problem that stops saving, or "". Own signing: no required boxes. Old Documenso templates still need a signature. */
export function signatureProblem(fields: TemplateField[], engine: "own" | "documenso"): string {
  if (engine === "own") return "";
  return fields.some((f) => f.type === "SIGNATURE" && !f.dataKey) ? "" : "Add a Tenant Signature box before saving.";
}

export function normalize(t: BackendTemplate): Template {
  const fields = (t.fields_json ?? []).map(fromBackend);
  return {
    id: t.id,
    name: t.name,
    template_key: t.template_key,
    description: t.description ?? "",
    field_count: t.kind === "document" ? (t.doc_field_count ?? 0) : fields.length,
    // Editor templates are ready to send as soon as they exist (no required boxes — user decision 2026-12-01).
    status: t.kind === "document" || ((t.engine === "own" || t.documenso_template_id) && fields.length > 0) ? "ready" : "needs fields",
    engine: t.engine === "own" ? "own" : "documenso",
    kind: t.kind === "document" ? "document" : "pdf",
    folderId: t.folder_id ?? null,
    archivedAt: t.archived_at ?? null,
    created_by: t.created_by ?? "",
    created_at: t.created_at,
    updated_at: t.updated_at ?? t.created_at,
    ...(t.pdf_storage_key ? { pdfUrl: `${API_BASE}/api/templates/${t.id}/pdf` } : {}),
    fields,
  };
}

const cache = createCache<Template[]>(
  async () => (await http.get<BackendTemplate[]>("/api/templates/")).map(normalize),
  [],
  120_000,
);

export const templateApi = {
  list: () => cache.read(),
  get: (key: string) => cache.read().find((t) => t.id === key || t.template_key === key),
  isLoaded: cache.isLoaded,
  reset: cache.reset,
  loadError: cache.error,
  refresh: cache.refresh,

  /** "Upload PDF": the key is made by the backend from the name. */
  async upload(data: { name: string; description?: string; folderId?: string | null }, file: File) {
    const form = new FormData();
    form.append("name", data.name);
    form.append("description", data.description ?? "");
    if (data.folderId) form.append("folder_id", data.folderId);
    form.append("file", file);
    const created = await http.postForm<BackendTemplate>("/api/templates/", form);
    await cache.refresh();
    return normalize(created);
  },

  async remove(key: string) {
    await http.delete(`/api/templates/${key}`);
    await cache.refresh();
  },

  async saveFields(key: string, fields: TemplateField[]) {
    const problem = signatureProblem(fields, templateApi.get(key)?.engine ?? "own");
    if (problem) throw new Error(problem);
    await http.post(`/api/templates/${key}/fields`, { fields: fields.map(toBackend) });
    await cache.refresh();
  },

  /** Switch a template to our own signing (new contracts from it no longer use Documenso). */
  async setEngine(key: string, engine: "own" | "documenso") {
    await http.post(`/api/templates/${key}/engine`, { engine });
    await cache.refresh();
  },
};
