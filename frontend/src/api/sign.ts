/** Public signing page API — no staff login. The link token is the key; the email code adds a cookie. */
import { API_BASE, http } from "./http";
import type { RecipientRole } from "./types";

export type SignStage = "sign" | "signed" | "waiting" | "view" | "closed";
export type FieldValue = string | boolean | string[] | null;

export interface SignFile {
  id: string;
  filename: string;
  content_type: string;
  url: string;
}

export interface SignField {
  id: string;
  type: string;
  page: number;
  positionX: number;
  positionY: number;
  width: number;
  height: number;
  label?: string | null;
  placeholder?: string | null;
  required?: boolean;
  options?: string[] | null;
  defaultOption?: string | null;
  direction?: "vertical" | "horizontal" | null;
  fontSize?: number | null;
  textAlign?: "left" | "center" | "right" | null;
  characterLimit?: number | null;
  tickOnly?: boolean;
  showText?: boolean;
  optionLabel?: string | null;
  group?: string | null;
  groupMode?: "one" | "any" | null;
  dateInput?: boolean;
  maxFiles?: number | null;
  showIf?: { field: string; equals: string | boolean } | null;
  staffFill?: boolean;
  linkTo?: string | null;
  whiteout?: boolean;
  owner: string; // "operator" | "tenant" (PDF templates) or the template role id (editor templates)
  docType?: string;
  editable: boolean;
  /** Text, tick (bool), choices (list), upload id(s); someone else's upload → true ("provided"). */
  value: FieldValue;
  files?: SignFile[];
}

export interface SignPage {
  stage: SignStage;
  role: RecipientRole;
  slot: number;
  title: string;
  reference: string | null;
  name: string;
  email_hint: string;
  needs_code: boolean;
  consent_text: string;
  consented: boolean;
  fields?: SignField[];
  extra_tenant?: boolean;
  people?: { role?: RecipientRole; slot?: number; role_id?: string | null; role_name?: string; name: string; status: string; signed_at: string | null; me?: boolean }[];
  // ---- editor templates (kind "document") ----
  kind?: "document";
  role_id?: string | null;
  role_name?: string;
  doc?: { content: import("@tiptap/react").JSONContent; page_settings: Partial<import("./documents").PageSettings> };
  variables?: Record<string, string>;
  field_defs?: Record<string, Partial<SignField> & { type: string; docType?: string }>;
  field_state?: Record<string, { owner: string; editable: boolean; value: FieldValue; done: boolean; files?: SignFile[] }>;
  permissions?: { download: boolean; documentForwarding: boolean; signatureForwarding: boolean; suggestEdits: boolean; resolveSuggestedEdits: boolean };
  redirect_url?: string;
  attachments?: { id: string; name: string; size: number | null; content_type: string | null }[];
  suggestions?: { id: string; by: string; text: string; quote: string; at: string; resolved_by: string | null; resolved_at: string | null }[];
  completed?: boolean;
  /** Closed for now: Living High is changing the document and will send a new link. */
  updating?: boolean;
  signed_copy_ready?: boolean;
}

const base = (token: string) => `/api/sign/${encodeURIComponent(token)}`;

export const signApi = {
  page: (token: string) => http.get<SignPage>(base(token)),
  pdfUrl: (token: string) => `${API_BASE}${base(token)}/pdf`,
  sendCode: (token: string) => http.post<{ sent: boolean; email_hint: string }>(`${base(token)}/code`),
  verifyCode: (token: string, code: string) => http.post<{ verified: boolean }>(`${base(token)}/code/verify`, { code }),
  consent: (token: string) => http.post<{ consented: boolean }>(`${base(token)}/consent`),
  saveValues: (token: string, values: Record<string, FieldValue>) =>
    http.put<{ values: Record<string, FieldValue>; custom_values: Record<string, FieldValue> | null }>(
      `${base(token)}/values`,
      { values },
    ),
  upload: (
    token: string,
    fieldId: string,
    file: Blob,
    filename: string,
    extra: { capture?: "camera" | "file"; signature_kind?: "drawn" | "typed" } = {},
  ) => {
    const form = new FormData();
    form.append("field_id", fieldId);
    form.append("file", file, filename);
    if (extra.capture) form.append("capture", extra.capture);
    if (extra.signature_kind) form.append("signature_kind", extra.signature_kind);
    return http.postForm<SignFile & { values: Record<string, FieldValue> }>(`${base(token)}/upload`, form);
  },
  removeUpload: (token: string, uploadId: string) =>
    http.delete<{ values: Record<string, FieldValue> }>(`${base(token)}/upload/${uploadId}`),
  finish: (token: string) => http.post<{ signed: boolean; completed: boolean }>(`${base(token)}/finish`),
  decline: (token: string, reason: string) => http.post<{ declined: boolean }>(`${base(token)}/decline`, { reason }),
  // editor templates
  documentPdfUrl: (token: string) => `${API_BASE}${base(token)}/document.pdf`,
  attachmentUrl: (token: string, id: string) => http.get<{ url: string }>(`${base(token)}/attachments/${id}`),
  forward: (token: string, name: string, email: string) => http.post<{ forwarded: boolean }>(`${base(token)}/forward`, { name, email }),
  reassign: (token: string, name: string, email: string, reason: string) =>
    http.post<{ reassigned: boolean }>(`${base(token)}/reassign`, { name, email, reason }),
  suggest: (token: string, text: string, quote: string) => http.post<{ id: string }>(`${base(token)}/suggestions`, { text, quote }),
  resolve: (token: string, id: string) => http.post<{ ok: boolean }>(`${base(token)}/suggestions/${id}/resolve`),
};

export interface VerifyResult {
  reference: string;
  status: string;
  completed_at: string | null;
  signers: { name: string; role: string; signed_at: string | null }[];
  signed_sha256: string | null;
}
export const verifyApi = {
  get: (reference: string) => http.get<VerifyResult>(`/api/verify/${encodeURIComponent(reference)}`),
};
