/** Folders, template organising and the content library (ROADMAP 14.1). */
import { createCache } from "./store";
import { http } from "./http";
import { normalize, templateApi } from "./templates";
import type { Template } from "./types";

export type FolderSection = "templates" | "content_library" | "forms";

export interface Folder {
  id: string;
  section: FolderSection;
  name: string;
  parent_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ContentItem {
  id: string;
  name: string;
  folder_id: string | null;
  archived_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

const folderCaches: Record<FolderSection, ReturnType<typeof createCache<Folder[]>>> = {
  templates: createCache(() => http.get<Folder[]>("/api/folders/?section=templates"), [], 120_000),
  content_library: createCache(() => http.get<Folder[]>("/api/folders/?section=content_library"), [], 120_000),
  forms: createCache(() => http.get<Folder[]>("/api/folders/?section=forms"), [], 120_000),
};
const contentCache = createCache(() => http.get<ContentItem[]>("/api/content-items/"), [], 120_000);
const archivedContentCache = createCache(() => http.get<ContentItem[]>("/api/content-items/?archived=true"), [], 120_000);
const archivedTemplateCache = createCache(
  async () => (await http.get<Parameters<typeof normalize>[0][]>("/api/templates/?archived=true")).map(normalize),
  [] as Template[],
  120_000,
);

async function refreshAll() {
  await Promise.all([
    templateApi.refresh(),
    ...Object.values(folderCaches).map((c) => c.refresh()),
    contentCache.refresh(),
    archivedContentCache.refresh(),
    archivedTemplateCache.refresh(),
  ]);
}

export const libraryApi = {
  folders: (section: FolderSection) => folderCaches[section].read(),
  foldersLoaded: (section: FolderSection) => folderCaches[section].isLoaded(),
  contentItems: () => contentCache.read(),
  archivedTemplates: () => archivedTemplateCache.read(),
  archivedContentItems: () => archivedContentCache.read(),
  refreshAll,
  reset() {
    Object.values(folderCaches).forEach((c) => c.reset());
    contentCache.reset();
    archivedContentCache.reset();
    archivedTemplateCache.reset();
  },

  // ---- folders
  async createFolder(section: FolderSection, name: string, parentId: string | null) {
    const f = await http.post<Folder>("/api/folders/", { section, name, parent_id: parentId });
    await folderCaches[section].refresh();
    return f;
  },
  async renameFolder(folder: Folder, name: string) {
    await http.patch(`/api/folders/${folder.id}`, { name });
    await folderCaches[folder.section].refresh();
  },
  async moveFolder(folder: Folder, parentId: string | null) {
    await http.patch(`/api/folders/${folder.id}`, { parent_id: parentId });
    await folderCaches[folder.section].refresh();
  },
  async deleteFolder(folder: Folder) {
    await http.delete(`/api/folders/${folder.id}`);
    await folderCaches[folder.section].refresh();
  },

  // ---- templates
  async createBlankTemplate(name: string, folderId: string | null) {
    const t = await http.post<Parameters<typeof normalize>[0]>("/api/templates/blank", { name, folder_id: folderId });
    await templateApi.refresh();
    return normalize(t);
  },
  async renameTemplate(id: string, name: string) {
    await http.patch(`/api/templates/${id}`, { name });
    await templateApi.refresh();
  },
  async moveTemplate(id: string, folderId: string | null) {
    await http.patch(`/api/templates/${id}`, { folder_id: folderId });
    await templateApi.refresh();
  },
  async duplicateTemplate(id: string) {
    const t = await http.post<Parameters<typeof normalize>[0]>(`/api/templates/${id}/duplicate`);
    await templateApi.refresh();
    return normalize(t);
  },
  async archiveTemplate(id: string) {
    await http.post(`/api/templates/${id}/archive`);
    await Promise.all([templateApi.refresh(), archivedTemplateCache.refresh()]);
  },
  async restoreTemplate(id: string) {
    await http.post(`/api/templates/${id}/restore`);
    await Promise.all([templateApi.refresh(), archivedTemplateCache.refresh()]);
  },

  // ---- content library
  async createContentItem(name: string, folderId: string | null) {
    const item = await http.post<ContentItem>("/api/content-items/", { name, folder_id: folderId });
    await contentCache.refresh();
    return item;
  },
  async renameContentItem(id: string, name: string) {
    await http.patch(`/api/content-items/${id}`, { name });
    await contentCache.refresh();
  },
  async moveContentItem(id: string, folderId: string | null) {
    await http.patch(`/api/content-items/${id}`, { folder_id: folderId });
    await contentCache.refresh();
  },
  async duplicateContentItem(id: string) {
    await http.post(`/api/content-items/${id}/duplicate`);
    await contentCache.refresh();
  },
  async archiveContentItem(id: string) {
    await http.post(`/api/content-items/${id}/archive`);
    await Promise.all([contentCache.refresh(), archivedContentCache.refresh()]);
  },
  async restoreContentItem(id: string) {
    await http.post(`/api/content-items/${id}/restore`);
    await Promise.all([contentCache.refresh(), archivedContentCache.refresh()]);
  },
};

/** Folder path from the top down to (and including) `folderId`. */
export function folderPath(folders: Folder[], folderId: string | null): Folder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: Folder[] = [];
  const seen = new Set<string>();
  let cur = folderId ? byId.get(folderId) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    path.unshift(cur);
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return path;
}

/** Ids of a folder and every folder inside it (used to stop moving a folder into itself). */
export function folderAndDescendants(folders: Folder[], folderId: string): Set<string> {
  const out = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders)
      if (f.parent_id && out.has(f.parent_id) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
  }
  return out;
}
