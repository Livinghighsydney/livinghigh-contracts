export type ContractStatus =
  "draft" | "queued" | "sent" | "viewed" | "completed" | "archived" | "rejected" | "cancelled";
export interface Contract {
  id: string;
  template_key: string;
  status: ContractStatus;
  tenant_name: string;
  tenant_email: string;
  property_address: string;
  room_number?: string;
  weekly_rent: number;
  bond_amount: number;
  start_date: string;
  end_date?: string;
  /** Staff answers to the template's staff fields: {field id: text | ["checked", ...]} */
  custom_values?: Record<string, string | string[]>;
  /** Queued (Documenso rate limit): when the app will try to send it. */
  next_send_at?: string | null;
  /** "own" = our signing engine; "documenso" = older contracts. */
  engine?: "own" | "documenso";
  /** Document ID, e.g. LH-20261130-6F2A9C (own engine). */
  reference?: string | null;
  completed_at?: string | null;
  /** People on the agreement (own engine). */
  recipients?: Recipient[];
  /** Editor templates: "document" — the contract keeps its own copy of the document. */
  kind?: "pdf" | "document";
  title?: string | null;
  template_id?: string | null;
  approval_status?: "pending" | "approved" | "rejected" | null;
  approval_required?: boolean;
  approval_by?: string | null;
  approval_note?: string | null;
  /** Goes out by itself as soon as it's approved. */
  send_on_approval?: boolean;
  suggestions?: { id: string; by: string; text: string; quote: string; at: string; resolved_by: string | null; resolved_at: string | null }[];
  variables?: Record<string, string>;
  sent_at?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}
export type RecipientRole = "operator" | "tenant" | "viewer";
export interface Recipient {
  id: string;
  role: RecipientRole;
  slot: number;
  name: string;
  email: string;
  /** waiting (not their turn) | sent | opened | signed | declined | viewer */
  status: "waiting" | "sent" | "opened" | "signed" | "declined" | "viewer";
  opened_at?: string | null;
  signed_at?: string | null;
  declined_at?: string | null;
  require_code: boolean;
  has_link: boolean;
  /** Editor templates: the template role this person plays. */
  role_id?: string | null;
  role_name?: string | null;
  sign_order?: number;
}
export interface ContractEvent {
  /** created, sent, email sent, opened, signed, completed, link copied, agreed to e-sign … */
  type: string;
  created_at: string;
  /** Own engine: the person it's about, their role, the staff member who did it, where from. */
  who?: string;
  role?: RecipientRole;
  by?: string;
  ip?: string;
  device?: string;
}
// The backend also supports NUMBER / CHECKBOX / RADIO / DROPDOWN (set up with the earlier editor).
export type FieldType =
  | "SIGNATURE" | "INITIALS" | "DATE" | "NAME" | "EMAIL" | "TEXT"
  | "NUMBER" | "CHECKBOX" | "RADIO" | "DROPDOWN"
  | "ATTACHMENT" | "PHOTO";
export type DataKey =
  | "tenant_name"
  | "tenant_email"
  | "property_address"
  | "room_number"
  | "weekly_rent"
  | "bond_amount"
  | "start_date"
  | "end_date";
export interface TemplateField {
  id: string;
  type: FieldType;
  page: number;
  positionX: number;
  positionY: number;
  width: number;
  height: number;
  dataKey?: DataKey;
  /** Staff answer it on the New Contract form; the tenant sees it read-only. */
  staffFill?: boolean;
  /** Tick box: box only, placed exactly over a box printed on the PDF. */
  tickOnly?: boolean;
  /** Staff tick box: the question (boxes with the same question are answered together) … */
  group?: string;
  /** … and what this box means, e.g. "Yes". */
  optionLabel?: string;
  /** Staff pick one box (radio) or any boxes (checkboxes) for this question. */
  groupMode?: "one" | "any";
  /** Tick box: also print its text (label, or "This box means" for staff boxes) next to the box. */
  showText?: boolean;
  /** Staff Text field answered with a date picker on New Contract; printed as dd/mm/yyyy. */
  dateInput?: boolean;
  /** Staff field: show the same answer as another staff field (like PandaDoc "Copy and link"). */
  linkTo?: string | null;
  /** Staff field: prefilled, but the tenant may change it when signing. */
  tenantEditable?: boolean;
  /** Own engine: who fills a non-staff box — the tenant or the operator (Living High). */
  recipient?: "tenant" | "operator";
  /** Show this box only when another box (same person) has this answer. */
  showIf?: { field: string; equals: string } | null;
  /** Attachment: how many files (e.g. ID front + back). */
  maxFiles?: number | null;
  /** White background behind the answer — hides old text printed on the PDF. */
  whiteout?: boolean;
  label: string;
  // Extra settings kept from the backend (required, options, fontSize…) pass through untouched.
  [extra: string]: unknown;
}
export interface Template {
  id: string;
  name: string;
  template_key: string;
  description: string;
  field_count: number;
  status: "needs fields" | "ready";
  /** "own" = our signing engine; "documenso" = set up in Documenso (older templates). */
  engine: "own" | "documenso";
  /** "pdf" = uploaded PDF with boxes on top · "document" = built in our editor. */
  kind: "pdf" | "document";
  folderId: string | null;
  archivedAt: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  pdfUrl?: string;
  fields: TemplateField[];
}
