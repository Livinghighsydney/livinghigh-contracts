import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { EditorContent, useEditor, type JSONContent } from "@tiptap/react";
import { ArrowLeft, Check, ChevronRight, CloudOff, Eye, Folder as FolderIcon, LoaderCircle, Send, Settings2, ZoomIn } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { documentApi, PAGE_MM, withDefaults, type PageSettings, type TemplateDocument } from "@/api/documents";
import { http } from "@/api/http";
import { hasModule } from "@/api/modules";
import { SoonBadge } from "@/components/workspace/coming-soon";
import { contractApi, type ContractDocument } from "@/api/contracts";
import { useNavigate } from "@tanstack/react-router";
import { folderPath, libraryApi } from "@/api/library";
import { authApi } from "@/api/auth";
import { useResourceVersion } from "@/api/store";
import { documentExtensions, toBlocks } from "./extensions";
import { EditorToolbar } from "./toolbar";
import { PANELS, SidePanel, SideRail, type PanelId } from "./side-panel";
import { useFeature } from "@/api/features";
import { FeaturesButton, InDev } from "@/components/workspace/feature-switches";
import { BLOCK_MIME, BlockControls } from "./block-controls";
import { FieldLayer } from "./fields/field-layer";
import { IMAGE_TYPES, addImage } from "./images";
import { ManageDialog } from "./fields/manage-dialog";
import { PageAddMenu } from "./page-add-menu";
import { PageFlowMarkers } from "./page-flow";
import { designStyle } from "./design/design";
import { pageChromeKey } from "./design/page-chrome";
import "./document.css";

const MM = 96 / 25.4; // CSS px per millimetre
type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

/** Content library block as an editor document: roles + page settings live inside its saved JSON. */
type ContentDoc = { type: "doc"; content: JSONContent[]; roles?: PageSettings["roles"]; page_settings?: Partial<PageSettings> };
async function loadContentItem(id: string): Promise<TemplateDocument> {
  const d = await http.get<{ id: string; name: string; folder_id: string | null; content: ContentDoc; updated_at: string }>(`/api/content-items/${id}`);
  const c = d.content ?? { type: "doc", content: [] };
  return {
    id: d.id,
    name: d.name,
    kind: "document",
    folder_id: d.folder_id,
    content: { type: "doc", content: c.content ?? [] },
    page_settings: { ...(c.page_settings ?? {}), ...(c.roles?.length ? { roles: c.roles } : {}) },
    updated_at: d.updated_at,
  };
}

export type EditorKind = "template" | "content" | "contract";

/** A draft contract's own copy of the document (editor templates — ROADMAP 14.8). */
async function loadContractDoc(id: string): Promise<TemplateDocument> {
  const d = await contractApi.getDocument(id);
  contractMeta.set(id, d);
  return { id: d.id, name: d.name, kind: "document", folder_id: null, content: d.content, page_settings: d.page_settings, updated_at: d.updated_at };
}
const contractMeta = new Map<string, ContractDocument>();

export function DocumentEditor({ id, kind = "template" }: { id: string; kind?: EditorKind }) {
  const [doc, setDoc] = useState<TemplateDocument>();
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let alive = true;
    (kind === "content" ? loadContentItem(id) : kind === "contract" ? loadContractDoc(id) : documentApi.get(id))
      .then((d) => alive && setDoc(d))
      .catch((e: unknown) => alive && setLoadError(e instanceof Error ? e.message : "Couldn’t open it."));
    return () => {
      alive = false;
    };
  }, [id, kind]);
  if (loadError)
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="empty-state">
          <p>{loadError}</p>
          <Button asChild variant="outline">
            <Link to="/templates">Back to templates</Link>
          </Button>
        </div>
      </div>
    );
  if (!doc)
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-muted-foreground">
        <LoaderCircle className="animate-spin" /> Opening…
      </div>
    );
  return <EditorScreen key={doc.id} initial={doc} kind={kind} />;
}

