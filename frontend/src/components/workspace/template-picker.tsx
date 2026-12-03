/**
 * New Contract step 1: choose a template. Search + the same folders as the Templates page + "Recently used",
 * shown as a compact list (100+ templates stay easy to find). Double-click (or Enter) continues.
 */
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Clock3, FileText, Folder as FolderIcon, FolderOpen, Search, X, Check } from "lucide-react";
import { folderPath, libraryApi, type Folder } from "@/api/library";
import { contractApi } from "@/api/contracts";
import type { Template } from "@/api/types";
import { date } from "@/lib/contracts";

type Sort = "name" | "updated";

export function TemplatePicker({
  templates,
  selected,
  onSelect,
  onContinue,
}: {
  templates: Template[];
  selected: string;
  onSelect: (key: string) => void;
  onContinue: () => void;
}) {
  const folders = libraryApi.folders("templates");
  // No tree when nothing that can be sent sits in a folder.
  const showTree = templates.some((t) => t.folderId);
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState<string | null | "all">("all");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<Sort>("name");

  // how many templates sit in each folder, sub-folders included
  const counts = useMemo(() => {
    const byId = new Map(folders.map((f) => [f.id, f]));
    const out = new Map<string | null, number>();
    for (const t of templates) {
      out.set(null, (out.get(null) ?? 0) + (t.folderId ? 0 : 1));
      let cur = t.folderId ? byId.get(t.folderId) : undefined;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        out.set(cur.id, (out.get(cur.id) ?? 0) + 1);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
    }
    return out;
  }, [folders, templates]);

  // templates used most recently on contracts (top 6)
  const recent = useMemo(() => {
    const seen: string[] = [];
    for (const c of [...contractApi.list()].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
      if (!seen.includes(c.template_key)) seen.push(c.template_key);
      if (seen.length >= 6) break;
    }
    return seen.map((k) => templates.find((t) => t.template_key === k)).filter((t): t is Template => Boolean(t));
  }, [templates]);

  const inFolder = (t: Template) => {
    if (folder === "all") return true;
    if (folder === null) return !t.folderId;
    const path = folderPath(folders, t.folderId);
    return path.some((f) => f.id === folder);
  };
  const q = query.trim().toLowerCase();
  const list = templates
    .filter((t) => (q ? t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) : inFolder(t)))
    .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : b.updated_at.localeCompare(a.updated_at)));

  const children = (parent: string | null) => folders.filter((f) => f.parent_id === parent).sort((a, b) => a.name.localeCompare(b.name));
  const toggle = (id: string) => setOpen((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s).add(id)));

  function FolderRow({ f, depth }: { f: Folder; depth: number }) {
    const kids = children(f.id);
    const isOpen = open.has(f.id);
    const n = counts.get(f.id) ?? 0;
    if (!n) return null;
    return (
      <>
        <div className={`tp-folder ${folder === f.id ? "on" : ""}`} style={{ paddingLeft: 8 + depth * 14 }}>
          {kids.some((k) => counts.get(k.id)) ? (
            <button type="button" className="tp-caret" onClick={() => toggle(f.id)} aria-label={isOpen ? "Close folder" : "Open folder"}>
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="tp-caret" />
          )}
          <button type="button" className="tp-folder-name" onClick={() => (setFolder(f.id), setQuery(""), setOpen((s) => new Set(s).add(f.id)))}>
            {folder === f.id ? <FolderOpen size={14} /> : <FolderIcon size={14} />}
            <span>{f.name}</span>
            <em>{n}</em>
          </button>
        </div>
        {isOpen && kids.map((k) => <FolderRow key={k.id} f={k} depth={depth + 1} />)}
      </>
    );
  }

  const where = folder === "all" ? "All templates" : folder === null ? "Not in a folder" : folderPath(folders, folder).map((f) => f.name).join(" › ");

  return (
    <div className="tp">
      <div className="tp-top">
        <label className="tp-search">
          <Search size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${templates.length} templates…`} autoFocus />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </label>
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
          <option value="name">Name A–Z</option>
          <option value="updated">Recently updated</option>
        </select>
      </div>

      {recent.length > 0 && !q && (
        <div className="tp-recent">
          <span>
            <Clock3 size={13} /> Recently used
          </span>
          {recent.map((t) => (
            <button
              key={t.id}
              type="button"
              className={selected === t.template_key ? "on" : ""}
              onClick={() => onSelect(t.template_key)}
              onDoubleClick={() => (onSelect(t.template_key), onContinue())}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}

      <div className={`tp-body ${showTree ? "" : "no-tree"}`}>
        {showTree && (
        <nav className="tp-tree" aria-label="Template folders">
          <button type="button" className={`tp-folder-name top ${folder === "all" ? "on" : ""}`} onClick={() => (setFolder("all"), setQuery(""))}>
            <FileText size={14} />
            <span>All templates</span>
            <em>{templates.length}</em>
          </button>
          {children(null).map((f) => (
            <FolderRow key={f.id} f={f} depth={0} />
          ))}
          {(counts.get(null) ?? 0) > 0 && (
            <button type="button" className={`tp-folder-name top ${folder === null ? "on" : ""}`} onClick={() => (setFolder(null), setQuery(""))}>
              <FileText size={14} />
              <span>Not in a folder</span>
              <em>{counts.get(null)}</em>
            </button>
          )}
        </nav>
        )}

        <div className="tp-list" role="radiogroup" aria-label="Templates">
          <p className="tp-where">
            {q ? `${list.length} result${list.length === 1 ? "" : "s"} for “${query.trim()}”` : `${where} · ${list.length}`}
          </p>
          {list.map((t) => {
            const path = folderPath(folders, t.folderId).map((f) => f.name).join(" › ");
            const on = selected === t.template_key;
            return (
              <div
                key={t.id}
                role="radio"
                aria-checked={on}
                tabIndex={0}
                className={`tp-row ${on ? "on" : ""}`}
                onClick={() => onSelect(t.template_key)}
                onDoubleClick={() => (onSelect(t.template_key), onContinue())}
                onKeyDown={(e) => {
                  if (e.key === " ") (e.preventDefault(), onSelect(t.template_key));
                  if (e.key === "Enter") (onSelect(t.template_key), onContinue());
                }}
              >
                <span className={`tp-radio ${on ? "on" : ""}`}>{on && <Check size={11} />}</span>
                <span className={`tp-kind ${t.kind}`}>{t.kind === "document" ? <FileText size={14} /> : "PDF"}</span>
                <span className="tp-name">
                  <strong>{t.name}</strong>
                  {(q || folder === "all") && path && <small>{path}</small>}
                </span>
                <span className="tp-meta">{t.field_count} fields</span>
                <span className="tp-meta hide-sm">{date(t.updated_at)}</span>
              </div>
            );
          })}
          {list.length === 0 && <p className="tp-empty">No templates {q ? "match your search" : "in this folder"}.</p>}
        </div>
      </div>
    </div>
  );
}
