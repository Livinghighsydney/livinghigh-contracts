/**
 * Feature switches inside the template editor and New contract (user decision 2026-12-07).
 * Finer than modules.ts: one panel, block, setting or button. Hidden ones stay in the code and show greyed out as
 * "In development". Only people who may switch modules change them ("Features" button in the editor / New contract).
 * The backend keeps the list (backend/app/features.py — keep the keys in sync) and sends it with the signed-in user.
 */
import { useResourceVersion } from "./store";

export type FeatureGroup = "Editor panels" | "Blocks" | "Editor" | "Manage settings" | "New contract" | "Access";

export interface Feature {
  key: string;
  label: string;
  group: FeatureGroup;
  /** On in the "Basic only" preset: enough to edit a template and send it for signing. */
  basic: boolean;
  text?: string;
}

export const FEATURES: Feature[] = [
  { key: "panel.blocks", label: "Add blocks", group: "Editor panels", basic: true },
  { key: "panel.roles", label: "Roles", group: "Editor panels", basic: true },
  { key: "panel.fields", label: "Fields", group: "Editor panels", basic: true },
  { key: "panel.library", label: "Content library", group: "Editor panels", basic: false, text: "Also “Content Library” in the add-pages menu." },
  { key: "panel.variables", label: "Variables", group: "Editor panels", basic: false },
  { key: "panel.design", label: "Design", group: "Editor panels", basic: false },
  { key: "panel.workflow", label: "Workflow", group: "Editor panels", basic: false },
  { key: "panel.attachments", label: "Attachments", group: "Editor panels", basic: false, text: "Also “Add attachment” in the add-pages menu." },
  { key: "panel.automations", label: "Automations", group: "Editor panels", basic: false },
  { key: "panel.pricing", label: "Pricing", group: "Editor panels", basic: false },

  { key: "block.text", label: "Text", group: "Blocks", basic: true },
  { key: "block.h1", label: "Heading 1", group: "Blocks", basic: true },
  { key: "block.h2", label: "Heading 2", group: "Blocks", basic: true },
  { key: "block.h3", label: "Heading 3", group: "Blocks", basic: true },
  { key: "block.bullets", label: "Bullet list", group: "Blocks", basic: true },
  { key: "block.numbers", label: "Numbered list", group: "Blocks", basic: true },
  { key: "block.table", label: "Table", group: "Blocks", basic: true },
  { key: "block.quote", label: "Quote", group: "Blocks", basic: false },
  { key: "block.divider", label: "Divider", group: "Blocks", basic: true },
  { key: "block.pricing", label: "Pricing table", group: "Blocks", basic: false },
  { key: "block.pagebreak", label: "Page break", group: "Blocks", basic: true },
  { key: "block.image", label: "Image", group: "Blocks", basic: true },
  { key: "block.video", label: "Video", group: "Blocks", basic: false },
  { key: "block.columns", label: "Columns", group: "Blocks", basic: false },
  { key: "block.toc", label: "Table of contents", group: "Blocks", basic: false },
  { key: "block.signature", label: "Signature block", group: "Blocks", basic: true },

  { key: "editor.add_pages", label: "Add pages (+ buttons above and below the pages)", group: "Editor", basic: true },
  { key: "editor.cover_page", label: "Cover page", group: "Editor", basic: false },
  { key: "editor.upload_pages", label: "Upload a file as pages", group: "Editor", basic: false },
  { key: "editor.preview", label: "Preview as a signer", group: "Editor", basic: true },
  { key: "editor.manage", label: "Manage roles and settings", group: "Editor", basic: true },

  { key: "manage.signing_order", label: "Set signing order", group: "Manage settings", basic: true },
  { key: "manage.approval", label: "Approval required", group: "Manage settings", basic: false },
  { key: "manage.redirect", label: "Redirect after completion", group: "Manage settings", basic: false },
  { key: "manage.permissions", label: "Recipient permissions", group: "Manage settings", basic: false, text: "Forwarding, suggest edits, download, PDF in the email." },

  { key: "contract.cc", label: "Copy to (CC)", group: "New contract", basic: true },
  { key: "contract.more_tenants", label: "More tenants (PDF templates)", group: "New contract", basic: true },
  { key: "contract.review_edit", label: "Review & edit document before sending", group: "New contract", basic: false },
  { key: "contract.email", label: "Write the email (subject and message)", group: "New contract", basic: true },
  { key: "contract.sign_now", label: "Send & fill in / sign now", group: "New contract", basic: true },

  { key: "access.member_templates", label: "Members can edit templates", group: "Access", basic: true, text: "Off = only Admins and Managers. Members still can’t approve." },
];

export const FEATURE_GROUPS: FeatureGroup[] = ["Editor panels", "Blocks", "Editor", "Manage settings", "New contract", "Access"];

/** Basic only: what's switched off by the preset. */
export const BASIC_OFF = FEATURES.filter((f) => !f.basic).map((f) => f.key);

let off: ReadonlySet<string> = new Set();

/** Called by auth.ts with the signed-in user's list. */
export function setFeaturesOff(list: readonly string[] | undefined) {
  off = new Set(list ?? []);
}
export const featuresOff = () => [...off];
export const hasFeature = (key: string) => !off.has(key);

/** Same as hasFeature, but re-renders the component when someone flips a switch. */
export function useFeature() {
  useResourceVersion();
  return hasFeature;
}
