/** Forms: public links that make a contract for whoever fills them in. */
import { createCache } from "./store";
import { http } from "./http";

export interface FormLink {
  id: string;
  name: string;
  intro: string;
  template_id: string;
  template_name: string | null;
  role_id: string;
  people: { role_id: string; name: string; email: string }[];
  variables: Record<string, string>;
  folder_id: string | null;
  token: string;
  is_open: boolean;
  submissions: number;
  last_submitted_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}
export type FormInput = Pick<FormLink, "name" | "intro" | "template_id" | "role_id" | "people" | "variables" | "folder_id">;

const cache = createCache<FormLink[]>(() => http.get<FormLink[]>("/api/forms/"), [], 60_000);

export const formApi = {
  list: () => cache.read(),
  reset: cache.reset,
  url: (f: FormLink) => `${window.location.origin}/form/${f.token}`,
  async create(data: FormInput) {
    const f = await http.post<FormLink>("/api/forms/", data);
    await cache.refresh();
    return f;
  },
  async update(id: string, data: Partial<FormInput> & { is_open?: boolean }) {
    await http.patch(`/api/forms/${id}`, data);
    await cache.refresh();
  },
  async remove(id: string) {
    await http.delete(`/api/forms/${id}`);
    await cache.refresh();
  },

  // ---- public page
  open: (token: string) => http.get<{ name: string; intro: string }>(`/api/form/${encodeURIComponent(token)}`),
  start: (token: string, name: string, email: string) => http.post<{ ticket: string }>(`/api/form/${encodeURIComponent(token)}/start`, { name, email }),
  verify: (token: string, ticket: string, code: string) => http.post<{ path: string }>(`/api/form/${encodeURIComponent(token)}/verify`, { ticket, code }),
};
