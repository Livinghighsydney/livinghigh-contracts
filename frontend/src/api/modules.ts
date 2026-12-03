/**
 * Finished modules that show "Coming soon" until they're switched on (user decision 2026-12-03).
 * Always visible: the whole Templates page with everything migrated from PandaDoc (open to look, organise).
 * Nothing is deleted — the backend decides (Settings → Modules, backend/app/modules.py) and sends the list with the
 * signed-in user. What each one contains: ROADMAP.md → "Coming soon modules".
 */
export type ModuleKey = "new_contract" | "own_signing" | "editor" | "editor_sending" | "forms";

export const MODULE_INFO: Record<ModuleKey, { label: string; text: string }> = {
  new_contract: { label: "New contract", text: "Create a contract from a template and send it for signing." },
  editor: { label: "Document editor", text: "Create and edit templates and content blocks right here, without uploading a PDF." },
  own_signing: { label: "Living High signing", text: "Our own signing page, certificate and audit log." },
  editor_sending: { label: "Send editor documents", text: "Send agreements made in the document editor for signing." },
  forms: { label: "Forms", text: "A public link that anyone can open to fill in and sign their own copy." },
};
export const MODULE_ORDER: ModuleKey[] = ["new_contract", "editor", "own_signing", "editor_sending", "forms"];

/** One switch on Settings → Modules. */
export interface ModuleSwitch {
  key: ModuleKey;
  on: boolean;
  needs: ModuleKey[];
  warning: string | null;
}

let on: ReadonlySet<string> = new Set();

/** Called by auth.ts whenever the signed-in user (and so the list) changes. Missing list = everything hidden. */
export function setModules(list: readonly string[] | undefined) {
  on = new Set(list ?? []);
}
export const hasModule = (key: ModuleKey) => on.has(key);
export const comingSoon = () => MODULE_ORDER.filter((m) => !on.has(m));
