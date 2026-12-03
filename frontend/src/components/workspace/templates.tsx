import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  FilePlus2,
  FileText,
  FileUp,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutTemplate,
  Library,
  Link2,
  LoaderCircle,
  Lock,
  LockOpen,
  Mail,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Modal, Status } from "./common";
import { templateApi } from "@/api/templates";
import {
  folderAndDescendants,
  folderPath,
  libraryApi,
  type ContentItem,
  type Folder,
  type FolderSection,
} from "@/api/library";
import { useResourceVersion } from "@/api/store";
import { hasModule } from "@/api/modules";
import { SoonBadge } from "./coming-soon";
import { authApi } from "@/api/auth";
import { formApi, type FormLink } from "@/api/forms";
import { FormDialog } from "./form-dialog";
import { date } from "@/lib/contracts";
import type { Template } from "@/api/types";

/** Left menu, same order and names as PandaDoc. */
export type LibrarySection = "templates" | "content_library" | "forms" | "email" | "shared" | "archived";
const SECTIONS: { id: LibrarySection; label: string; icon: typeof FileText; root: string }[] = [
  { id: "templates", label: "Document templates", icon: LayoutTemplate, root: "All templates" },
  { id: "content_library", label: "Content library", icon: Library, root: "Content library" },
  { id: "forms", label: "Forms", icon: ClipboardList, root: "Forms" },
  { id: "email", label: "Email templates", icon: Mail, root: "Email templates" },
  { id: "shared", label: "Shared with me", icon: Share2, root: "Shared with me" },
  { id: "archived", label: "Archived", icon: Archive, root: "Archived" },
];
const FOLDER_SECTIONS: LibrarySection[] = ["templates", "content_library", "forms"];

type Row =
  | { kind: "folder"; folder: Folder }
  | { kind: "template"; template: Template }
  | { kind: "content"; item: ContentItem }
  | { kind: "form"; form: FormLink };

async function copyFormLink(f: FormLink) {
  try {
    await navigator.clipboard.writeText(formApi.url(f));
    toast.success("Link copied. Share it anywhere: website, email or WhatsApp.");
  } catch {
    window.prompt("Copy this link:", formApi.url(f));
  }
}

type Dialog =
  | { type: "new-folder" }
  | { type: "rename-folder"; folder: Folder }
  | { type: "delete-folder"; folder: Folder }
  | { type: "create-template" }
  | { type: "upload" }
  | { type: "rename-template"; template: Template }
  | { type: "new-content" }
  | { type: "rename-content"; item: ContentItem }
  | { type: "form"; form?: FormLink }
  | { type: "delete-form"; form: FormLink }
  | { type: "move"; row: Row };