function EditorScreen({ initial, kind }: { initial: TemplateDocument; kind: EditorKind }) {
  const isContent = kind === "content";
  const isContract = kind === "contract";
  const meta = isContract ? contractMeta.get(initial.id) : undefined;
  const navigate = useNavigate();
  const [sending, setSending] = useState(false);
  useResourceVersion();
  // Document templates can always be opened; changing them waits for the "editor" module (Coming soon).
  const lookOnly = !isContract && !hasModule("editor");
  const canEdit = isContract ? meta?.status === "draft" : authApi.canManageTemplates() && !lookOnly;
  const [name, setName] = useState(initial.name);
  const [page, setPage] = useState<PageSettings>(() => withDefaults(initial.page_settings));
  const [panel, setPanel] = useState<PanelId | null>(lookOnly ? null : "blocks");
  const [field, setField] = useState<string | null>(null);
  // "Preview as [role]": what that person sees on the signing page (own fields active, others greyed out).
  const [preview, setPreview] = useState<string | null>(null);
  const [manage, setManageRaw] = useState(false);
  // Features hidden by the switches (api/features.ts) show greyed out as "In development".
  const has = useFeature();
  const soonPanels = PANELS.map((p) => p.id).filter((id) => !has(`panel.${id}`));
  const shownPanel = panel && !soonPanels.includes(panel) ? panel : null;
  const setManage = (v: boolean) => setManageRaw(v && has("editor.manage"));
  // Selecting a field opens its settings (PandaDoc does the same).
  const selectField = useCallback((id: string | null) => {
    setField(id);
    if (id) setPanel("fields");
  }, []);
  const [zoom, setZoom] = useState(1);
  const [state, setState] = useState<SaveState>("saved");
  const unsaved = useRef(false); // same as `state`, but readable right away (Send must not go out with old text)
  const touch = useCallback(() => {
    unsaved.current = true;
    setState((s) => (s === "conflict" ? s : "dirty"));
  }, []);
  const base = useRef(initial.updated_at);
  const timer = useRef<number | undefined>(undefined);
  const pageRef = useRef(page);
  pageRef.current = page;
  const sheetRef = useRef<HTMLDivElement>(null);
  const design = useMemo(() => designStyle(page.design), [page.design]);

  const editor = useEditor({
    extensions: documentExtensions(),
    content: toBlocks(initial.content as { type?: string; content?: unknown[] }) as JSONContent,
    editable: canEdit,
    immediatelyRender: false, // the app renders on the server first (TanStack Start)
    editorProps: {
      attributes: { class: "doc-content", spellcheck: "true" },
      // Blocks dragged in from the side panel are copies — never delete the current selection on drop.
      dragCopies: (e) => !!e.dataTransfer?.types.includes(BLOCK_MIME),
      // A picture file dropped or pasted onto the page becomes an image block.
      handleDrop: (view, event) => {
        const file = [...(event.dataTransfer?.files ?? [])].find((f) => IMAGE_TYPES.includes(f.type));
        if (!file || !editorRef.current) return false;
        event.preventDefault();
        const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
        const $p = hit ? view.state.doc.resolve(hit.pos) : null;
        void addImage(editorRef.current, initial.id, file, $p && $p.depth > 0 ? $p.after(1) : undefined);
        return true;
      },
      handlePaste: (_view, event) => {
        const file = [...(event.clipboardData?.files ?? [])].find((f) => IMAGE_TYPES.includes(f.type));
        if (!file || !editorRef.current) return false;
        void addImage(editorRef.current, initial.id, file);
        return true;
      },
    },
    onUpdate: () => touch(),
  });
  const editorRef = useRef(editor);
  editorRef.current = editor;
  // pictures are uploaded to the template (contracts: the template they came from)
  const assetOwner = isContract ? (meta?.template_id ?? initial.id) : initial.id;
  if (editor) (editor.storage as unknown as { templateMeta: { templateId: string } }).templateMeta.templateId = assetOwner;

  // Header / footer / table of contents read the design from editor storage → redraw when it changes.
  useEffect(() => {
    if (!editor) return;
    const st = (editor.storage as unknown as { pageChrome: { design: unknown; onOpen: () => void } }).pageChrome;
    st.design = page.design;
    st.onOpen = () => setPanel("design");
    editor.view.dispatch(editor.state.tr.setMeta(pageChromeKey, true).setMeta("addToHistory", false));
  }, [editor, page.design]);

  useEffect(() => {
    editor?.setEditable(canEdit && !preview && !sending, false); // false = no "update" event (nothing to save)
    if (preview) setField(null);
  }, [editor, canEdit, preview, sending]);

  // One save at a time: a second save started before the first returned would send the old
  // "last saved" time and look like someone else's change. Changes made meanwhile are saved right after.
  const inFlight = useRef(false);
  const running = useRef<Promise<void>>(Promise.resolve());
  const again = useRef(false);
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const save = useCallback(async () => {
    if (!editor || !canEdit || (isContract && meta?.status !== "draft")) return;
    window.clearTimeout(timer.current);
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    let finished = () => {};
    running.current = new Promise<void>((r) => (finished = r));
    unsaved.current = false;
    setState("saving");
    let ok = false;
    try {
      if (isContract) {
        const saved = await contractApi.saveDocument(initial.id, editor.getJSON(), pageRef.current);
        base.current = saved.updated_at;
        if (meta) {
          if (meta.approval_status && !saved.approval_status) toast.info("The document changed, so it needs approval again.");
          meta.approval_status = saved.approval_status;
        }
      } else if (isContent) {
        const { roles, ...pageSettings } = pageRef.current;
        await http.patch(`/api/content-items/${initial.id}`, { content: { type: "doc", content: editor.getJSON().content ?? [], roles, page_settings: pageSettings } });
        void libraryApi.refreshAll(); // "Last modified" in the content library list
      } else {
        const saved = await documentApi.save(initial.id, editor.getJSON(), pageRef.current, base.current);
        base.current = saved.updated_at;
      }
      ok = true;
      setState((s) => (s === "saving" ? "saved" : s)); // typing during the save keeps it "dirty"
    } catch (e) {
      unsaved.current = true;
      const msg = e instanceof Error ? e.message : "Couldn’t save.";
      if (/someone else saved/i.test(msg)) setState("conflict");
      else setState("error");
      toast.error(msg);
    } finally {
      inFlight.current = false;
      finished();
      if (again.current) {
        again.current = false;
        if (ok) void saveRef.current();
      }
    }
  }, [editor, canEdit, initial.id, isContent, isContract, meta]);
  saveRef.current = save;
  /** Everything on screen is saved (waits for a running save). False = saving failed. */
  const saveAll = async () => {
    for (let i = 0; i < 4; i++) {
      await running.current;
      if (!unsaved.current) return true;
      await saveRef.current();
      await running.current;
    }
    return !unsaved.current;
  };

  // Autosave 1.5 s after the last change (like PandaDoc).
  useEffect(() => {
    if (state !== "dirty") return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 1500);
    return () => window.clearTimeout(timer.current);
  }, [state, save]);

  // Ctrl+S saves now; warn before leaving with unsaved changes.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    const leave = (e: BeforeUnloadEvent) => {
      if (state === "dirty" || state === "saving" || state === "error") e.preventDefault();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("beforeunload", leave);
    };
  }, [save, state]);

  const folders = libraryApi.folders(isContent ? "content_library" : "templates");
  const path = useMemo(() => folderPath(folders, initial.folder_id), [folders, initial.folder_id]);

  const size = PAGE_MM[page.size];
  const pageW = (page.orientation === "landscape" ? size.h : size.w) * MM;
  const pageH = (page.orientation === "landscape" ? size.w : size.h) * MM;
  const contentW = pageW - (page.margins.left + page.margins.right) * MM;
  const pageCount = (editor?.getJSON().content ?? []).filter((n) => n.type === "pageBreak").length + 1;

  async function rename(next: string) {
    const clean = next.trim();
    if (!clean || clean === initial.name) {
      setName(initial.name);
      return;
    }
    try {
      await (isContract
        ? contractApi.updateDraft(initial.id, { title: clean })
        : isContent
          ? libraryApi.renameContentItem(initial.id, clean)
          : libraryApi.renameTemplate(initial.id, clean));
      initial.name = clean;
    } catch (e) {
      setName(initial.name);
      toast.error(e instanceof Error ? e.message : "Couldn’t rename.");
    }
  }

  return (
    <div className="doc-editor">
      <header className="doc-topbar">
        <Button asChild variant="ghost" size="icon" aria-label="Back">
          {isContract ? (
            <Link to="/contracts/$id" params={{ id: initial.id }}>
              <ArrowLeft />
            </Link>
          ) : (
            <Link to="/templates" search={{ ...(isContent ? { section: "content_library" as const } : {}), ...(initial.folder_id ? { folder: initial.folder_id } : {}) }}>
              <ArrowLeft />
            </Link>
          )}
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <input
              className="doc-name"
              value={name}
              disabled={!canEdit}
              aria-label="Template name"
              onChange={(e) => setName(e.target.value)}
              onBlur={(e) => void rename(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              size={Math.max(8, Math.min(60, name.length + 1))}
            />
            <span className={`doc-badge ${isContract ? "contract" : ""}`}>{isContract ? (meta?.status === "draft" ? "DRAFT" : "SENT — READ ONLY") : isContent ? "CONTENT BLOCK" : "TEMPLATE"}</span>
          </div>
          <div className="doc-crumbs">
            {isContract ? (
              <>
                <Link to="/contracts/$id" params={{ id: initial.id }}>Contract {meta?.reference ?? ""}</Link>
                <span className="doc-dot">•</span>
                <SaveStatus state={state} canEdit={canEdit} />
              </>
            ) : (
            <>
            <FolderIcon size={12} />
            <Link to="/templates" search={isContent ? { section: "content_library" as const } : {}}>
              {isContent ? "Content library" : "All templates"}
            </Link>
            {path.map((f) => (
              <span key={f.id} className="flex items-center gap-1">
                <ChevronRight size={11} />
                <Link to="/templates" search={{ ...(isContent ? { section: "content_library" as const } : {}), folder: f.id }}>
                  {f.name}
                </Link>
              </span>
            ))}
            <span className="doc-dot">•</span>
            <SaveStatus state={state} canEdit={canEdit} />
            </>
            )}
          </div>
        </div>
        {lookOnly && (
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            Editing <SoonBadge />
          </span>
        )}
        {!isContent && !isContract && !lookOnly && (
        <button type="button" className={`doc-manage ${has("editor.manage") ? "" : "soon"}`} disabled={!has("editor.manage")} onClick={() => setManage(true)} title={has("editor.manage") ? "Manage roles and settings" : "Manage roles and settings — in development"}>
          <span className="doc-avatars">
            {[...(page.roles ?? [])]
              .sort((a, b) => a.order - b.order)
              .slice(0, 4)
              .map((r) => (
                <span key={r.id} style={{ background: r.color }} title={r.name}>
                  {r.name.slice(0, 2).toUpperCase()}
                </span>
              ))}
          </span>
          <Settings2 size={14} /> Manage
          {!has("editor.manage") && <InDev />}
        </button>
        )}
        {!lookOnly && <FeaturesButton first={isContract ? ["New contract", "Editor panels", "Blocks"] : ["Editor panels", "Blocks", "Editor", "Manage settings"]} />}
        <label className={`doc-preview ${preview ? "on" : ""} ${has("editor.preview") || lookOnly ? "" : "soon"}`} title={has("editor.preview") || lookOnly ? "See the document as one person will see it when signing" : "Preview as a signer — in development"}>
          <Eye size={15} />
          <select disabled={!has("editor.preview") && !lookOnly} value={preview ?? ""} onChange={(e) => setPreview(e.target.value || null)} aria-label="Preview as">
            <option value="">{lookOnly ? "Whole document" : "Editing"}</option>
            {(page.roles ?? [])
              .filter((r) => r.kind !== "viewer")
              .map((r) => (
                <option key={r.id} value={r.id}>
                  Preview as {r.name}
                </option>
              ))}
          </select>
        </label>
        <label className="doc-zoom" title="Zoom">
          <ZoomIn size={15} />
          <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zoom">
            {[0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5].map((z) => (
              <option key={z} value={z}>
                {Math.round(z * 100)}%
              </option>
            ))}
          </select>
        </label>
        {isContract && meta?.status === "draft" && (
          <ContractSendButton
            meta={meta}
            busy={sending}
            onSend={async () => {
              setSending(true);
              try {
                if (!(await saveAll())) {
                  toast.error("Not sent: your last changes couldn’t be saved. Try again.");
                  return;
                }
                const email = { subject: meta.workflow.emailSubject ?? "", message: meta.workflow.emailMessage ?? "" };
                if (meta.approval_required && meta.approval_status !== "approved") {
                  if (meta.can_approve) {
                    const r = await contractApi.decideApproval(initial.id, true, "", true);
                    meta.approval_status = "approved";
                    if (r.send_problem) throw new Error(`Approved, but not sent: ${r.send_problem}`);
                    if (r.status === "draft") await contractApi.send(initial.id, email);
                    toast.success("Approved and sent.");
                  } else {
                    await contractApi.requestApproval(initial.id, email);
                    toast.success("Sent for approval. It goes out as soon as it’s approved.");
                  }
                } else {
                  await contractApi.send(initial.id, email);
                  toast.success("Sent.");
                }
                // sent: the document is final — no more autosaves from this page
                window.clearTimeout(timer.current);
                meta.status = "sent";
                setState("saved");
                void navigate({ to: "/contracts/$id", params: { id: initial.id } });
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Couldn’t send.");
              } finally {
                setSending(false);
              }
            }}
          />
        )}
        {canEdit && (
          <Button onClick={() => void save()} disabled={state === "saving" || state === "saved" || state === "conflict"}>
            {state === "saving" ? <LoaderCircle className="animate-spin" /> : <Check />}
            Save
          </Button>
        )}
      </header>

      {preview && (
        <div className="doc-preview-bar" role="status">
          Previewing as <b>{page.roles?.find((r) => r.id === preview)?.name}</b> — their fields are active, everyone else’s are greyed out
          {page.workflow?.signingOrder === false ? " (everyone gets the link at the same time)" : " until it’s their turn"}.
          <Button size="sm" variant="outline" onClick={() => setPreview(null)}>
            Back to editing
          </Button>
        </div>
      )}
      {editor && canEdit && !preview && (
        <EditorToolbar editor={editor} defaultFont={page.fontFamily ?? "DM Sans"} defaultSize={page.fontSize ?? "11pt"} />
      )}

      {state === "conflict" && (
        <div className="doc-banner" role="alert">
          Someone else saved this template while you were editing. Your latest changes are not saved.
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            Reload their version
          </Button>
        </div>
      )}

      <div className="doc-body">
        <div className="doc-canvas">
          <div className="doc-zoom-wrap" style={{ zoom }}>
            <div className="doc-page-head" style={{ width: pageW }}>
              <strong>{name}</strong>
              <span>
                {pageCount} page{pageCount === 1 ? "" : "s"}
              </span>
              {editor && (
                <PageAddMenu editor={editor} where="top" templateId={assetOwner} name={name} roles={page.roles ?? []} contentWidth={contentW} onAttachments={() => setPanel("attachments")} disabled={!canEdit || !!preview || isContent || !has("editor.add_pages")} />
              )}
            </div>
            <div
              ref={sheetRef}
              className="doc-page"
              {...design.attrs}
              style={{
                ...design.vars,
                width: pageW,
                minHeight: pageH,
                padding: `${page.margins.top * MM}px ${page.margins.right * MM}px ${page.margins.bottom * MM}px ${page.margins.left * MM}px`,
                ["--doc-font" as string]: `"${page.fontFamily}", "DM Sans", sans-serif`,
                ["--doc-size" as string]: page.fontSize,
                ["--doc-color" as string]: page.color,
                ["--doc-line" as string]: page.lineHeight,
                ["--doc-margin-x" as string]: `${page.margins.left * MM}px`,
                ["--doc-margin-r" as string]: `${page.margins.right * MM}px`,
              }}
            >
              <EditorContent editor={editor} />
              {editor && canEdit && !preview && <BlockControls editor={editor} pageRef={sheetRef} />}
              {editor && (
                <FieldLayer editor={editor} pageRef={sheetRef} zoom={zoom} roles={page.roles ?? []} selected={field} onSelect={selectField} readOnly={!canEdit} previewRole={preview} />
              )}
              {editor && <PageFlowMarkers editor={editor} sheetRef={sheetRef} contentHeight={pageH - (page.margins.top + page.margins.bottom) * MM} padTop={page.margins.top * MM} />}
            </div>
            {editor && (
              <PageAddMenu editor={editor} where="bottom" templateId={assetOwner} name={name} roles={page.roles ?? []} contentWidth={contentW} onAttachments={() => setPanel("attachments")} disabled={!canEdit || !!preview || isContent || !has("editor.add_pages")} />
            )}
          </div>
        </div>
        {editor && shownPanel && !lookOnly && (
          <SidePanel
            id={shownPanel}
            editor={editor}
            page={page}
            readOnly={!canEdit}
            onPage={(p) => {
              setPage(p);
              touch();
            }}
            onClose={() => setPanel(null)}
            selectedField={field}
            onSelectField={selectField}
            templateId={initial.id}
            onManage={() => setManage(true)}
          />
        )}
        {!lookOnly && <SideRail open={shownPanel} onOpen={setPanel} soon={soonPanels} hide={isContent ? ["workflow", "attachments", "automations", "pricing", "library"] : isContract ? ["workflow", "attachments", "automations", "pricing"] : []} />}
      </div>
      <ManageDialog
        open={manage}
        onOpenChange={setManage}
        roles={page.roles ?? []}
        workflow={page.workflow}
        readOnly={!canEdit}
        onChange={(roles, workflow) => {
          setPage({ ...page, roles, workflow });
          touch();
        }}
      />
    </div>
  );
}

function SaveStatus({ state, canEdit }: { state: SaveState; canEdit: boolean }) {
  if (!canEdit) return <span>View only</span>;
  if (state === "saving")
    return (
      <span className="flex items-center gap-1">
        <LoaderCircle size={11} className="animate-spin" /> Saving…
      </span>
    );
  if (state === "dirty") return <span>Unsaved changes</span>;
  if (state === "error" || state === "conflict")
    return (
      <span className="flex items-center gap-1 text-destructive">
        <CloudOff size={11} /> Not saved
      </span>
    );
  return (
    <span className="flex items-center gap-1">
      <Check size={11} /> All changes saved
    </span>
  );
}

function ContractSendButton({ meta, busy, onSend }: { meta: ContractDocument; busy: boolean; onSend: () => void }) {
  const needs = meta.approval_required && meta.approval_status !== "approved";
  const label = !needs ? "Send" : meta.can_approve ? "Approve & send" : meta.approval_status === "pending" ? "Waiting for approval" : "Request approval";
  return (
    <Button onClick={onSend} disabled={busy || (needs && !meta.can_approve && meta.approval_status === "pending")} className="doc-send">
      {busy ? <LoaderCircle className="animate-spin" /> : <Send />} {label}
    </Button>
  );
}
