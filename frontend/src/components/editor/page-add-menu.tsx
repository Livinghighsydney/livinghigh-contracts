/**
 * The "+" above the first page and below the last page (PandaDoc): Cover page · Blank page · Content Library ·
 * Upload file · Add attachment · Canva. Everything is added as whole pages (page break in between).
 */
import { useEffect, useRef, useState } from "react";
import type { Editor, JSONContent } from "@tiptap/react";
import { FilePlus2, FileText, FileUp, LayoutTemplate, LoaderCircle, Paperclip, Plus, Shapes } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { http } from "@/api/http";
import { useFeature } from "@/api/features";
import { InDev } from "@/components/workspace/feature-switches";
import { attachmentApi, documentApi } from "@/api/documents";
import { toBlocks } from "./extensions";
import { newFieldId, type DocField, type Role } from "./fields/fields";

type Where = "top" | "bottom";
const para = (text?: string, attrs?: Record<string, unknown>): JSONContent => ({
  type: "paragraph",
  ...(attrs ? { attrs } : {}),
  ...(text ? { content: [{ type: "text", text }] } : {}),
});
const section = (...content: JSONContent[]): JSONContent => ({ type: "section", content });

/** Put whole pages at the start or the end of the document. */
function addPages(editor: Editor, where: Where, pages: JSONContent[][]) {
  const nodes: JSONContent[] = [];
  pages.forEach((p, i) => {
    if (where === "bottom" || i > 0) nodes.push({ type: "pageBreak" });
    nodes.push(...p);
  });
  if (where === "top") nodes.push({ type: "pageBreak" });
  const at = where === "top" ? 0 : editor.state.doc.content.size;
  editor.chain().insertContentAt(at, nodes).run();
  // cursor into the first new page so typing starts there
  const target = where === "top" ? 2 : at + 3;
  try {
    editor.chain().focus().setTextSelection(Math.min(target, editor.state.doc.content.size - 1)).scrollIntoView().run();
  } catch {
    /* empty page without text position */
  }
}

function coverPage(name: string, roles: Role[]): JSONContent[] {
  const who = roles.find((r) => r.kind === "signer")?.name.replace(/\s+/g, "") ?? "Tenant";
  const v = (n: string): JSONContent => ({ type: "variable", attrs: { name: n } });
  return [
    section(para(), para(), para(), para()),
    section(
      { type: "heading", attrs: { level: 1, textAlign: "center" }, content: [{ type: "text", text: name }] },
      { type: "paragraph", attrs: { textAlign: "center" }, content: [{ type: "text", text: "Prepared for " }, v(`${who}.FirstName`), { type: "text", text: " " }, v(`${who}.LastName`)] },
    ),
    section(
      { type: "paragraph", attrs: { textAlign: "center" }, content: [{ type: "text", text: "Living High" }] },
      { type: "paragraph", attrs: { textAlign: "center" }, content: [v("Document.CreatedDate")] },
    ),
  ];
}

/** PDF pages / pictures → one page each with the picture filling the text width. */
async function filePages(file: File, templateId: string, width: number, onProgress: (s: string) => void): Promise<JSONContent[][]> {
  const pages: JSONContent[][] = [];
  const img = async (blob: Blob, w: number, h: number) => {
    const up = await documentApi.uploadImage(templateId, new File([blob], "page.png", { type: blob.type || "image/png" }));
    const shownW = Math.round(width);
    return [section({ type: "paragraph", content: [{ type: "image", attrs: { src: up.url, width: shownW, height: Math.round((h / w) * shownW) } }] })];
  };
  if (file.type.startsWith("image/")) {
    const bmp = await createImageBitmap(file);
    pages.push(await img(file, bmp.width, bmp.height));
    return pages;
  }
  const { pdfjs } = await import("react-pdf");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  if (pdf.numPages > 30) throw new Error("That PDF has more than 30 pages — split it first.");
  for (let n = 1; n <= pdf.numPages; n++) {
    onProgress(`Adding page ${n} of ${pdf.numPages}…`);
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (width * 2) / base.width }); // 2× for sharp print
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    await page.render({ canvas, viewport: vp }).promise;
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Couldn’t read the page"))), "image/png"));
    if (blob.size > 5 * 1024 * 1024) throw new Error(`Page ${n} is too detailed to add (over 5 MB as a picture).`);
    pages.push(await img(blob, vp.width, vp.height));
  }
  return pages;
}