export function Templates({
  section = "templates",
  folder: folderId = null,
}: {
  section?: LibrarySection;
  folder?: string | null;
}) {
  useResourceVersion();
  const navigate = useNavigate();
  const canManage = authApi.canManageTemplates();
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<Dialog>();
  const meta = SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]!;
  const folderSection = FOLDER_SECTIONS.includes(section) ? (section as FolderSection) : null;

  const templates = templateApi.list();
  const contentItems = libraryApi.contentItems();
  const forms = formApi.list();
  const folders = folderSection ? libraryApi.folders(folderSection) : [];
  // Load every section's folders so the left tree shows them straight away.
  libraryApi.folders("templates");
  libraryApi.folders("content_library");
  libraryApi.folders("forms");
  const archivedTemplates = libraryApi.archivedTemplates();
  const archivedContent = libraryApi.archivedContentItems();

  // An unknown folder id (deleted / other section) falls back to the top level.
  const current = folderId && folders.some((f) => f.id === folderId) ? folderId : null;
  const path = folderPath(folders, current);

  function go(next: { section?: LibrarySection; folder?: string | null }) {
    setQuery("");
    const s = next.section ?? section;
    const f = next.folder === undefined ? current : next.folder;
    void navigate({
      to: "/templates",
      search: { ...(s !== "templates" ? { section: s } : {}), ...(f ? { folder: f } : {}) },
    });
  }

  const rows: Row[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (name: string) => !q || name.toLowerCase().includes(q);
    if (section === "archived")
      return [
        ...archivedTemplates.filter((t) => match(t.name)).map((t) => ({ kind: "template" as const, template: t })),
        ...archivedContent.filter((i) => match(i.name)).map((i) => ({ kind: "content" as const, item: i })),
      ];
    if (!folderSection) return [];
    // Searching looks through every folder of the section; otherwise show the current folder only.
    const inFolder = (id: string | null) => (q ? true : (id ?? null) === current);
    const folderRows = folders
      .filter((f) => inFolder(f.parent_id) && match(f.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((f) => ({ kind: "folder" as const, folder: f }));
    const itemRows: Row[] =
      section === "templates"
        ? templates
            .filter((t) => inFolder(t.folderId) && match(t.name))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
            .map((t) => ({ kind: "template" as const, template: t }))
        : section === "content_library"
          ? contentItems
              .filter((i) => inFolder(i.folder_id) && match(i.name))
              .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
              .map((i) => ({ kind: "content" as const, item: i }))
          : section === "forms"
            ? forms.filter((f) => inFolder(f.folder_id) && match(f.name)).map((f) => ({ kind: "form" as const, form: f }))
            : [];
    return [...folderRows, ...itemRows];
  }, [query, section, folderSection, folders, templates, contentItems, forms, archivedTemplates, archivedContent, current]);

  async function run(action: () => Promise<unknown>, done?: string) {
    try {
      await action();
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong. Try again.");
      return false;
    }
  }

  const countFor = (s: LibrarySection) =>
    s === "templates"
      ? templates.length
      : s === "content_library"
        ? contentItems.length
        : s === "forms"
        ? forms.length
        : s === "archived"
          ? archivedTemplates.length + archivedContent.length
          : 0;

  return (
    <main className="page library-page">
      <div className="library">
        <aside className="library-nav" aria-label="Template sections">
          {SECTIONS.map((s) => (
            <div key={s.id}>
              <button
                type="button"
                className={`library-nav-item ${section === s.id ? "active" : ""}`}
                onClick={() => go({ section: s.id, folder: null })}
              >
                <s.icon size={16} />
                <span>{s.label}</span>
                {countFor(s.id) > 0 && <span className="library-count">{countFor(s.id)}</span>}
              </button>
              {section === s.id && FOLDER_SECTIONS.includes(s.id) && (
                <FolderTree
                  folders={libraryApi.folders(s.id as FolderSection)}
                  parent={null}
                  current={current}
                  openPath={new Set(path.map((p) => p.id))}
                  onOpen={(id) => go({ folder: id })}
                />
              )}
            </div>
          ))}
        </aside>

        <section className="library-main">
          <div className="library-head">
            <nav className="library-crumbs" aria-label="Folder path">
              <button type="button" onClick={() => go({ folder: null })} className={!current ? "current" : ""}>
                {meta.root}
              </button>
              {path.map((f) => (
                <span key={f.id} className="flex items-center gap-1">
                  <ChevronRight size={14} className="text-muted-foreground" />
                  <button type="button" onClick={() => go({ folder: f.id })} className={f.id === current ? "current" : ""}>
                    {f.name}
                  </button>
                </span>
              ))}
            </nav>
            <div className="library-actions">
              {(folderSection || section === "archived") && (
                <label className="library-search">
                  <Search size={15} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search ${meta.label.toLowerCase()}`}
                    aria-label="Search"
                  />
                </label>
              )}
              {canManage && folderSection && (
                <Button variant="outline" onClick={() => setDialog({ type: "new-folder" })}>
                  <FolderPlus />
                  Folder
                 
                </Button>
              )}
              {canManage && section === "templates" && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button aria-label="New template">
                      <Plus />
                      Template
                      <ChevronDown size={14} />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    <DropdownMenuItem disabled={!hasModule("editor")} onClick={() => setDialog({ type: "create-template" })} className="items-start py-2">
                      <FilePlus2 className="mt-0.5" />
                      <div>
                        <p className="font-medium">Create template {!hasModule("editor") && <SoonBadge />}</p>
                        <p className="text-xs text-muted-foreground">Build it in the editor, fully editable</p>
                      </div>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setDialog({ type: "upload" })} className="items-start py-2">
                      <FileUp className="mt-0.5" />
                      <div>
                        <p className="font-medium">Upload PDF</p>
                        <p className="text-xs text-muted-foreground">Use an existing PDF and add fields on top</p>
                      </div>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {canManage && section === "content_library" && (
                <Button disabled={!hasModule("editor")} onClick={() => setDialog({ type: "new-content" })}>
                  <Plus />
                  Content block
                  {!hasModule("editor") && <SoonBadge />}
                </Button>
              )}
              {canManage && section === "forms" && (
                <Button disabled={!hasModule("forms")} onClick={() => setDialog({ type: "form" })}>
                  <Plus />
                  Form
                  {!hasModule("forms") && <SoonBadge />}
                </Button>
              )}
            </div>
          </div>

          {rows.length > 0 ? (
            <div className="library-table" role="table" aria-label={meta.label}>
              <div className="library-row library-row-head" role="row">
                <span role="columnheader">Name</span>
                <span role="columnheader">{section === "templates" || section === "archived" || section === "forms" ? "Status" : ""}</span>
                <span role="columnheader">Last modified</span>
                <span role="columnheader">Created by</span>
                <span />
              </div>
              {rows.map((row) => (
                <LibraryRow
                  key={row.kind === "folder" ? row.folder.id : row.kind === "template" ? row.template.id : row.kind === "form" ? row.form.id : row.item.id}
                  row={row}
                  archived={section === "archived"}
                  searching={!!query.trim()}
                  folders={folders}
                  canManage={canManage}
                  onOpenFolder={(id) => go({ folder: id })}
                  onDialog={setDialog}
                  run={run}
                />
              ))}
            </div>
          ) : (
            <EmptySection
              section={section}
              searching={!!query.trim()}
              inFolder={!!current}
              canManage={canManage}
              onCreate={() => setDialog({ type: "create-template" })}
              onUpload={() => setDialog({ type: "upload" })}
              onFolder={() => setDialog({ type: "new-folder" })}
            />
          )}
        </section>
      </div>

      {dialog?.type === "new-folder" && folderSection && (
        <NamePrompt
          title="New folder"
          label="Folder name"
          submit="Create folder"
          onClose={() => setDialog(undefined)}
          onSubmit={(name) => run(() => libraryApi.createFolder(folderSection, name, current), "Folder created.")}
        />
      )}
      {dialog?.type === "rename-folder" && (
        <NamePrompt
          title="Rename folder"
          label="Folder name"
          initial={dialog.folder.name}
          submit="Save"
          onClose={() => setDialog(undefined)}
          onSubmit={(name) => run(() => libraryApi.renameFolder(dialog.folder, name))}
        />
      )}
      {dialog?.type === "delete-folder" && (
        <Modal title="Delete folder?" description="Only empty folders can be deleted." onClose={() => setDialog(undefined)}>
          <p className="text-sm text-muted-foreground">Delete “{dialog.folder.name}”?</p>
          <div className="flex justify-end gap-3 mt-6">
            <Button variant="outline" onClick={() => setDialog(undefined)}>
              Keep folder
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (await run(() => libraryApi.deleteFolder(dialog.folder), "Folder deleted.")) setDialog(undefined);
              }}
            >
              Delete folder
            </Button>
          </div>
        </Modal>
      )}
      {dialog?.type === "create-template" && (
        <NamePrompt
          title="Create template"
          label="Template name"
          placeholder="e.g. Lodgers Agreement"
          submit="Create and open editor"
          note={`Saved in ${path.at(-1)?.name ?? "All templates"}.`}
          onClose={() => setDialog(undefined)}
          onSubmit={(name) =>
            run(async () => {
              const t = await libraryApi.createBlankTemplate(name, current);
              void navigate({ to: "/templates/$id/edit", params: { id: t.id } });
            })
          }
        />
      )}
      {dialog?.type === "upload" && (
        <UploadDialog folderId={current} folderName={path.at(-1)?.name ?? "All templates"} onClose={() => setDialog(undefined)} />
      )}
      {dialog?.type === "rename-template" && (
        <NamePrompt
          title="Rename template"
          label="Template name"
          initial={dialog.template.name}
          submit="Save"
          onClose={() => setDialog(undefined)}
          onSubmit={(name) => run(() => libraryApi.renameTemplate(dialog.template.id, name))}
        />
      )}
      {dialog?.type === "new-content" && (
        <NamePrompt
          title="New content block"
          label="Name"
          placeholder="e.g. House rules"
          submit="Create and open editor"
          onClose={() => setDialog(undefined)}
          onSubmit={(name) =>
            run(async () => {
              const item = await libraryApi.createContentItem(name, current);
              void navigate({ to: "/content-library/$id/edit", params: { id: item.id } });
            })
          }
        />
      )}
      {dialog?.type === "rename-content" && (
        <NamePrompt
          title="Rename content block"
          label="Name"
          initial={dialog.item.name}
          submit="Save"
          onClose={() => setDialog(undefined)}
          onSubmit={(name) => run(() => libraryApi.renameContentItem(dialog.item.id, name))}
        />
      )}
      {dialog?.type === "form" && (
        <FormDialog {...(dialog.form ? { form: dialog.form } : {})} folderId={current} onClose={() => setDialog(undefined)} onCreated={(f) => void copyFormLink(f)} />
      )}
      {dialog?.type === "delete-form" && (
        <Modal title="Delete form?" description="The link stops working. Contracts made through it stay." onClose={() => setDialog(undefined)}>
          <p className="text-sm text-muted-foreground">Delete “{dialog.form.name}”?</p>
          <div className="flex justify-end gap-3 mt-6">
            <Button variant="outline" onClick={() => setDialog(undefined)}>
              Keep form
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (await run(() => formApi.remove(dialog.form.id), "Form deleted.")) setDialog(undefined);
              }}
            >
              Delete form
            </Button>
          </div>
        </Modal>
      )}
      {dialog?.type === "move" && (
        <MoveDialog row={dialog.row} onClose={() => setDialog(undefined)} run={run} />
      )}
    </main>
  );
}

function FolderTree({
  folders,
  parent,
  current,
  openPath,
  onOpen,
  depth = 0,
}: {
  folders: Folder[];
  parent: string | null;
  current: string | null;
  openPath: Set<string>;
  onOpen: (id: string) => void;
  depth?: number;
}) {
  const children = folders
    .filter((f) => (f.parent_id ?? null) === parent)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  if (!children.length) return null;
  return (
    <ul className="folder-tree">
      {children.map((f) => {
        const hasKids = folders.some((c) => c.parent_id === f.id);
        const open = expanded.has(f.id) || openPath.has(f.id);
        return (
          <li key={f.id}>
            <div className={`folder-tree-item ${current === f.id ? "active" : ""}`} style={{ paddingLeft: 10 + depth * 14 }}>
              <button
                type="button"
                className="folder-tree-toggle"
                aria-label={open ? `Collapse ${f.name}` : `Expand ${f.name}`}
                style={{ visibility: hasKids ? "visible" : "hidden" }}
                onClick={() =>
                  setExpanded((s) => {
                    const n = new Set(s);
                    if (open) n.delete(f.id);
                    else n.add(f.id);
                    return n;
                  })
                }
              >
                {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
              <button type="button" className="folder-tree-name" onClick={() => onOpen(f.id)} title={f.name}>
                {current === f.id ? <FolderOpen size={14} /> : <FolderIcon size={14} />}
                <span>{f.name}</span>
              </button>
            </div>
            {open && hasKids && (
              <FolderTree
                folders={folders}
                parent={f.id}
                current={current}
                openPath={openPath}
                onOpen={onOpen}
                depth={depth + 1}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function LibraryRow({
  row,
  archived,
  searching,
  folders,
  canManage,
  onOpenFolder,
  onDialog,
  run,
}: {
  row: Row;
  archived: boolean;
  searching: boolean;
  folders: Folder[];
  canManage: boolean;
  onOpenFolder: (id: string) => void;
  onDialog: (d: Dialog) => void;
  run: (action: () => Promise<unknown>, done?: string) => Promise<boolean>;
}) {
  const navigate = useNavigate();
  const where = (id: string | null) => folderPath(folders, id).map((f) => f.name).join(" › ");
  if (row.kind === "folder") {
    const f = row.folder;
    const inside =
      folders.filter((c) => c.parent_id === f.id).length +
      templateApi.list().filter((t) => t.folderId === f.id).length +
      libraryApi.contentItems().filter((i) => i.folder_id === f.id).length +
      formApi.list().filter((i) => i.folder_id === f.id).length;
    return (
      <div className="library-row" role="row">
        <Link
          to="/templates"
          search={{ ...(f.section !== "templates" ? { section: f.section } : {}), folder: f.id }}
          className="library-name"
          onClick={(e) => {
            // Plain click: open here (also clears the search box). Ctrl/⌘/middle click and right-click → new tab work as links.
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            onOpenFolder(f.id);
          }}
        >
          <FolderIcon size={18} className="library-folder-icon" />
          <span>
            <span className="library-title">{f.name}</span>
            <span className="library-sub">
              {inside} item{inside === 1 ? "" : "s"}
              {searching && f.parent_id ? ` · in ${where(f.parent_id)}` : ""}
            </span>
          </span>
        </Link>
        <span />
        <span className="library-cell">{date(f.updated_at)}</span>
        <span className="library-cell">{f.created_by || "—"}</span>
        {canManage ? (
          <RowMenu>
            <DropdownMenuItem onClick={() => onOpenFolder(f.id)}>
              <FolderOpen />
              Open
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onDialog({ type: "rename-folder", folder: f })}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onDialog({ type: "move", row })}>
              <FolderInput />
              Move to…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive" onClick={() => onDialog({ type: "delete-folder", folder: f })}>
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </RowMenu>
        ) : (
          <span />
        )}
      </div>
    );
  }
  if (row.kind === "template") {
    const t = row.template;
    const open = () => void navigate({ to: "/templates/$id/edit", params: { id: t.id } });
    const isDoc = t.kind === "document";
    const lookOnly = isDoc && !hasModule("editor"); // document templates can be opened, editing is "Coming soon"
    const nameInner = (
      <>
        <span className={`library-doc ${t.kind === "document" ? "doc" : "pdf"}`}>{t.kind === "document" ? <FileText size={15} /> : "PDF"}</span>
        <span>
          <span className="library-title">{t.name}</span>
          <span className="library-sub">
            {t.kind === "document" ? "Editor template" : "PDF template"} · {t.field_count} field{t.field_count === 1 ? "" : "s"}
            {searching && t.folderId ? ` · in ${where(t.folderId)}` : ""}
          </span>
        </span>
      </>
    );
    return (
      <div className="library-row" role="row">
        {archived || (!canManage && !isDoc) ? (
          <button type="button" className="library-name" disabled>
            {nameInner}
          </button>
        ) : (
          // A real link, so right-click → "Open in new tab" and Ctrl/⌘-click work.
          <Link to="/templates/$id/edit" params={{ id: t.id }} className="library-name">
            {nameInner}
          </Link>
        )}
        <span>{archived ? <span className="library-sub">Archived {date(t.archivedAt ?? t.updated_at)}</span> : <Status status={t.status} />}</span>
        <span className="library-cell">{date(t.updated_at)}</span>
        <span className="library-cell">{t.created_by || "—"}</span>
        {canManage ? (
          <RowMenu>
            {archived ? (
              <DropdownMenuItem onClick={() => void run(() => libraryApi.restoreTemplate(t.id), "Template restored.")}>
                <ArchiveRestore />
                Restore
              </DropdownMenuItem>
            ) : (
              <>
                <DropdownMenuItem onClick={open}>
                  {lookOnly ? <FileText /> : <Pencil />}
                  {lookOnly ? "View" : "Edit"}
                </DropdownMenuItem>
                {!hasModule("new_contract") || (isDoc && !hasModule("editor_sending")) ? (
                  <DropdownMenuItem disabled>
                    <FilePlus2 />
                    New contract <SoonBadge />
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem asChild>
                    <Link to="/new-contract">
                      <FilePlus2 />
                      New contract
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => onDialog({ type: "rename-template", template: t })}>
                  <Pencil />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onDialog({ type: "move", row })}>
                  <FolderInput />
                  Move to…
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!isDoc && !hasModule("own_signing")}
                  onClick={() => void run(() => libraryApi.duplicateTemplate(t.id), "Template duplicated.")}
                >
                  <Copy />
                  Duplicate {!isDoc && !hasModule("own_signing") && <SoonBadge />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive"
                  onClick={() => void run(() => libraryApi.archiveTemplate(t.id), "Moved to Archived. Contracts already sent are not affected.")}
                >
                  <Archive />
                  Archive
                </DropdownMenuItem>
              </>
            )}
          </RowMenu>
        ) : (
          <span />
        )}
      </div>
    );
  }
  if (row.kind === "form") {
    const f = row.form;
    const on = hasModule("forms");
    const manage = canManage && on;
    const inner = (
      <>
        <span className="library-doc block-item">
          <ClipboardList size={15} />
        </span>
        <span>
          <span className="library-title">{f.name}</span>
          <span className="library-sub">
            {f.template_name ?? "Template deleted"} · {f.submissions} started{searching && f.folder_id ? ` · in ${where(f.folder_id)}` : ""}
          </span>
        </span>
      </>
    );
    return (
      <div className="library-row" role="row">
        {manage ? (
          <button type="button" className="library-name" onClick={() => onDialog({ type: "form", form: f })}>
            {inner}
          </button>
        ) : (
          <div className="library-name">{inner}</div>
        )}
        <span className="library-sub">{!on ? <SoonBadge /> : f.is_open ? "Open" : "Closed"}</span>
        <span className="library-cell">{date(f.updated_at)}</span>
        <span className="library-cell">{f.created_by || "—"}</span>
        {on ? (
          <RowMenu>
            <DropdownMenuItem disabled={!f.is_open} onClick={() => void copyFormLink(f)}>
              <Link2 />
              Copy link
            </DropdownMenuItem>
            {manage && (
              <>
                <DropdownMenuItem onClick={() => onDialog({ type: "form", form: f })}>
                  <Pencil />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onDialog({ type: "move", row })}>
                  <FolderInput />
                  Move to…
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void run(() => formApi.update(f.id, { is_open: !f.is_open }), f.is_open ? "Form closed. The link no longer works." : "Form open again.")}>
                  {f.is_open ? <Lock /> : <LockOpen />}
                  {f.is_open ? "Close form" : "Open form"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" onClick={() => onDialog({ type: "delete-form", form: f })}>
                  <Trash2 />
                  Delete
                </DropdownMenuItem>
              </>
            )}
          </RowMenu>
        ) : (
          <span />
        )}
      </div>
    );
  }
  const i = row.item;
  const itemInner = (
    <>
      <span className="library-doc block-item">
        <Library size={15} />
      </span>
      <span>
        <span className="library-title">{i.name}</span>
        <span className="library-sub">
          Content block{searching && i.folder_id ? ` · in ${where(i.folder_id)}` : ""}
        </span>
      </span>
    </>
  );
  return (
    <div className="library-row" role="row">
      {archived ? (
        <div className="library-name">{itemInner}</div>
      ) : (
        // A real link: click opens the block in the editor, right-click → "Open in new tab".
        <Link to="/content-library/$id/edit" params={{ id: i.id }} className="library-name">
          {itemInner}
        </Link>
      )}
      <span>{archived && <span className="library-sub">Archived {date(i.archived_at ?? i.updated_at)}</span>}</span>
      <span className="library-cell">{date(i.updated_at)}</span>
      <span className="library-cell">{i.created_by || "—"}</span>
      {canManage ? (
        <RowMenu>
          {archived ? (
            <DropdownMenuItem onClick={() => void run(() => libraryApi.restoreContentItem(i.id), "Content block restored.")}>
              <ArchiveRestore />
              Restore
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem asChild>
                <Link to="/content-library/$id/edit" params={{ id: i.id }}>
                  {hasModule("editor") ? <Pencil /> : <FileText />}
                  {hasModule("editor") ? "Edit" : "View"}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onDialog({ type: "rename-content", item: i })}>
                <Pencil />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onDialog({ type: "move", row })}>
                <FolderInput />
                Move to…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void run(() => libraryApi.duplicateContentItem(i.id), "Content block duplicated.")}>
                <Copy />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onClick={() => void run(() => libraryApi.archiveContentItem(i.id), "Moved to Archived.")}>
                <Archive />
                Archive
              </DropdownMenuItem>
            </>
          )}
        </RowMenu>
      ) : (
        <span />
      )}
    </div>
  );
}

function RowMenu({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="More actions" className="library-menu">
          <MoreHorizontal size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

function EmptySection({
  section,
  searching,
  inFolder,
  canManage,
  onCreate,
  onUpload,
  onFolder,
}: {
  section: LibrarySection;
  searching: boolean;
  inFolder: boolean;
  canManage: boolean;
  onCreate: () => void;
  onUpload: () => void;
  onFolder: () => void;
}) {
  const text = searching
    ? { title: "Nothing found", body: "Try another name." }
    : section === "email"
      ? { title: "No email templates", body: "Email templates will show here." }
      : section === "shared"
        ? { title: "Nothing shared with you", body: "Templates other people share with you will show here." }
        : section === "archived"
          ? { title: "Archive is empty", body: "Archived templates and content blocks show here and can be restored." }
          : section === "forms"
            ? { title: "No forms yet", body: "Forms are documents with a public link that anyone can fill in and sign." }
            : section === "content_library"
              ? { title: inFolder ? "This folder is empty" : "No content blocks yet", body: "Reusable blocks you can insert into any template." }
              : { title: inFolder ? "This folder is empty" : "No templates yet", body: hasModule("editor") ? "Create a template in the editor or upload a PDF." : "Upload a PDF agreement to get started." };
  return (
    <div className="empty-state library-empty">
      {section === "templates" || section === "content_library" ? <FolderOpen size={30} /> : <FileText size={30} />}
      <h3>{text.title}</h3>
      <p>{text.body}</p>
      {canManage && !searching && section === "templates" && (
        <div className="flex flex-wrap gap-2 justify-center">
          {hasModule("editor") && (
            <Button onClick={onCreate}>
              <FilePlus2 />
              Create template
            </Button>
          )}
          <Button variant="outline" onClick={onUpload}>
            <Upload />
            Upload PDF
          </Button>
          <Button variant="ghost" onClick={onFolder}>
            <FolderPlus />
            New folder
          </Button>
        </div>
      )}
    </div>
  );
}

function NamePrompt({
  title,
  label,
  initial = "",
  placeholder,
  submit,
  note,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  initial?: string;
  placeholder?: string;
  submit: string;
  note?: string;
  onClose: () => void;
  onSubmit: (name: string) => Promise<boolean>;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} {...(note ? { description: note } : {})} onClose={() => !busy && onClose()}>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim() || busy) return;
          setBusy(true);
          const ok = await onSubmit(name.trim());
          setBusy(false);
          if (ok) onClose();
        }}
      >
        <label className="field">
          {label}
          <input autoFocus value={name} maxLength={255} placeholder={placeholder} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !name.trim() || name.trim() === initial}>
            {busy && <LoaderCircle className="animate-spin" />}
            {submit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function UploadDialog({ folderId, folderName, onClose }: { folderId: string | null; folderName: string; onClose: () => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("Choose a PDF smaller than 20 MB.");
      if ((await file.slice(0, 5).text()) !== "%PDF-") throw new Error("This file isn’t a valid PDF. Choose another file.");
      const t = await templateApi.upload({ name: name.trim(), description: description.trim(), folderId }, file);
      toast.success("PDF uploaded. Add the fields next.");
      onClose();
      void navigate({ to: "/templates/$id/edit", params: { id: t.id } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Upload PDF" description={`Saved in ${folderName}.`} onClose={() => !busy && onClose()}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <label className="field">
          PDF file
          <input
            type="file"
            accept="application/pdf,.pdf"
            required
            onChange={(e) => {
              const f = e.target.files?.[0];
              setFile(f);
              if (f && !name.trim()) setName(f.name.replace(/\.pdf$/i, ""));
            }}
          />
          <small>PDF only · Up to 20 MB</small>
        </label>
        <label className="field">
          Template name
          <input value={name} required maxLength={255} placeholder="e.g. Residential tenancy agreement" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Description <small>Optional</small>
          <textarea value={description} rows={2} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !name.trim() || !file}>
            {busy ? <LoaderCircle className="animate-spin" /> : <Upload />}
            Upload PDF
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function MoveDialog({
  row,
  onClose,
  run,
}: {
  row: Row;
  onClose: () => void;
  run: (action: () => Promise<unknown>, done?: string) => Promise<boolean>;
}) {
  const section: FolderSection = row.kind === "folder" ? row.folder.section : row.kind === "template" ? "templates" : row.kind === "form" ? "forms" : "content_library";
  const folders = libraryApi.folders(section);
  const currentParent =
    row.kind === "folder" ? row.folder.parent_id : row.kind === "template" ? row.template.folderId : row.kind === "form" ? row.form.folder_id : row.item.folder_id;
  const blocked = row.kind === "folder" ? folderAndDescendants(folders, row.folder.id) : new Set<string>();
  const [target, setTarget] = useState<string | null>(currentParent ?? null);
  const [busy, setBusy] = useState(false);
  const name = row.kind === "folder" ? row.folder.name : row.kind === "template" ? row.template.name : row.kind === "form" ? row.form.name : row.item.name;
  const root = SECTIONS.find((s) => s.id === section)?.root ?? "Top level";

  function Options({ parent, depth }: { parent: string | null; depth: number }) {
    const kids = folders
      .filter((f) => (f.parent_id ?? null) === parent && !blocked.has(f.id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    return (
      <>
        {kids.map((f) => (
          <div key={f.id}>
            <button
              type="button"
              className={`move-option ${target === f.id ? "active" : ""}`}
              style={{ paddingLeft: 12 + depth * 16 }}
              onClick={() => setTarget(f.id)}
            >
              <FolderIcon size={14} />
              {f.name}
            </button>
            <Options parent={f.id} depth={depth + 1} />
          </div>
        ))}
      </>
    );
  }

  return (
    <Modal title={`Move “${name}”`} description="Choose a folder." onClose={() => !busy && onClose()}>
      <div className="move-list">
        <button type="button" className={`move-option ${target === null ? "active" : ""}`} onClick={() => setTarget(null)}>
          <LayoutTemplate size={14} />
          {root}
        </button>
        <Options parent={null} depth={1} />
      </div>
      <div className="flex justify-end gap-3 mt-4">
        <Button variant="outline" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={busy || (target ?? null) === (currentParent ?? null)}
          onClick={async () => {
            setBusy(true);
            const ok = await run(
              () =>
                row.kind === "folder"
                  ? libraryApi.moveFolder(row.folder, target)
                  : row.kind === "template"
                    ? libraryApi.moveTemplate(row.template.id, target)
                    : row.kind === "form"
                    ? formApi.update(row.form.id, { folder_id: target })
                    : libraryApi.moveContentItem(row.item.id, target),
              "Moved.",
            );
            setBusy(false);
            if (ok) onClose();
          }}
        >
          {busy && <LoaderCircle className="animate-spin" />}
          Move here
        </Button>
      </div>
    </Modal>
  );
}
