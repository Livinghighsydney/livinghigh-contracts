import { createCache } from "./store";
import { http } from "./http";
import { authApi } from "./auth";

interface BackendSettings {
  sender_name: string;
  sender_email: string;
  reply_to: string;
  email_configured: boolean;
  /** Uploaded-PDF contracts: remind people every … days (0 = off). Editor documents have their own setting. */
  pdf_reminder_days: number;
  /** Only Admins can change the sender name / reply-to. */
  can_edit: boolean;
}

const cache = createCache<BackendSettings>(
  () => http.get<BackendSettings>("/api/settings/"),
  { sender_name: "Living High", sender_email: "…", reply_to: "…", email_configured: true, pdf_reminder_days: 0, can_edit: false },
  300_000,
);

export const settingsApi = {
  get: () => ({
    ...cache.read(),
    staff_name: authApi.staffName(),
    staff_email: authApi.staffEmail(),
  }),
  isLoaded: cache.isLoaded,
  /** Save one sender setting (Admins only). The reply has the saved settings — no extra reload. */
  async updateEmail(change: { sender_name: string } | { reply_to: string } | { pdf_reminder_days: number }) {
    const before = cache.read();
    if ("pdf_reminder_days" in change) cache.set({ ...before, ...change }); // a menu: show the choice straight away
    try {
      cache.set(await http.patch<BackendSettings>("/api/settings/email", change));
    } catch (e) {
      cache.set(before);
      throw e;
    }
  },
};