type Item = { id: string; name: string; folder_id: string | null };

/** Tables in a block made for another page width: shrink their column widths so they fit this page. */
export function fitTables(node: JSONContent, width: number): JSONContent {
  if (node.type === "table") {
    const first = node.content?.[0]?.content ?? [];
    const total = first.reduce((sum, c) => sum + ((c.attrs?.["colwidth"] as number[] | null) ?? []).reduce((a, b) => a + b, 0), 0);
    if (total > width) {
      const k = width / total;
      const scale = (n: JSONContent): JSONContent => ({
        ...n,
        ...(Array.isArray(n.attrs?.["colwidth"]) ? { attrs: { ...n.attrs, colwidth: (n.attrs!["colwidth"] as number[]).map((w) => Math.floor(w * k)) } } : {}),
        ...(n.content ? { content: n.content.map((c) => (c.type === "tableCell" || c.type === "tableHeader" || c.type === "tableRow" ? scale(c) : c)) } : {}),
      });
      return scale(node);
    }
    return node;
  }
  if (node.type === "section") {
    // fields sit on top of the block → move/shrink them by the same factor as its widest table
    const before = JSON.stringify(node.content ?? []);
    const content = (node.content ?? []).map((c) => fitTables(c, width));
    const fields = node.attrs?.["fields"] as DocField[] | undefined;
    if (fields?.length && JSON.stringify(content) !== before) {
      const widest = Math.max(...(node.content ?? []).filter((c) => c.type === "table").map((t) => (t.content?.[0]?.content ?? []).reduce((sum, c) => sum + ((c.attrs?.["colwidth"] as number[] | null) ?? []).reduce((a, b) => a + b, 0), 0)));
      const k = widest > width ? width / widest : 1;
      return { ...node, content, attrs: { ...node.attrs, fields: fields.map((f) => ({ ...f, x: Math.round(f.x * k), w: Math.round(f.w * k) })) } };
    }
    return { ...node, content };
  }
  return node.content ? { ...node, content: node.content.map((c) => fitTables(c, width)) } : node;
}

/** A content block's fields point at the block's own roles → match them to this template's roles by name
 *  (else the same kind, else the first signer) and give them new ids so the block can be added twice. */
export function adoptFields(blocks: JSONContent[], blockRoles: Role[], roles: Role[]): JSONContent[] {
  const key = (n: string) => n.toLowerCase().replace(/\s+/g, "");
  const target = (roleId: string) => {
    const src = blockRoles.find((r) => r.id === roleId);
    const byName = src && roles.find((r) => key(r.name) === key(src.name));
    const byKind = src && roles.find((r) => r.kind === src.kind);
    return (byName ?? byKind ?? roles.find((r) => r.kind === "signer") ?? roles[0])?.id ?? roleId;
  };
  const ids = new Map<string, string>();
  const all = blocks.flatMap((b) => ((b.attrs?.["fields"] as DocField[] | undefined) ?? []));
  for (const f of all) ids.set(f.id, newFieldId());
  return blocks.map((b) => {
    const fields = b.attrs?.["fields"] as DocField[] | undefined;
    if (!fields?.length) return b;
    return {
      ...b,
      attrs: {
        ...b.attrs,
        fields: fields.map((f) => ({
          ...f,
          id: ids.get(f.id)!,
          role: target(f.role),
          ...(f.showIf ? { showIf: { ...f.showIf, field: ids.get(f.showIf.field) ?? f.showIf.field } } : {}),
        })),
      },
    };
  });
}

