/** Editor templates: load / save the document body (ROADMAP 14.2). */
import type { JSONContent } from "@tiptap/react";
import { http } from "./http";
import { templateApi } from "./templates";
import { defaultRoles, type Role, type Workflow } from "@/components/editor/fields/fields";
import type { CustomVariable } from "@/components/editor/variables";
import type { Design } from "@/components/editor/design/design";

export interface PageSettings {
  size: "A4" | "Letter" | "Legal";
  orientation: "portrait" | "landscape";
  /** Millimetres. */
  margins: { top: number; right: number; bottom: number; left: number };
  fontFamily?: string;
  fontSize?: string;
  color?: string;
  lineHeight?: string;
  /** Who takes part (PandaDoc roles) — fields point at a role id. */
  roles?: Role[];
  /** Signing order, redirect, reminders, expiry, default email. */
  workflow?: Workflow;
  /** Custom variables + default values (PandaDoc "[Tenant.Outstanding]"). */
  variables?: CustomVariable[];
  /** Design panel: theme colour, typography, table / pricing / contents styles, background, header + footer. */
  design?: Design;
}

export interface TemplateDocument {
  id: string;
  name: string;
  kind: "document" | "pdf";
  folder_id: string | null;
  content: JSONContent;
  page_settings: Partial<PageSettings>;
  updated_at: string;
}

export const DEFAULT_PAGE: PageSettings = {
  size: "A4",
  orientation: "portrait",
  margins: { top: 20, right: 20, bottom: 20, left: 20 },
  fontFamily: "Arial",
  fontSize: "15px",
  color: "#000000",
  lineHeight: "1.5",
};

/** Page size in millimetres (portrait). */
export const PAGE_MM: Record<PageSettings["size"], { w: number; h: number }> = {
  A4: { w: 210, h: 297 },
  Letter: { w: 215.9, h: 279.4 },
  Legal: { w: 215.9, h: 355.6 },
};

export function withDefaults(ps: Partial<PageSettings> | undefined): PageSettings {
  return {
    ...DEFAULT_PAGE,
    ...ps,
    margins: { ...DEFAULT_PAGE.margins, ...(ps?.margins ?? {}) },
    roles: ps?.roles?.length ? ps.roles : defaultRoles(),
  } as PageSettings;
}

export type Attachment = { id: string; name: string; content_type: string; size: number; position: number; created_by: string | null; created_at: string };
export type SavedTheme = { id: string; name: string; design: Design };

export const attachmentApi = {
  list: (templateId: string) => http.get<Attachment[]>(`/api/templates/${templateId}/attachments`),
  upload(templateId: string, file: File) {
    const form = new FormData();
    form.append("file", file);
    return http.postForm<Attachment>(`/api/templates/${templateId}/attachments`, form);
  },
  update: (templateId: string, id: string, patch: { name?: string; position?: number }) =>
    http.patch<Attachment>(`/api/templates/${templateId}/attachments/${id}`, patch),
  remove: (templateId: string, id: string) => http.delete<{ ok: boolean }>(`/api/templates/${templateId}/attachments/${id}`),
  downloadUrl: (templateId: string, id: string) => http.get<{ url: string }>(`/api/templates/${templateId}/attachments/${id}/download`),
};

export const themeApi = {
  list: () => http.get<{ themes: SavedTheme[] }>("/api/design-themes"),
  save: (themes: SavedTheme[]) => http.put<{ themes: SavedTheme[] }>("/api/design-themes", { themes }),
};

export const documentApi = {
  uploadImage(templateId: string, file: File) {
    const form = new FormData();
    form.append("file", file);
    return http.postForm<{ id: string; url: string }>(`/api/templates/${templateId}/assets`, form);
  },
  get: (id: string) => http.get<TemplateDocument>(`/api/templates/${id}/document`),
  async save(id: string, content: JSONContent, pageSettings: PageSettings, baseUpdatedAt: string) {
    const doc = await http.put<TemplateDocument>(`/api/templates/${id}/document`, {
      content,
      page_settings: pageSettings,
      base_updated_at: baseUpdatedAt,
    });
    void templateApi.refresh(); // "Last modified" in the templates list
    return doc;
  },
};
