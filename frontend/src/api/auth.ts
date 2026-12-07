import { changed } from "./store";
import { http, setUnauthorizedHandler } from "./http";
import { contractApi } from "./contracts";
import { templateApi } from "./templates";
import { libraryApi } from "./library";
import { setModules } from "./modules";
import { setFeaturesOff } from "./features";
import { formApi } from "./forms";

export type Role = "admin" | "manager" | "member";
export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", manager: "Manager", member: "Member" };

export interface StaffUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_owner: boolean;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
  /** Modules that are switched on (see modules.ts); the rest show "Coming soon". */
  modules?: string[];
  /** May use Settings → Modules. */
  can_switch_modules?: boolean;
  /** Editor / New contract features that are hidden ("In development"), see features.ts. */
  features_off?: string[];
  /** Admins and Managers; Members when the "Members can edit templates" switch is on. */
  can_manage_templates?: boolean;
  /** Gets an email when someone signs, declines or suggests an edit. */
  notify_emails?: boolean;
}

type Status = "unknown" | "signed-in" | "signed-out" | "error";
let status: Status = "unknown";
let user: StaffUser | null = null;
let loadError = "";
let inflight: Promise<void> | null = null;
// After the animated sign-in, the workspace plays its "enter" animation once.
let enterUntil = 0;

function setSignedOut() {
  user = null;
  setModules(undefined);
  setFeaturesOff(undefined);
  status = "signed-out";
  contractApi.reset();
  templateApi.reset();
  libraryApi.reset();
  formApi.reset();
  changed();
}

// Session expired or account deactivated while using the app → back to sign-in.
setUnauthorizedHandler(() => {
  if (status === "signed-in") setSignedOut();
});

function load(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (inflight) return inflight;
  inflight = http
    .get<StaffUser>("/api/auth/me")
    .then((u) => {
      user = u;
      setModules(u.modules);
      setFeaturesOff(u.features_off);
      status = "signed-in";
    })
    .catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : "";
      if (/sign in/i.test(msg)) {
        user = null;
        status = "signed-out";
      } else {
        status = "error";
        loadError = msg || "Could not reach the server.";
      }
    })
    .finally(() => {
      inflight = null;
      changed();
    });
  return inflight;
}

export const authApi = {
  /** "unknown" until the first check finishes (starts it automatically). */
  status(): Status {
    if (status === "unknown" && !inflight && typeof window !== "undefined") queueMicrotask(() => void load());
    return status;
  },
  error: () => loadError,
  retry: () => {
    status = "unknown";
    changed();
    return load();
  },
  user: () => user,
  isSignedIn: () => status === "signed-in",
  staffName: () => user?.name ?? "Living High staff",
  staffEmail: () => user?.email ?? "",
  role: (): Role | null => user?.role ?? null,
  /** Admins and Managers: team page, templates, all contracts. */
  canManageTeam: () => user?.role === "admin" || user?.role === "manager",
  canManageTemplates: () => user?.can_manage_templates ?? (user?.role === "admin" || user?.role === "manager"),
  isAdmin: () => user?.role === "admin",
  canSwitchModules: () => user?.can_switch_modules === true,
  /** Someone switched a module on or off: ask again what this person may see. */
  async refreshModules() {
    if (status !== "signed-in") return;
    try {
      const u = await http.get<StaffUser>("/api/auth/me");
      if (status !== "signed-in" || u.id !== user?.id) return;
      user = u;
      setModules(u.modules);
      setFeaturesOff(u.features_off);
      changed();
    } catch {
      /* keep what we have; the next reconnect or page load asks again */
    }
  },

  /**
   * Sign in. With `defer`, the session is created but the app keeps showing the sign-in page until
   * the returned `finish()` is called (so the sign-in animation can play). Data starts loading now.
   */
  async signIn(
    email: string,
    password: string,
    opts: { defer?: boolean } = {},
  ): Promise<(() => void) & { ready: Promise<void> }> {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
    if (!password) throw new Error("Enter your password.");
    const signedIn = await http.post<StaffUser>("/api/auth/login", { email: email.trim(), password });
    setModules(signedIn.modules);
    setFeaturesOff(signedIn.features_off);
    contractApi.reset();
    templateApi.reset();
    libraryApi.reset();
    formApi.reset();
    // Load the dashboard while the animation plays; `finish.ready` resolves when it's in.
    const ready = Promise.allSettled([contractApi.refresh(), templateApi.refresh()]).then(() => undefined);
    const finish = () => {
      user = signedIn;
      status = "signed-in";
      if (opts.defer) enterUntil = Date.now() + 1500;
      changed();
    };
    if (!opts.defer) finish();
    return Object.assign(finish, { ready });
  },
  /** True just after the animated sign-in — the workspace fades in once. */
  justSignedIn: () => Date.now() < enterUntil,
  async signOut() {
    try {
      await http.post("/api/auth/logout");
    } finally {
      setSignedOut();
    }
  },
  async changePassword(current_password: string, new_password: string) {
    await http.post("/api/auth/change-password", { current_password, new_password });
    if (user) user = { ...user, must_change_password: false };
    changed();
  },

  async setNotifyEmails(on: boolean) {
    const show = (v: boolean) => {
      if (user) user = { ...user, notify_emails: v };
      changed();
    };
    show(on); // straight away; back to how it was if saving fails
    try {
      await http.put("/api/auth/notifications", { on });
    } catch (e) {
      show(!on);
      throw e;
    }
  },

  // ---- Forgot password (public) ----
  forgotPassword: (email: string) => http.post<{ sent: boolean }>("/api/auth/forgot-password", { email: email.trim() }),
  checkReset: (token: string) => http.get<{ valid: boolean }>(`/api/auth/reset/${encodeURIComponent(token)}`),
  async resetPassword(token: string, password: string) {
    user = await http.post<StaffUser>(`/api/auth/reset/${encodeURIComponent(token)}`, { password });
    setModules(user.modules);
    setFeaturesOff(user.features_off);
    status = "signed-in";
    contractApi.reset();
    templateApi.reset();
    libraryApi.reset();
    changed();
  },

  // ---- Invites (public: before the person has an account) ----
  getInvite: (token: string) =>
    http.get<{ email: string; role: Role; role_label: string; invited_by: string; expires_at: string }>(
      `/api/auth/invite/${encodeURIComponent(token)}`,
    ),
  async acceptInvite(token: string, name: string, password: string) {
    user = await http.post<StaffUser>(`/api/auth/invite/${encodeURIComponent(token)}/accept`, { name, password });
    setModules(user.modules);
    setFeaturesOff(user.features_off);
    status = "signed-in";
    contractApi.reset();
    templateApi.reset();
    libraryApi.reset();
    changed();
  },
};
