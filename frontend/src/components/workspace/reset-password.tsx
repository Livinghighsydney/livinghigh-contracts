import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authApi } from "@/api/auth";
import { Brand } from "./common";
import { PasswordInput } from "./password-input";

/** Public page from the "forgot password" email: choose a new password, then you're signed in. */
export function ResetPassword({ token }: { token: string }) {
  const navigate = useNavigate();
  const [state, setState] = useState<"checking" | "ok" | "bad">("checking");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    authApi.checkReset(token).then(
      () => setState("ok"),
      (e: unknown) => {
        setError(e instanceof Error ? e.message : "This link isn’t valid.");
        setState("bad");
      },
    );
  }, [token]);
  return (
    <div className="login-page">
      <div className="login-side">
        <Brand />
        <div>
          <p className="text-sm opacity-70 mb-4">LIVING HIGH CONTRACTS</p>
          <h1>
            Tenancy agreements,
            <br />
            signed in minutes.
          </h1>
        </div>
        <small>Living High · Sydney, Australia</small>
      </div>
      <div className="login-form-wrap">
        {state === "checking" ? (
          <div className="login-form">
            <div className="empty-state">
              <LoaderCircle className="animate-spin" />
              Checking your link…
            </div>
          </div>
        ) : state === "bad" ? (
          <div className="login-form">
            <h2>Link not available</h2>
            <p className="subtitle mb-8">{error}</p>
            <Button className="w-full" size="lg" onClick={() => void navigate({ to: "/login" })}>
              Go to sign in
              <ArrowRight />
            </Button>
          </div>
        ) : (
          <form
            className="login-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                await authApi.resetPassword(token, password);
                toast.success("Password changed. You’re signed in.");
                void navigate({ to: "/", replace: true });
              } catch (err) {
                setError(err instanceof Error ? err.message : "That didn’t work. Try again.");
                setBusy(false);
              }
            }}
          >
            <h2>Choose a new password</h2>
            <p className="subtitle mb-8">You’ll be signed out on your other devices.</p>
            <label className="field mb-5">
              New password
              <small>At least 8 characters, with a letter and a number</small>
              <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoFocus />
            </label>
            {error && (
              <p role="alert" className="field-error mb-4">
                {error}
              </p>
            )}
            <Button className="w-full" size="lg" disabled={busy}>
              {busy ? <LoaderCircle className="animate-spin" /> : "Save and sign in"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
