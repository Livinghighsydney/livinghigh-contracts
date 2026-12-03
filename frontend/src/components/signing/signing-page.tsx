import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ClientOnly } from "@tanstack/react-router";
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Eye,
  FileText,
  LoaderCircle,
  Lock,
  Mail,
  PenLine,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Brand, Modal } from "@/components/workspace/common";
import { signApi, type FieldValue, type SignField, type SignFile, type SignPage } from "@/api/sign";
import { FieldInput, fieldTitle, UPLOAD_TYPES } from "./field-input";
import { DocExtras } from "./doc-extras";
import type { JSONContent } from "@tiptap/react";

const DocViewer = lazy(() => import("@/components/editor/doc-viewer").then((m) => ({ default: m.DocViewer })));

/** Editor templates: field ids in reading order (block by block, top to bottom). */
function docOrderIds(content: JSONContent | undefined): string[] {
  const out: string[] = [];
  for (const n of content?.content ?? []) {
    const fs = ((n.attrs?.["fields"] as { id: string; y: number; x: number }[] | undefined) ?? []).slice().sort((a, b) => a.y - b.y || a.x - b.x);
    out.push(...fs.map((f) => f.id));
  }
  return out;
}

/** Editor template page → the same SignField list the PDF signing page uses. */
function docFields(p: SignPage): SignField[] {
  const defs = p.field_defs ?? {};
  const state = p.field_state ?? {};
  return docOrderIds(p.doc?.content)
    .filter((id) => defs[id] && state[id])
    .map((id, i) => ({
      ...(defs[id] as SignField),
      id,
      page: 0,
      positionX: 0,
      positionY: i,
      width: 0,
      height: 0,
      owner: state[id]!.owner,
      editable: state[id]!.editable,
      value: state[id]!.value,
      ...(state[id]!.files ? { files: state[id]!.files } : {}),
    }));
}

const PdfViewer = lazy(() => import("@/components/workspace/pdf-viewer"));

const docOrder = (a: SignField, b: SignField) =>
  a.page - b.page || a.positionY - b.positionY || a.positionX - b.positionX;
const groupKey = (f: SignField) => `group:${f.group ?? ""}`;
const filled = (v: FieldValue | undefined) =>
  v !== null && v !== undefined && v !== "" && v !== false && !(Array.isArray(v) && v.length === 0);