function ContentLibraryPicker({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (v: boolean) => void; onPick: (content: JSONContent, name: string) => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (open) http.get<Item[]>("/api/content-items/").then(setItems, () => setItems([]));
  }, [open]);
  const list = (items ?? []).filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pick = async (i: Item) => {
    setBusy(i.id);
    try {
      const d = await http.get<{ content: JSONContent }>(`/api/content-items/${i.id}`);
      onPick(d.content, i.name);
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t load that content block.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Content Library</DialogTitle>
          <DialogDescription>Add a saved content block as a new page.</DialogDescription>
        </DialogHeader>
        <input className="pam-search" placeholder="Search content blocks" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <ul className="pam-list">
          {items === null && <li className="pam-empty">Loading…</li>}
          {items !== null && list.length === 0 && <li className="pam-empty">{items.length ? "Nothing matches." : "The content library is empty — add blocks under Templates → Content library."}</li>}
          {list.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => void pick(i)} disabled={!!busy}>
                <Shapes size={15} />
                <span>{i.name}</span>
                {busy === i.id && <LoaderCircle size={14} className="animate-spin" />}
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function PageAddMenu({
  editor,
  where,
  templateId,
  name,
  roles,
  contentWidth,
  onAttachments,
  disabled,
}: {
  editor: Editor;
  where: Where;
  templateId: string;
  name: string;
  roles: Role[];
  contentWidth: number;
  onAttachments: () => void;
  disabled?: boolean;
}) {
  const [library, setLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const has = useFeature();
  const fileIn = useRef<HTMLInputElement>(null);
  const attIn = useRef<HTMLInputElement>(null);
  if (disabled) return <div className={`pam pam-${where}`} />;

  const upload = async (file: File) => {
    if (!/^(application\/pdf|image\/(png|jpeg|webp))$/.test(file.type)) {
      toast.error("Choose a PDF or a picture (PNG, JPG, WEBP).");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast.error("That file is too big (max 25 MB).");
      return;
    }
    setBusy(true);
    const t = toast.loading("Reading the file…");
    try {
      const pages = await filePages(file, templateId, contentWidth, (s) => toast.loading(s, { id: t }));
      addPages(editor, where, pages);
      toast.success(`${pages.length} page${pages.length === 1 ? "" : "s"} added.`, { id: t });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t add that file.", { id: t });
    } finally {
      setBusy(false);
    }
  };
  const attach = async (file: File) => {
    const t = toast.loading(`Attaching ${file.name}…`);
    try {
      await attachmentApi.upload(templateId, file);
      toast.success(`${file.name} attached — recipients get it with the document.`, { id: t });
      onAttachments();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t attach that file.", { id: t });
    }
  };

  return (
    <div className={`pam pam-${where}`}>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="pam-plus" aria-label={where === "top" ? "Add before the first page" : "Add after the last page"} title="Add pages" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={18} />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-52" onCloseAutoFocus={(e) => e.preventDefault()}>
          {where === "top" && (
            <DropdownMenuItem disabled={!has("editor.cover_page")} onClick={() => addPages(editor, "top", [coverPage(name, roles)])}>
              <LayoutTemplate /> Cover page {!has("editor.cover_page") && <InDev />}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => addPages(editor, where, [[section(para())]])}>
            <FileText /> Blank page
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!has("panel.library")} onClick={() => setLibrary(true)}>
            <Shapes /> Content Library {!has("panel.library") && <InDev />}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!has("editor.upload_pages")} onClick={() => fileIn.current?.click()}>
            <FileUp /> Upload file {!has("editor.upload_pages") && <InDev />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!has("panel.attachments")} onClick={() => attIn.current?.click()}>
            <Paperclip /> Add attachment {!has("panel.attachments") && <InDev />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled title="Canva needs a Canva account connection — not set up">
            <FilePlus2 /> Canva <em className="ml-auto text-[10px] not-italic text-muted-foreground">not connected</em>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={fileIn}
        type="file"
        accept="application/pdf,image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void upload(f);
        }}
      />
      <input
        ref={attIn}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void attach(f);
        }}
      />
      <ContentLibraryPicker
        open={library}
        onOpenChange={setLibrary}
        onPick={(content) => {
          const blockRoles = ((content as { roles?: Role[] }).roles ?? []) as Role[];
          const blocks = adoptFields((toBlocks(content as { type?: string; content?: unknown[] }).content ?? []) as JSONContent[], blockRoles, roles);
          const pages: JSONContent[][] = [[]];
          for (const b of blocks) {
            if (b.type === "pageBreak") pages.push([]);
            else pages[pages.length - 1]!.push(b);
          }
          addPages(editor, where, pages.filter((p) => p.length).map((p) => p.map((b) => fitTables(b, contentWidth))));
        }}
      />
    </div>
  );
}
