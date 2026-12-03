/** Public form link: name + email → 6-digit code → their own agreement opens on the signing page. */
import { useEffect, useRef, useState } from "react";
import { ClipboardList, LoaderCircle, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Brand } from "@/components/workspace/common";
import { formApi } from "@/api/forms";

const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export function FormPage({ token }: { token: string }) {
  const [form, setForm] = useState<{ name: string; intro: string } | null>(null);
  const [closed, setClosed] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [ticket, setTicket] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const checking = useRef(false); // the code is checked once, also when the last digit and the button come together

  useEffect(() => {
    formApi.open(token).then(setForm, (e: unknown) => setClosed(msg(e, "This form isn’t available.")));
  }, [token]);

  async function start(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setErr("");
    try {
      setTicket((await formApi.start(token, name.trim(), email.trim())).ticket);
      setCode("");
    } catch (x) {
      setErr(msg(x, "That didn’t work. Try again."));
    } finally {
      setBusy(false);
    }
  }
  async function verify(value: string) {
    if (checking.current) return;
    checking.current = true;
    setBusy(true);
    setErr("");
    try {
      const { path } = await formApi.verify(token, ticket, value);
      window.location.replace(path);
    } catch (x) {
      setErr(msg(x, "That code didn’t work."));
      setCode("");
      setBusy(false);
      checking.current = false;
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-3xl items-center px-4 py-3">
          <Brand />
        </div>
      </header>
      <main className="mx-auto max-w-md px-4 py-8">
        <div className="rounded-lg border border-border bg-card p-6 sm:p-8">
          {closed ? (
            <>
              <h1 className="text-lg font-semibold">Form not available</h1>
              <p className="mt-2 text-sm text-muted-foreground">{closed}</p>
            </>
          ) : !form ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle size={16} className="animate-spin" /> Opening…
            </p>
          ) : ticket ? (
            <>
              <div className="mb-4 grid h-12 w-12 place-items-center rounded-full bg-secondary text-primary">
                <Mail />
              </div>
              <h1 className="text-lg font-semibold">Check your email</h1>
              <p className="mt-2 text-sm text-muted-foreground">We emailed a 6-digit code to {email.trim()}. Enter it below.</p>
              <div className="mt-5 flex flex-col items-center gap-4">
                <InputOTP
                  maxLength={6}
                  value={code}
                  inputMode="numeric"
                  autoFocus
                  disabled={busy}
                  onChange={(v) => {
                    setCode(v);
                    if (v.length === 6) void verify(v);
                  }}
                >
                  <InputOTPGroup>
                    {Array.from({ length: 6 }, (_, i) => (
                      <InputOTPSlot key={i} index={i} className="h-12 w-11 text-lg" />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
                <Button className="w-full" disabled={busy || code.length !== 6} onClick={() => void verify(code)}>
                  {busy && <LoaderCircle className="animate-spin" />}
                  {busy ? "Preparing your document…" : "Continue"}
                </Button>
                <div className="flex gap-4 text-xs text-muted-foreground">
                  <button type="button" className="underline" disabled={busy} onClick={() => void start()}>
                    Send a new code
                  </button>
                  <button
                    type="button"
                    className="underline"
                    disabled={busy}
                    onClick={() => {
                      setTicket("");
                      setErr("");
                    }}
                  >
                    Change email
                  </button>
                </div>
              </div>
            </>
          ) : (
            <form onSubmit={(e) => void start(e)}>
              <div className="mb-4 grid h-12 w-12 place-items-center rounded-full bg-secondary text-primary">
                <ClipboardList />
              </div>
              <h1 className="text-lg font-semibold">{form.name}</h1>
              <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{form.intro || "Enter your details to open your own copy, fill it in and sign it."}</p>
              <label className="field mt-5">
                Your full name
                <input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={200} />
              </label>
              <label className="field mt-4">
                Your email address
                <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />
                <small>We send a code here now, and your signed copy at the end.</small>
              </label>
              <Button className="mt-5 w-full" disabled={busy}>
                {busy && <LoaderCircle className="animate-spin" />}Continue
              </Button>
            </form>
          )}
          {err && (
            <p role="alert" className="field-error mt-3">
              {err}
            </p>
          )}
        </div>
      </main>
      <footer className="mx-auto max-w-3xl px-4 pb-6 text-center text-[11px] text-muted-foreground">
        <ShieldCheck size={12} className="inline -mt-0.5" /> Secure electronic signing by Living High
      </footer>
    </div>
  );
}
