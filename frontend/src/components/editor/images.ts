/**
 * Images in editor templates: uploaded to our storage (POST /api/templates/{id}/assets) and stored in
 * the document as "/api/assets/<id>" — the same in every environment; the browser adds the API address.
 * Ways in: "Image" tile (file picker), drag a picture file onto the page, or paste it.
 */
import type { Editor, JSONContent } from "@tiptap/react";
import { toast } from "sonner";
import { API_BASE } from "@/api/http";
import { documentApi } from "@/api/documents";
import { insertBlocks } from "./block-controls";

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX = 5 * 1024 * 1024;

export const resolveAsset = (src: string | null | undefined) => (src && src.startsWith("/api/") ? `${API_BASE}${src}` : (src ?? ""));
export const unresolveAsset = (src: string | null | undefined) =>
  src && API_BASE && src.startsWith(`${API_BASE}/api/`) ? src.slice(API_BASE.length) : (src ?? "");

export const imageBlock = (src: string): JSONContent => ({
  type: "section",
  content: [{ type: "paragraph", attrs: { textAlign: "center" }, content: [{ type: "image", attrs: { src } }] }],
});

/** Check + upload one picture; returns its "/api/assets/<id>" link, or null (the toast says why). */
export async function uploadPicture(templateId: string, file: File): Promise<string | null> {
  if (!IMAGE_TYPES.includes(file.type)) {
    toast.error("Please use a PNG, JPG, WEBP or GIF picture.");
    return null;
  }
  if (file.size > MAX) {
    toast.error("That picture is too big (max 5 MB).");
    return null;
  }
  const t = toast.loading("Uploading picture…");
  try {
    const { url } = await documentApi.uploadImage(templateId, file);
    toast.success("Picture added — drag a corner to resize, use the align buttons to move it.", { id: t });
    return url;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Couldn’t upload the picture.", { id: t });
    return null;
  }
}

/** Upload one picture and add it as a new block (after the cursor's block, or at `at`). */
export async function addImage(editor: Editor, templateId: string, file: File, at?: number) {
  const url = await uploadPicture(templateId, file);
  if (!url) return;
  if (at !== undefined) editor.chain().insertContentAt(at, imageBlock(url)).run();
  else insertBlocks(editor, [imageBlock(url)]);
}

/** Chooses a file (opens the picker). */
export function chooseFile(onFile: (f: File) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = IMAGE_TYPES.join(",");
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) onFile(f);
  };
  input.click();
}

export function pickImage(editor: Editor, templateId: string) {
  chooseFile((f) => void addImage(editor, templateId, f));
}
