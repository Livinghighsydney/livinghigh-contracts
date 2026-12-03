import type { Contract, ContractEvent, Recipient, RecipientRole } from "./types";
import { createCache } from "./store";
import { API_BASE, http } from "./http";
import type { JSONContent } from "@tiptap/react";
import type { PageSettings } from "./documents";

/** An editor-template contract's own copy of the document (+ what the editor needs to show it). */
export interface ContractDocument {
  id: string;
  name: string;
  kind: "document";
  template_id: string | null;
  folder_id: null;
  content: JSONContent;
  page_settings: Partial<PageSettings>;
  updated_at: string;
  status: string;
  reference: string | null;
  variables: Record<string, string>;
  approval_status: "pending" | "approved" | "rejected" | null;
  approval_required: boolean;
  can_approve: boolean;
  values: Record<string, string>;
  recipients: Recipient[];
  workflow: { emailSubject?: string; emailMessage?: string; signingOrder?: boolean; approvalRequired?: boolean };
}

type ContractWithEvents = Contract & { events: ContractEvent[] };
// next_send_at comes back with the contract when it is queued (Documenso rate limit).
interface BackendContract
  extends Omit<Contract, "room_number" | "end_date" | "weekly_rent" | "bond_amount" | "start_date" | "property_address"> {
  room_number: string | null;
  end_date: string | null;
  weekly_rent: number | null;
  bond_amount: number | null;
  start_date: string | null;
  property_address: string | null;
  events: ContractEvent[];
}

function normalize(c: BackendContract): ContractWithEvents {
  const { room_number, end_date, ...rest } = c;
  return {
    ...rest,
    weekly_rent: Number(c.weekly_rent ?? 0),
    bond_amount: Number(c.bond_amount ?? 0),
    start_date: c.start_date ?? "",
    property_address: c.property_address ?? "",
    ...(room_number ? { room_number } : {}),
    ...(end_date ? { end_date } : {}),
  };
}

// Contracts change on their own (tenant opens/signs) — the live WebSocket triggers refreshes,
// so the cache never expires on a timer.
const cache = createCache<ContractWithEvents[]>(
  async () => (await http.get<BackendContract[]>("/api/contracts/overview")).map(normalize),
  [],
  Number.POSITIVE_INFINITY,
);

/** Someone to add to an own-engine contract. */
export interface PersonIn {
  role: RecipientRole;
  name: string;
  email: string;
}

export interface SignerUpload {
  id: string;
  kind: "attachment" | "photo";
  filename: string;
  content_type: string;
  size: number;
  capture: "camera" | "file" | null;
  created_at: string;
  who: string | null;
  role: RecipientRole | null;
  slot: number | null;
  url: string;
}

export interface EmailText {
  subject?: string;
  message?: string;
}

/** Error from sending when the contract itself was saved — the screen can open it. */
export class SendError extends Error {
  constructor(
    message: string,
    public contractId: string,
  ) {
    super(message);
  }
}

