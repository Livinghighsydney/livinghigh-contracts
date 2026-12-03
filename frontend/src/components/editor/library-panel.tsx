/** Content library panel: put a saved block into this document, or save the block you're in for later. */
import { useState } from "react";
import type { Editor, JSONContent } from "@tiptap/react";
import { LoaderCircle, Save, Shapes } from "lucide-react";
import { toast } from "sonner";
import { authApi } from "@/api/auth";
import { http } from "@/api/http";
import { libraryApi } from "@/api/library";
import { hasModule } from "@/api/modules";
import { useResourceVersion } from "@/api/store";
import { insertBlocks } from "./block-controls";
import { toBlocks } from "./extensions";
import type { Role } from "./fields/fields";
import { adoptFields, fitTables } from "./page-add-menu";

/** The blocks the cursor / selection touches. */
function selectedBlocks(editor: Editor): JSONContent[] {
  const { from, to } = editor.state.selection;
  const out: JSONContent[] = [];
  editor.state.doc.forEach((node, pos) => {
    if (pos < Math.max(to, from + 1) && pos + node.nodeSize > from) out.push(node.toJSON() as JSONContent);
  });
  return out.filter((n) => n.type === "section");
}

export function LibraryPanel({ editor, roles, contentWidth, readOnly }: { editor: Editor; roles: Role[]; contentWidth: number; readOnly: boolean }) {
  useResourceVersion();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [name, setName] = useState("");
  const items = libraryApi.contentItems();
  const list = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const canSave = !readOnly && authApi.canManageTemplates() && hasModule("editor");

  async function insert(id: string) {
    setBusy(id);
    try {
      const d = await http.get<{ content: JSONContent & { roles?: Role[] } }>(`/api/content-items/${id}`);
      const blocks = (toBlocks(d.content as { type?: string; content?: unknown[] }).content ?? []) as JSONContent[];
      insertBlocks(editor, adoptFields(blocks, d.content.roles ?? [], roles).map((b) => fitTables(b, contentWidth)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t add that content block.");
    } finally {
      setBusy("");
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const blocks = selectedBlocks(editor);
    if (!blocks.length) {
      toast.error("Click in the block you want to save first.");
      return;
    }
    setBusy("save");
    try {
      const item = await libraryApi.createContentItem(name.trim(), null);
      await http.patch(`/api/content-items/${item.id}`, { content: { type: "doc", content: blocks, roles } });
      toast.success(`“${name.trim()}” saved in the content library.`);
      setName("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn’t save it.");
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      <p className="doc-panel-hint">Click a block to add it under the one with the cursor. Its boxes go to the role with the same name.</p>
      <input className="pam-search" placeholder="Search content blocks" aria-label="Search content blocks" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="pam-list">
        {list.length === 0 && <li className="pam-empty">{items.length ? "Nothing matches." : "No content blocks yet."}</li>}
        {list.map((i) => (
          <li key={i.id}>
            <button type="button" disabled={readOnly || !!busy} onClick={() => void insert(i.id)}>
              <Shapes size={15} />
              <span>{i.name}</span>
              {busy === i.id && <LoaderCircle size={14} className="animate-spin" />}
            </button>
          </li>
        ))}
      </ul>
      {canSave && (
        <form className="doc-design mt-4" onSubmit={(e) => void save(e)}>
          <p className="doc-panel-section">Save for later</p>
          <p className="doc-panel-hint">Saves the block with the cursor (or every block you selected), with its boxes.</p>
          <label>
            Name
            <input type="text" value={name} maxLength={255} placeholder="e.g. House rules" onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="dz-btn w-full justify-center" disabled={!name.trim() || !!busy}>
            {busy === "save" ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />} Save to content library
          </button>
        </form>
      )}
    </>
  );
}
