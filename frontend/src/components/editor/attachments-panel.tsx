/**
 * Attachments (PandaDoc): files that travel with every document made from this template — recipients can open
 * and download them from the signing page, and they're listed on the completion email. Up to 10 files,
 * PDF / pictures / Word / Excel / PowerPoint, max 15 MB each. Files a recipient must upload = "Collect files" field.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, FileText, LoaderCircle, Paperclip, Pencil, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { attachmentApi, type Attachment } from "@/api/documents";

const MAX_FILES = 10;
const MAX_MB = 15;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx";

const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export function AttachmentsPanel({ templateId, readOnly }: { templateId: string; readOnly: boolean }) {
  const [items, setItems] = useState<Attachment[] | null>(null);
  const [busy, setBusy] = useState(0);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    attachmentApi.list(templateId).then(setItems, () => setItems([]));
  }, [templateId]);
  useEffect(load, [load]);

  const upload = async (files: FileList | File[]) => {
    const list = [...files];
    const room = MAX_FILES - (items?.length ?? 0);
    if (list.length > room) toast.error(`A template can have up to ${MAX_FILES} attachments.`);
    for (const f of list.slice(0, Math.max(0, room))) {
      if (f.size > MAX_MB * 1024 * 1024) {
        toast.error(`${f.name} is bigger than ${MAX_MB} MB.`);
        continue;
      }
      setBusy((n) => n + 1);
      try {
        const a = await attachmentApi.upload(templateId, f);
        setItems((cur) => [...(cur ?? []), a]);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : `Couldn’t upload ${f.name}.`);
      } finally {
        setBusy((n) => n - 1);
      }
    }
  };

  const rename = async (a: Attachment) => {
    const name = window.prompt("File name", a.name)?.trim();
    if (!name || name === a.name) return;
    try {
      const u = await attachmentApi.update(templateId, a.id, { name });
      setItems((cur) => cur?.map((x) => (x.id === a.id ? u : x)) ?? null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t rename the file.");
    }
  };
  const remove = async (a: Attachment) => {
    if (!window.confirm(`Remove “${a.name}” from this template? Documents already sent keep it.`)) return;
    try {
      await attachmentApi.remove(templateId, a.id);
      setItems((cur) => cur?.filter((x) => x.id !== a.id) ?? null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t remove the file.");
    }
  };
  const move = async (i: number, j: number) => {
    if (!items) return;
    const next = [...items];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setItems(next.map((x, k) => ({ ...x, position: k })));
    try {
      await Promise.all(next.map((x, k) => (x.position !== k ? attachmentApi.update(templateId, x.id, { position: k }) : null)));
    } catch {
      toast.error("Couldn’t save the new order.");
      load();
    }
  };
  const open = async (a: Attachment) => {
    try {
      const { url } = await attachmentApi.downloadUrl(templateId, a.id);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t open the file.");
    }
  };

  return (
    <div className="att">
      <p className="doc-panel-hint">
        Files sent with every document made from this template (house rules, price list …). Recipients can open and download them while signing.
      </p>
      {!readOnly && (
        <div
          className={`att-drop ${drag ? "on" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
          }}
        >
          <Upload size={18} />
          <span>Drop files here or</span>
          <button type="button" className="dz-btn" onClick={() => input.current?.click()} disabled={(items?.length ?? 0) >= MAX_FILES}>
            Upload from computer
          </button>
          <em>PDF, pictures, Word, Excel, PowerPoint · up to {MAX_MB} MB · {MAX_FILES} files</em>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void upload(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      )}
      {items === null && <p className="doc-panel-hint">Loading…</p>}
      {items?.length === 0 && !busy && (
        <p className="att-empty">
          <Paperclip size={14} /> No attachments yet.
        </p>
      )}
      <ul className="att-list">
        {items?.map((a, i) => (
          <li key={a.id}>
            <FileText size={16} className="shrink-0 text-muted-foreground" />
            <button type="button" className="att-name" onClick={() => void open(a)} title="Open">
              <span>{a.name}</span>
              <em>{size(a.size)}</em>
            </button>
            <button type="button" onClick={() => void open(a)} aria-label={`Download ${a.name}`} title="Download">
              <Download size={13} />
            </button>
            {!readOnly && (
              <>
                <button type="button" disabled={i === 0} onClick={() => void move(i, i - 1)} aria-label="Move up" title="Move up">
                  <ArrowUp size={13} />
                </button>
                <button type="button" disabled={i === items.length - 1} onClick={() => void move(i, i + 1)} aria-label="Move down" title="Move down">
                  <ArrowDown size={13} />
                </button>
                <button type="button" onClick={() => void rename(a)} aria-label={`Rename ${a.name}`} title="Rename">
                  <Pencil size={13} />
                </button>
                <button type="button" className="danger" onClick={() => void remove(a)} aria-label={`Remove ${a.name}`} title="Remove">
                  <Trash2 size={13} />
                </button>
              </>
            )}
          </li>
        ))}
        {busy > 0 && (
          <li className="att-busy">
            <LoaderCircle size={14} className="animate-spin" /> Uploading…
          </li>
        )}
      </ul>
      <p className="doc-panel-hint">To ask a recipient to upload a file (ID, payslip), use the “Collect files” field instead.</p>
    </div>
  );
}