export const contractApi = {
  list: () => cache.read(),
  get: (key: string) => cache.read().find((c) => c.id === key),
  events: (key: string): ContractEvent[] => cache.read().find((c) => c.id === key)?.events ?? [],
  isLoaded: cache.isLoaded,
  reset: cache.reset,
  loadError: cache.error,
  refresh: cache.refresh,

  /** Save the contract; with status "sent" also send it — the backend emails the tenant from our domain. */
  async create(
    data: Omit<Contract, "id" | "created_by" | "created_at" | "updated_at">,
    email: EmailText = {},
    people: PersonIn[] = [],
  ): Promise<Contract> {
    const { status, ...details } = data;
    const created = await http.post<{ id: string }>("/api/contracts/", {
      template_key: details.template_key,
      tenant_name: details.tenant_name.trim(),
      tenant_email: details.tenant_email.trim(),
      property_address: details.property_address.trim(),
      room_number: details.room_number?.trim() || null,
      // Empty when the template doesn't print it.
      weekly_rent: details.weekly_rent || null,
      bond_amount: details.bond_amount || null,
      start_date: details.start_date || null,
      end_date: details.end_date || null,
      custom_values: details.custom_values ?? {},
      recipients: people.map((x) => ({ role: x.role, name: x.name.trim(), email: x.email.trim() })),
    });
    if (status === "sent") {
      try {
        await http.post(`/api/contracts/${created.id}/send`, {
          email_subject: email.subject?.trim() || null,
          email_message: email.message?.trim() || null,
        });
      } catch (e) {
        await cache.refresh();
        throw new SendError(e instanceof Error ? e.message : "The contract couldn’t be sent.", created.id);
      }
    }
    await cache.refresh();
    const saved = contractApi.get(created.id);
    if (!saved) throw new Error("The contract was saved but couldn’t be loaded. Refresh the page.");
    return saved;
  },

  async action(key: string, action: "send" | "resend" | "cancel") {
    try {
      if (action === "send") await http.post(`/api/contracts/${key}/send`, {});
      else if (action === "resend") await http.post(`/api/contracts/${key}/resend-email`, {});
      else await http.post(`/api/contracts/${key}/cancel`, {});
    } finally {
      await cache.refresh();
    }
  },

  /** "Check status now": ask the backend to catch up with Documenso for this contract. */
  async sync(key: string) {
    const r = await http.post<{ status: string; changed: boolean }>(`/api/contracts/${key}/sync`);
    await cache.refresh();
    return r;
  },

  // ---------- people on an own-engine contract ----------
  async addPerson(key: string, person: PersonIn) {
    try {
      return await http.post<Recipient>(`/api/contracts/${key}/recipients`, person);
    } finally {
      await cache.refresh();
    }
  },
  async updatePerson(key: string, rid: string, patch: { name?: string; email?: string; require_code?: boolean }) {
    try {
      return await http.patch<Recipient>(`/api/contracts/${key}/recipients/${rid}`, patch);
    } finally {
      await cache.refresh();
    }
  },
  async removePerson(key: string, rid: string) {
    try {
      await http.delete(`/api/contracts/${key}/recipients/${rid}`);
    } finally {
      await cache.refresh();
    }
  },
  /** The person's personal link (to send by WhatsApp/SMS). Logged in the audit trail. */
  async copyLink(key: string, rid: string, skipCode = false) {
    const r = await http.post<{ url: string; require_code: boolean }>(
      `/api/contracts/${key}/recipients/${rid}/link`,
      { skip_code: skipCode },
    );
    void cache.refresh();
    return r;
  },
  async resendTo(key: string, rid: string) {
    try {
      await http.post(`/api/contracts/${key}/recipients/${rid}/resend`, {});
    } finally {
      await cache.refresh();
    }
  },
  /** "Fill in & sign now" — the signed-in staff member is the Operator. Returns the in-app path. */
  async signNow(key: string) {
    return http.post<{ url: string; path: string }>(`/api/contracts/${key}/sign-now`, {});
  },
  // ---------- editor templates ----------
  async createDocument(body: {
    template_id: string;
    title: string;
    people: { role_id: string; name: string; email: string }[];
    viewers: { name: string; email: string }[];
    variables: Record<string, string>;
  }) {
    const r = await http.post<{ id: string; status: string; approval_required: boolean }>("/api/contracts/document", body);
    await cache.refresh();
    return r;
  },
  getDocument: (key: string) => http.get<ContractDocument>(`/api/contracts/${key}/document`),
  saveDocument: (key: string, content: unknown, pageSettings: unknown) =>
    http.put<{ id: string; updated_at: string; approval_status: ContractDocument["approval_status"] }>(`/api/contracts/${key}/document`, { content, page_settings: pageSettings }),
  updateDraft: (key: string, patch: { title?: string; variables?: Record<string, string> }) => http.patch(`/api/contracts/${key}/draft`, patch),
  async send(key: string, email: EmailText = {}) {
    try {
      await http.post(`/api/contracts/${key}/send`, { email_subject: email.subject?.trim() || null, email_message: email.message?.trim() || null });
    } finally {
      await cache.refresh();
    }
  },
  /** Ask for approval. With `email`, it is sent by itself (with that text) as soon as someone approves it. */
  async requestApproval(key: string, email?: EmailText) {
    try {
      await http.post(`/api/contracts/${key}/approval/request`, {
        send_after: Boolean(email),
        email_subject: email?.subject?.trim() || null,
        email_message: email?.message?.trim() || null,
      });
    } finally {
      await cache.refresh();
    }
  },
  /** `direct`: approve without a request first ("Approve & send"). `status` says if it also went out. */
  async decideApproval(key: string, approve: boolean, note = "", direct = false) {
    try {
      return await http.post<{ approval_status: string; status: string; send_problem: string | null }>(`/api/contracts/${key}/approval`, { approve, note, direct });
    } finally {
      await cache.refresh();
    }
  },
  /** "Edit & resend": take a sent document back to a draft (only while nobody has signed). */
  async reopen(key: string) {
    try {
      await http.post(`/api/contracts/${key}/reopen`, {});
    } finally {
      await cache.refresh();
    }
  },
  /** Answers to masked fields — hidden from the other people and in the PDF. */
  privateAnswers: (key: string) => http.get<{ id: string; label: string; who: string | null; role_name: string | null; value: string }[]>(`/api/contracts/${key}/private-answers`),
  async resolveSuggestion(key: string, sid: string) {
    try {
      await http.post(`/api/contracts/${key}/suggestions/${sid}/resolve`, {});
    } finally {
      await cache.refresh();
    }
  },
  previewUrl: (key: string) => `${API_BASE}/api/contracts/${key}/preview.pdf`,
  /** ID files and live photos the signers gave (short-lived links). */
  uploads: (key: string) => http.get<SignerUpload[]>(`/api/contracts/${key}/uploads`),

  /** Download the signed agreement, certificate or audit log from our own storage. */
  async download(key: string, kind: "signed_pdf" | "certificate" | "audit_log") {
    const { url } = await http.get<{ url: string }>(`/api/contracts/${key}/files/${kind}`);
    const link = document.createElement("a");
    link.href = url;
    link.rel = "noopener";
    link.click();
  },
};
