/**
 * Empty picture box: what you get when you drag the "Image" tile onto the page. Click it to choose
 * a picture or drop a picture file on it; it then turns into the picture, in exactly that spot.
 * (Browsers can't open a file picker straight from a drag-and-drop, hence the box.)
 */
import { useState } from "react";
import { Extension, Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { ImagePlus } from "lucide-react";
import { IMAGE_TYPES, chooseFile, uploadPicture } from "./images";

/** Holds the template id for node views that upload (set by the editor screen). */
export const TemplateMeta = Extension.create<Record<string, never>, { templateId: string }>({
  name: "templateMeta",
  addStorage: () => ({ templateId: "" }),
});

function SlotView({ editor, getPos }: NodeViewProps) {
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const edit = editor.isEditable;
  async function use(file: File) {
    const templateId = (editor.storage as unknown as { templateMeta: { templateId: string } }).templateMeta.templateId;
    setBusy(true);
    const url = await uploadPicture(templateId, file);
    setBusy(false);
    const pos = getPos();
    if (!url || typeof pos !== "number") return;
    editor
      .chain()
      .insertContentAt({ from: pos, to: pos + 1 }, { type: "paragraph", attrs: { textAlign: "center" }, content: [{ type: "image", attrs: { src: url } }] })
      .run();
  }
  return (
    <NodeViewWrapper
      className={`img-slot ${over ? "over" : ""}`}
      contentEditable={false}
      onDragOver={(e: React.DragEvent) => {
        if (!edit || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e: React.DragEvent) => {
        const f = [...e.dataTransfer.files].find((x) => IMAGE_TYPES.includes(x.type));
        if (!edit || !f) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        void use(f);
      }}
    >
      <ImagePlus size={26} />
      <b>{busy ? "Uploading…" : "Add a picture"}</b>
      <span>Click to choose, or drop a picture file here</span>
      {edit && (
        <button type="button" className="img-slot-btn" disabled={busy} onClick={() => chooseFile((f) => void use(f))}>
          Choose picture
        </button>
      )}
    </NodeViewWrapper>
  );
}

export const ImageSlot = Node.create({
  name: "imageSlot",
  group: "block",
  atom: true,
  selectable: true,
  parseHTML: () => [{ tag: "div[data-image-slot]" }],
  renderHTML: () => ["div", { "data-image-slot": "" }],
  addNodeView() {
    return ReactNodeViewRenderer(SlotView);
  },
});