export function SigningPage({ token }: { token: string }) {
  const [page, setPage] = useState<SignPage | null>(null);
  const [error, setError] = useState("");
  const [values, setValues] = useState<Record<string, FieldValue>>({});
  const [files, setFiles] = useState<Record<string, SignFile[]>>({});
  const [open, setOpen] = useState<string | null>(null);
  const openRef = useRef<string | null>(null);
  openRef.current = open;
  const [busy, setBusy] = useState(false); // finish / decline
  const [saving, setSaving] = useState<string | null>(null); // field id being saved or uploaded
  const [finished, setFinished] = useState<null | { completed: boolean }>(null);
  const [confirm, setConfirm] = useState(false);
  const [declining, setDeclining] = useState(false);

  const load = useCallback(async () => {
    try {
      const p = await signApi.page(token);
      if (p.kind === "document") p.fields = docFields(p);
      setPage(p);
      const v: Record<string, FieldValue> = {};
      const fs: Record<string, SignFile[]> = {};
      for (const f of p.fields ?? []) {
        if (!f.editable) continue;
        if (f.tickOnly && f.staffFill) {
          // Staff tick boxes are answered once per question
          const k = groupKey(f);
          if (f.value === true && f.optionLabel) {
            if (f.groupMode === "any") v[k] = [...((v[k] as string[]) ?? []), f.optionLabel];
            else v[k] = f.optionLabel;
          } else if (!(k in v)) v[k] = f.groupMode === "any" ? [] : null;
          continue;
        }
        v[f.id] = f.value;
        if (f.files) fs[f.id] = f.files;
      }
      setValues(v);
      setFiles(fs);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "This link couldn’t be opened.");
    }
  }, [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const fields = useMemo(() => [...(page?.fields ?? [])].sort(docOrder), [page]);
  const byId = useMemo(() => Object.fromEntries(fields.map((f) => [f.id, f])), [fields]);

  /** What a box shows: my own (local) answer, or the value the server gave for others. */
  const shown = useCallback(
    (f: SignField): FieldValue => {
      if (!f.editable) return f.value;
      if (f.tickOnly && f.staffFill) {
        const a = values[groupKey(f)];
        return Array.isArray(a) ? a.includes(f.optionLabel ?? "") : a === f.optionLabel;
      }
      if (f.linkTo) return values[f.linkTo] ?? f.value;
      return values[f.id] ?? null;
    },
    [values],
  );
  const visible = useCallback(
    (f: SignField) => {
      if (!f.showIf) return true;
      const target = byId[f.showIf.field];
      const v = target ? shown(target) : null;
      return Array.isArray(v) ? v.includes(String(f.showIf.equals)) : v === f.showIf.equals;
    },
    [byId, shown],
  );
  /** My boxes to fill, in document order (one entry per staff tick question). */
  const todo = useMemo(() => {
    const seen = new Set<string>();
    return fields.filter((f) => {
      if (!f.editable || f.type === "DATE" || f.linkTo || !visible(f)) return false;
      if (f.tickOnly && f.staffFill) {
        if (seen.has(groupKey(f))) return false;
        seen.add(groupKey(f));
      }
      return true;
    });
  }, [fields, visible]);
  const isDone = useCallback(
    (f: SignField) => {
      if (UPLOAD_TYPES.includes(f.type)) return (files[f.id]?.length ?? 0) > 0;
      if (f.tickOnly && f.staffFill) return filled(values[groupKey(f)]);
      return filled(values[f.id]);
    },
    [files, values],
  );
  const required = (f: SignField) =>
    f.type === "SIGNATURE" || (f.required !== false && !(f.staffFill && f.type === "CHECKBOX" && !f.tickOnly));
  const missing = todo.filter((f) => required(f) && !isDone(f));
  const doneCount = todo.filter(isDone).length;

  function nextAfter(id: string | null): string | null {
    const order = missing.map((f) => f.id);
    if (!order.length) return null;
    const i = id ? todo.findIndex((f) => f.id === id) : -1;
    return missing.find((f) => todo.indexOf(f) > i)?.id ?? order[0] ?? null;
  }
  function openField(id: string) {
    setOpen(id);
    document.querySelector(`[data-sign-id="${id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function save(f: SignField, value: FieldValue) {
    setSaving(f.id);
    try {
      const key = f.tickOnly && f.staffFill ? groupKey(f) : f.id;
      const r = await signApi.saveValues(token, { [key]: value });
      setValues((v) => ({ ...v, ...r.values, [key]: value, ...(r.custom_values ?? {}) }));
      advance(f.id, { ...values, [key]: value });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That couldn’t be saved.");
    } finally {
      setSaving((s) => (s === f.id ? null : s));
    }
  }
  function advance(id: string, _latest?: Record<string, FieldValue>) {
    if (openRef.current !== id) return; // they've already moved on — don't pull them away
    setOpen(null);
    const next = todo.filter((f) => required(f) && !isDone(f) && f.id !== id);
    const i = todo.findIndex((f) => f.id === id);
    const target = next.find((f) => todo.indexOf(f) > i) ?? next[0];
    if (target) setTimeout(() => openField(target.id), 250);
  }
  async function upload(f: SignField, blob: Blob, filename: string, extra = {}) {
    setSaving(f.id);
    try {
      const r = await signApi.upload(token, f.id, blob, filename, extra);
      const ids = r.values[f.id];
      const keep = Array.isArray(ids) ? ids : ids ? [ids] : [];
      setFiles((all) => {
        const known = [...(all[f.id] ?? []), { id: r.id, filename: r.filename, content_type: r.content_type, url: r.url }];
        return { ...all, [f.id]: known.filter((x) => keep.includes(x.id)) };
      });
      setValues((v) => ({ ...v, [f.id]: ids ?? null }));
      if (f.type !== "ATTACHMENT" || keep.length >= (f.maxFiles || 1)) advance(f.id);
      else toast.success("File added.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The upload didn’t work. Try again.");
    } finally {
      setSaving((s) => (s === f.id ? null : s));
    }
  }
  async function removeFile(f: SignField, id: string) {
    setSaving(f.id);
    try {
      const r = await signApi.removeUpload(token, id);
      setFiles((all) => ({ ...all, [f.id]: (all[f.id] ?? []).filter((x) => x.id !== id) }));
      setValues((v) => ({ ...v, [f.id]: r.values[f.id] ?? null }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The file couldn’t be removed.");
    } finally {
      setSaving((s) => (s === f.id ? null : s));
    }
  }
  async function finish() {
    setBusy(true);
    try {
      const r = await signApi.finish(token);
      setConfirm(false);
      setFinished({ completed: r.completed });
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Signing didn’t work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  // ---------------- screens ----------------
  if (error)
    return (
      <Frame>
        <Message icon={<XCircle className="text-destructive" />} title="This link can’t be opened" text={error} />
      </Frame>
    );
  if (!page)
    return (
      <Frame>
        <Message icon={<LoaderCircle className="animate-spin" />} title="Opening your agreement…" />
      </Frame>
    );
  if (finished)
    return (
      <Frame page={page}>
        <Message
          icon={<CheckCircle2 className="text-green-700" />}
          title="Thank you — you’ve signed"
          text={
            finished.completed
              ? `Everyone has now signed. We’ll email you the signed ${page.kind === "document" ? "document" : "agreement"} in a few minutes.`
              : page.kind === "document"
                ? "Your part is done. We’ll email you the signed document as soon as everyone has signed."
                : page.role === "operator"
                  ? "Your part is done. The tenant now gets their link to fill in and sign."
                  : "We’ll email you the signed agreement as soon as everyone has signed."
          }
        />
        {page.redirect_url && <Redirect url={page.redirect_url} />}
      </Frame>
    );
  if (page.stage === "closed")
    return (
      <Frame page={page}>
        {page.updating ? (
          <Message icon={<Clock3 />} title="Living High is changing this document" text="You’ll get an email with a new link as soon as it’s ready. Answers you already gave are kept." />
        ) : (
          <Message icon={<Lock />} title="This agreement is closed" text="It was cancelled or declined. Please contact Living High if you have questions." />
        )}
      </Frame>
    );
  if (page.stage === "waiting")
    return (
      <Frame page={page}>
        <Message
          icon={<Clock3 />}
          title="Not ready for you yet"
          text={page.kind === "document"
            ? "Someone signs before you. You’ll get an email as soon as it’s your turn."
            : "Living High is still completing the agreement details. You’ll get an email as soon as it’s ready for you to sign."}
        />
      </Frame>
    );
  if (page.needs_code) return <CodeScreen token={token} page={page} onVerified={load} />;
  if (page.stage === "sign" && !page.consented)
    return (
      <ConsentScreen
        page={page}
        onAgree={async () => {
          await signApi.consent(token);
          await load();
        }}
      />
    );

  const mine = page.stage === "sign";
  const extra = Boolean(page.extra_tenant);
  const current = open ? byId[open] : null;
  const groupOptions = (f: SignField) =>
    fields.filter((x) => x.tickOnly && x.staffFill && x.group === f.group).map((x) => x.optionLabel ?? "").filter(Boolean);

  return (
    <Frame page={page}>
      {page.stage === "signed" && (
        <Banner icon={<CheckCircle2 />} text="You’ve signed. We’ll email the signed agreement when everyone has signed." />
      )}
      {page.stage === "view" && (
        <Banner icon={<Eye />} text="You’re a viewer on this agreement: you can follow it, but you don’t need to fill in or sign anything." />
      )}

      {mine && (
        <section className="rounded-lg border border-border bg-card p-4 mb-4">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div>
              <p className="text-sm font-semibold">
                {page.kind === "document" ? `Your part (${page.role_name})` : page.role === "operator" ? "Your part (Living High)" : extra ? `Your details (Tenant ${page.slot})` : "Your part"}
              </p>
              <p className="text-xs text-muted-foreground">
                {doneCount} of {todo.length} done{missing.length ? ` · ${missing.length} still needed` : " · ready to sign"}
              </p>
            </div>
            <div className="h-2 w-28 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${todo.length ? (doneCount / todo.length) * 100 : 100}%` }} />
            </div>
          </div>
          <ul className="flex flex-col divide-y divide-border">
            {todo.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => openField(f.id)}
                  className="flex w-full items-center gap-3 py-2.5 text-left text-sm"
                >
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${isDone(f) ? "border-green-700 bg-green-700 text-white" : "border-muted-foreground/40"}`}>
                    {isDone(f) && <Check size={12} />}
                  </span>
                  <span className="flex-1">
                    {fieldTitle(f)}
                    {!required(f) && <span className="text-muted-foreground"> (optional)</span>}
                  </span>
                  <span className="text-xs text-muted-foreground truncate max-w-[40%]">{summary(f, shown(f), files[f.id])}</span>
                  <ChevronRight size={16} className="text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
          {extra && (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Your answers are added to the agreement on a “Schedule – Additional Tenant” page.
            </p>
          )}
        </section>
      )}

      {page.kind === "document" && <DocExtras token={token} page={page} onChanged={load} />}

      {page.kind === "document" && page.doc ? (
        <section className="pdf-wrap !p-2 sm:!p-5">
          <ClientOnly fallback={<p className="empty-state">Opening document…</p>}>
            <Suspense fallback={<p className="empty-state">Opening document…</p>}>
              <DocViewer
                content={page.doc.content}
                pageSettings={page.doc.page_settings}
                variables={page.variables ?? {}}
                renderField={(df) => {
                  const f = byId[df.id];
                  if (!f || !visible(f)) return null;
                  const role = (page.doc?.page_settings.roles ?? []).find((r) => r.id === f.owner);
                  return (
                    <SignBox
                      doc
                      roleName={role?.name ?? "someone else"}
                      roleColor={role?.color}
                      field={f}
                      value={shown(f)}
                      files={files[f.id]}
                      mine={mine && f.editable}
                      done={isDone(f)}
                      current={open === f.id}
                      onOpen={() => openField(f.id)}
                    />
                  );
                }}
              />
            </Suspense>
          </ClientOnly>
        </section>
      ) : (
      <section className="pdf-wrap !p-2 sm:!p-5">
        <ClientOnly fallback={<p className="empty-state">Opening agreement…</p>}>
          <Suspense fallback={<p className="empty-state">Opening agreement…</p>}>
            <PdfViewer
              url={signApi.pdfUrl(token)}
              overlay={(p) =>
                fields
                  .filter((f) => f.page === p && visible(f))
                  .filter((f) => !(extra && f.owner === "tenant")) // Tenant 2+: their part is the form above
                  .map((f) => (
                    <SignBox
                      key={f.id}
                      field={f}
                      value={shown(f)}
                      files={files[f.id]}
                      mine={mine && f.editable && f.type !== "DATE" && !f.linkTo}
                      done={isDone(f)}
                      current={open === f.id}
                      onOpen={() => openField(f.id)}
                    />
                  ))
              }
            />
          </Suspense>
        </ClientOnly>
      </section>
      )}

      {mine && (
        <>
          <div className="h-20" />
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 backdrop-blur px-4 py-3">
            <div className="mx-auto flex max-w-3xl items-center gap-3">
              <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setDeclining(true)}>
                Decline
              </button>
              <div className="flex-1" />
              {missing.length > 0 ? (
                <Button onClick={() => openField(nextAfter(open) ?? missing[0]!.id)}>
                  {doneCount === 0 ? "Start" : "Next"} <ChevronRight />
                </Button>
              ) : (
                <Button disabled={Boolean(saving)} onClick={() => setConfirm(true)}>
                  <PenLine /> Finish and sign
                </Button>
              )}
            </div>
          </div>
        </>
      )}

      <Drawer open={Boolean(current)} onOpenChange={(o) => !o && setOpen(null)} handleOnly>
        <DrawerContent className="max-h-[92vh]">
          {current && (
            <div className="mx-auto w-full max-w-lg overflow-y-auto px-4 pb-6">
              <DrawerHeader className="px-0">
                <DrawerTitle>{fieldTitle(current)}</DrawerTitle>
                <DrawerDescription>
                  {current.required === false ? "Optional" : "Required"}
                  {current.owner === "operator" ? " · Living High section" : ""}
                </DrawerDescription>
              </DrawerHeader>
              <FieldInput
                key={current.id}
                field={current}
                value={current.tickOnly && current.staffFill ? (values[groupKey(current)] ?? null) : (values[current.id] ?? null)}
                files={files[current.id] ?? []}
                groupOptions={current.tickOnly && current.staffFill ? groupOptions(current) : undefined}
                personName={page.name}
                busy={saving === current.id}
                onSave={(v) => void save(current, v)}
                onUpload={(b, n, x) => void upload(current, b, n, x)}
                onRemoveFile={(id) => void removeFile(current, id)}
              />
            </div>
          )}
        </DrawerContent>
      </Drawer>

      {confirm && (
        <Modal title="Sign the agreement?" description="This adds your signature and the date. You can’t change your answers afterwards." onClose={() => setConfirm(false)}>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Go back
            </Button>
            <Button disabled={busy} onClick={() => void finish()}>
              {busy ? <LoaderCircle className="animate-spin" /> : <PenLine />} Sign now
            </Button>
          </div>
        </Modal>
      )}
      {declining && <DeclineModal token={token} onClose={() => setDeclining(false)} onDone={load} />}
    </Frame>
  );
}

function summary(f: SignField, v: FieldValue, fs?: SignFile[]): string {
  if (f.type === "SIGNATURE" || f.type === "INITIALS") return fs?.length ? "Signed" : "";
  if (f.type === "PHOTO") return fs?.length ? "Photo taken" : "";
  if (f.type === "ATTACHMENT") return fs?.length ? `${fs.length} file${fs.length === 1 ? "" : "s"}` : "";
  if (f.tickOnly && !f.staffFill) return v === true ? "Ticked" : "";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "boolean") return v ? "Yes" : "";
  return v ?? "";
}

function SignBox({
  field: f,
  value,
  files,
  mine,
  done,
  current,
  onOpen,
  doc = false,
  roleName,
  roleColor,
}: {
  field: SignField;
  value: FieldValue;
  files?: SignFile[] | undefined;
  mine: boolean;
  done: boolean;
  current: boolean;
  onOpen: () => void;
  doc?: boolean;
  roleName?: string;
  roleColor?: string | undefined;
}) {
  const style = doc
    ? ({ ...(roleColor ? { ["--rc" as string]: roleColor } : {}), ...(f.fontSize ? { fontSize: f.fontSize } : {}) } as React.CSSProperties)
    : {
        left: `${f.positionX}%`, top: `${f.positionY}%`, width: `${f.width}%`, height: `${f.height}%`,
        ...(f.whiteout && !mine ? { background: "#fff" } : {}),
      };
  let content: ReactNode = null;
  const img = files?.[0];
  if ((f.type === "SIGNATURE" || f.type === "INITIALS" || f.type === "PHOTO") && img) content = <img src={img.url} alt="" />;
  else if (f.type === "ATTACHMENT" && (files?.length || value === true)) content = <span>📎 {files?.length ? files.map((x) => x.filename).join(", ") : "ID provided"}</span>;
  else if (value === true && (f.type === "SIGNATURE" || f.type === "INITIALS")) content = <span className="italic">✓ Signed</span>;
  else if (value === true && f.type === "PHOTO") content = <span>✓ Photo provided</span>;
  else if (f.tickOnly) content = value === true ? <span className="m-auto font-bold">✓</span> : null;
  else if (Array.isArray(value)) content = <span>{value.join(", ")}</span>;
  else if (typeof value === "string" && value) content = <span>{value}</span>;

  if (!mine) {
    if (content) return <div className="sign-box" style={style}>{content}</div>;
    if (doc)  // someone else's field, not filled yet: greyed out until they have done it
      return (
        <div className="sign-box locked" style={style} title={`Filled in by ${roleName}`}>
          <Lock size={10} /> {roleName}
        </div>
      );
    if (f.type === "SIGNATURE" || f.type === "INITIALS")
      return (
        <div className="sign-box other-pending" style={style}>
          {f.owner === "operator" ? "Living High signs here" : "Tenant signs here"}
        </div>
      );
    return null;
  }
  const hint =
    f.type === "SIGNATURE" ? "Sign here" : f.type === "INITIALS" ? "Initial" : f.type === "PHOTO" ? "Take photo" :
    f.type === "ATTACHMENT" ? "Upload" : f.tickOnly ? "" : "Tap to fill";
  return (
    <button
      type="button"
      data-sign-id={f.id}
      className={`sign-box mine ${f.owner === "operator" ? "operator" : ""} ${done ? "done" : ""} ${current ? "current" : ""}`}
      style={style}
      onClick={onOpen}
      aria-label={fieldTitle(f)}
    >
      {content ?? <span className="hint">{hint}</span>}
    </button>
  );
}

function Frame({ page, children }: { page?: SignPage; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-muted/40">
      <header className="sticky top-0 z-20 border-b border-border bg-card">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <Brand />
          {page && (
            <div className="ml-auto text-right min-w-0">
              <p className="truncate text-xs font-medium">{page.title}</p>
              {page.reference && <p className="text-[10px] text-muted-foreground">{page.reference}</p>}
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-3 py-4 sm:px-4 sm:py-6">{children}</main>
      <footer className="mx-auto max-w-3xl px-4 pb-6 text-center text-[11px] text-muted-foreground">
        <ShieldCheck size={12} className="inline -mt-0.5" /> Secure electronic signing by Living High
      </footer>
    </div>
  );
}

function Message({ icon, title, text }: { icon: ReactNode; title: string; text?: string }) {
  return (
    <div className="mx-auto mt-10 max-w-md rounded-lg border border-border bg-card p-8 text-center">
      <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-muted [&_svg]:h-6 [&_svg]:w-6">{icon}</div>
      <h1 className="text-lg font-semibold">{title}</h1>
      {text && <p className="mt-2 text-sm text-muted-foreground">{text}</p>}
    </div>
  );
}

function Banner({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-lg border border-border bg-card p-3 text-sm [&_svg]:mt-0.5 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0">
      {icon}
      <span>{text}</span>
    </div>
  );
}

function CodeScreen({ token, page, onVerified }: { token: string; page: SignPage; onVerified: () => Promise<void> }) {
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function send() {
    setBusy(true);
    setErr("");
    try {
      await signApi.sendCode(token);
      setSent(true);
    } catch (e) {
      const m = e instanceof Error ? e.message : "The code couldn’t be sent.";
      if (m.includes("just sent")) setSent(true);
      setErr(m);
    } finally {
      setBusy(false);
    }
  }
  async function verify(value = code) {
    setBusy(true);
    setErr("");
    try {
      await signApi.verifyCode(token, value);
      await onVerified();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That code didn’t work.");
      setCode("");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Frame page={page}>
      <div className="mx-auto mt-6 max-w-md rounded-lg border border-border bg-card p-6 sm:p-8">
        <div className="mb-4 grid h-12 w-12 place-items-center rounded-full bg-secondary text-primary">
          <Mail />
        </div>
        <h1 className="text-lg font-semibold">Hi {page.name.split(" ")[0]}, let’s confirm it’s you</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {sent
            ? `We emailed a 6-digit code to ${page.email_hint}. Enter it below.`
            : `We’ll email a 6-digit code to ${page.email_hint} to open your agreement.`}
        </p>
        {sent ? (
          <div className="mt-5 flex flex-col items-center gap-4">
            <InputOTP
              maxLength={6}
              value={code}
              inputMode="numeric"
              autoFocus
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
            <Button className="w-full" disabled={busy || code.length !== 6} onClick={() => void verify()}>
              {busy && <LoaderCircle className="animate-spin" />}Continue
            </Button>
            <button type="button" className="text-xs text-muted-foreground underline" disabled={busy} onClick={() => void send()}>
              Send a new code
            </button>
          </div>
        ) : (
          <Button className="mt-5 w-full" disabled={busy} onClick={() => void send()}>
            {busy && <LoaderCircle className="animate-spin" />}Email me a code
          </Button>
        )}
        {err && <p role="alert" className="field-error mt-3">{err}</p>}
        <p className="mt-6 text-[11px] text-muted-foreground">
          Didn’t get it? Check your spam folder, or ask Living High to send your link another way.
        </p>
      </div>
    </Frame>
  );
}

function ConsentScreen({ page, onAgree }: { page: SignPage; onAgree: () => Promise<void> }) {
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Frame page={page}>
      <div className="mx-auto mt-6 max-w-md rounded-lg border border-border bg-card p-6 sm:p-8">
        <div className="mb-4 grid h-12 w-12 place-items-center rounded-full bg-secondary text-primary">
          <FileText />
        </div>
        <h1 className="text-lg font-semibold">
          {page.kind === "document" ? `Review and sign: ${page.title}` : page.role === "operator" ? "Complete and sign the agreement" : "Review and sign your agreement"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {page.kind === "document"
            ? `You’re signing as ${page.role_name}. You’ll see the whole document, fill in the boxes marked for you and sign.`
            : page.role === "operator"
              ? "Fill in the agreement details and sign in the Living High section. The tenant gets their link after you sign."
              : "You’ll fill in your details, upload your ID and sign. It takes about 5 minutes."}
        </p>
        <label className="mt-5 flex items-start gap-3 rounded-md border border-border p-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={ok} onChange={(e) => setOk(e.target.checked)} />
          <span>{page.consent_text}</span>
        </label>
        <Button
          className="mt-4 w-full"
          disabled={!ok || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onAgree();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Please try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <LoaderCircle className="animate-spin" />}Continue
        </Button>
      </div>
    </Frame>
  );
}

function DeclineModal({ token, onClose, onDone }: { token: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Decline to sign?" description="Living High will be told. The agreement can’t be signed after this." onClose={onClose}>
      <label className="field">
        Reason (optional)
        <textarea rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Keep signing
        </Button>
        <Button
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await signApi.decline(token, reason);
              onClose();
              await onDone();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Please try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Decline
        </Button>
      </div>
    </Modal>
  );
}

function Redirect({ url }: { url: string }) {
  useEffect(() => {
    const t = setTimeout(() => window.location.assign(url), 4000);
    return () => clearTimeout(t);
  }, [url]);
  return (
    <p className="mt-4 text-center text-sm text-muted-foreground">
      Taking you to the next step…{" "}
      <a className="underline" href={url}>
        Continue now
      </a>
    </p>
  );
}
