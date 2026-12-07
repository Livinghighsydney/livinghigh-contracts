/**
 * New Contract for editor templates (ROADMAP 14.8): document name → a person for every role (pre-assigned roles
 * fill themselves) → CC → custom variables → email → "Review & edit document" (draft opens in the editor, like
 * PandaDoc's "Create document") or "Send now". Templates that need approval go to "Request approval" instead.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FileText, LoaderCircle, Plus, Send, ShieldCheck, Trash2, UsersRound, Braces, Mail, FilePenLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { contractApi } from "@/api/contracts";
import { documentApi, type TemplateDocument } from "@/api/documents";
import { authApi } from "@/api/auth";
import type { Template } from "@/api/types";
import type { Role } from "@/components/editor/fields/fields";
import { isAutomatic } from "@/components/editor/variables";
import { useFeature } from "@/api/features";
import { InDev } from "./feature-switches";
import "@/components/editor/document.css";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type Person = { name: string; email: string };

export function usedVariables(node: { type?: string; attrs?: Record<string, unknown>; content?: unknown[] } | undefined, out = new Set<string>()) {
  if (!node) return out;
  if (node.type === "variable" && node.attrs?.["name"]) out.add(String(node.attrs["name"]));
  for (const c of (node.content ?? []) as (typeof node)[]) usedVariables(c, out);
  return out;
}

export function NewDocContract({ template, onBack }: { template: Template; onBack: () => void }) {
  const navigate = useNavigate();
  const has = useFeature();
  const [doc, setDoc] = useState<TemplateDocument | null>(null);
  const [error, setError] = useState("");
  const [title, setTitle] = useState(template.name);
  const [people, setPeople] = useState<Record<string, Person>>({});
  const [viewers, setViewers] = useState<Person[]>([]);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"" | "draft" | "send">("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    documentApi.get(template.id).then(
      (d) => {
        setDoc(d);
        const ps = d.page_settings;
        const init: Record<string, Person> = {};
        for (const r of ps.roles ?? []) {
          if (r.assign === "sender") init[r.id] = { name: authApi.staffName(), email: authApi.staffEmail() };
          else if (r.assign && typeof r.assign === "object") init[r.id] = { name: r.assign.name, email: r.assign.email };
          else if (r.kind === "staff") init[r.id] = { name: authApi.staffName(), email: authApi.staffEmail() };
          else init[r.id] = { name: "", email: "" };
        }
        setPeople(init);
        setVars(Object.fromEntries((ps.variables ?? []).map((v) => [v.name, v.value ?? ""])));
        setSubject(ps.workflow?.emailSubject || `Please sign: ${template.name}`);
        setMessage(ps.workflow?.emailMessage || "");
      },
      (e: unknown) => setError(e instanceof Error ? e.message : "Couldn’t open the template."),
    );
  }, [template.id, template.name]);

  const roles: Role[] = useMemo(() => [...(doc?.page_settings.roles ?? [])].sort((a, b) => a.order - b.order), [doc]);
  const custom = useMemo(() => {
    if (!doc) return [];
    const names = new Set((doc.page_settings.variables ?? []).map((v) => v.name));
    for (const n of usedVariables(doc.content as never)) if (!isAutomatic(n, roles)) names.add(n);
    return [...names];
  }, [doc, roles]);
  const approval = Boolean(doc?.page_settings.workflow?.approvalRequired);
  const signingOrder = doc?.page_settings.workflow?.signingOrder !== false;

  function check(): boolean {
    const e: Record<string, string> = {};
    if (!title.trim()) e["title"] = "Give the document a name.";
    for (const r of roles) {
      const p = people[r.id] ?? { name: "", email: "" };
      if (!p.name.trim()) e[`n:${r.id}`] = "Name needed";
      if (!EMAIL.test(p.email.trim())) e[`e:${r.id}`] = "Valid email needed";
    }
    viewers.forEach((v, i) => {
      if (v.email.trim() && !EMAIL.test(v.email.trim())) e[`v:${i}`] = "Valid email needed";
    });
    setErrors(e);
    if (Object.keys(e).length) toast.error("Some details are missing — they’re marked in red.");
    return !Object.keys(e).length;
  }

  async function create(next: "draft" | "send") {
    if (!check()) return;
    setBusy(next);
    try {
      const r = await contractApi.createDocument({
        template_id: template.id,
        title: title.trim(),
        people: roles.map((role) => ({ role_id: role.id, name: (people[role.id]?.name ?? "").trim(), email: (people[role.id]?.email ?? "").trim() })),
        viewers: viewers.filter((v) => v.email.trim()).map((v) => ({ name: v.name.trim(), email: v.email.trim() })),
        variables: Object.fromEntries(Object.entries(vars).filter(([, v]) => v.trim())),
      });
      if (next === "draft") {
        void navigate({ to: "/contracts/$id/document", params: { id: r.id } });
        return;
      }
      if (r.approval_required) {
        await contractApi.requestApproval(r.id, { subject, message });
        toast.success("Sent for approval. It goes out as soon as it’s approved.");
      } else {
        await contractApi.send(r.id, { subject, message });
        toast.success(signingOrder ? "Sent. The first person in the signing order got their link." : "Sent. Everyone got their link at the same time.");
      }
      void navigate({ to: "/contracts/$id", params: { id: r.id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The contract couldn’t be created.");
    } finally {
      setBusy("");
    }
  }

  if (error) return <div className="notice">{error}</div>;
  if (!doc)
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <LoaderCircle className="animate-spin" size={16} /> Opening template…
      </div>
    );

  const field = (key: string, label: string, value: string, set: (v: string) => void, type = "text", placeholder = "") => (
    <label className="field">
      {label}
      <input type={type} value={value} placeholder={placeholder} onChange={(e) => set(e.target.value)} aria-invalid={Boolean(errors[key])} />
      {errors[key] && <span className="field-error">{errors[key]}</span>}
    </label>
  );

  return (
    <div className="form-layout">
      <div className="notice">
        <FileText size={16} /> {template.name}
        <span className="ml-auto text-xs text-muted-foreground">{template.field_count} fields · editor template</span>
      </div>

      <div className="form-group">
        <h2>
          <FileText size={17} /> Document
        </h2>
        {field("title", "Document name (recipients see this)", title, setTitle)}
      </div>

      <div className="form-group">
        <h2>
          <UsersRound size={17} /> People {signingOrder ? <span className="text-xs font-normal text-muted-foreground">· sign in this order</span> : <span className="text-xs font-normal text-muted-foreground">· everyone gets the link at the same time</span>}
        </h2>
        {roles.map((r, i) => {
          const p = people[r.id] ?? { name: "", email: "" };
          const fixed = r.assign === "sender" ? "Document sender (you)" : r.assign && typeof r.assign === "object" ? "Always this person (set in the template)" : "";
          return (
            <div key={r.id} className="ndc-person" style={{ ["--fc" as string]: r.color }}>
              <p className="ndc-role">
                {signingOrder && <span className="ndc-num">{i + 1}</span>}
                <span className="ndc-dot" /> {r.name}
                <em>{r.kind === "staff" ? "Living High staff" : r.kind === "viewer" ? "Gets a copy" : "Signer"}</em>
                {fixed && <span className="ndc-fixed">{fixed}</span>}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {field(`n:${r.id}`, "Name", p.name, (v) => setPeople({ ...people, [r.id]: { ...p, name: v } }))}
                {field(`e:${r.id}`, "Email", p.email, (v) => setPeople({ ...people, [r.id]: { ...p, email: v } }), "email")}
              </div>
            </div>
          );
        })}
        <p className="text-sm font-medium mt-2">Copy to (CC) — view only, gets the signed copy</p>
        {viewers.map((v, i) => (
          <div key={i} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
            {field(`vn:${i}`, "Name", v.name, (x) => setViewers(viewers.map((y, j) => (j === i ? { ...y, name: x } : y))))}
            {field(`v:${i}`, "Email", v.email, (x) => setViewers(viewers.map((y, j) => (j === i ? { ...y, email: x } : y))), "email")}
            <Button type="button" variant="ghost" size="icon" aria-label="Remove" onClick={() => setViewers(viewers.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" className="self-start" disabled={!has("contract.cc")} onClick={() => setViewers([...viewers, { name: "", email: "" }])}>
          <Plus /> Add CC {!has("contract.cc") && <InDev />}
        </Button>
      </div>

      {custom.length > 0 && (
        <div className="form-group">
          <h2>
            <Braces size={17} /> Variables
          </h2>
          <p className="text-xs text-muted-foreground -mt-2">Filled into the document wherever the [variable] appears. People’s names, emails and dates fill themselves.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {custom.map((n) => (
              <label key={n} className="field">
                [{n}]
                <input value={vars[n] ?? ""} onChange={(e) => setVars({ ...vars, [n]: e.target.value })} />
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="form-group">
        <h2>
          <Mail size={17} /> Email {!has("contract.email") && <InDev />}
        </h2>
        <fieldset disabled={!has("contract.email")} className="contents">
        {field("subject", "Subject", subject, setSubject)}
        <label className="field">
          Message (optional)
          <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Hi, please review and sign this document." />
        </label>
        </fieldset>
      </div>

      {approval && (
        <div className="notice">
          <ShieldCheck size={16} /> This template needs approval before it’s sent — “Send” will ask an approver first.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={onBack} disabled={Boolean(busy)}>
          <ArrowLeft /> Back
        </Button>
        <div className="flex-1" />
        <Button variant="outline" onClick={() => void create("draft")} disabled={Boolean(busy) || !has("contract.review_edit")}>
          {busy === "draft" ? <LoaderCircle className="animate-spin" /> : <FilePenLine />} Review &amp; edit document {!has("contract.review_edit") && <InDev />}
        </Button>
        <Button onClick={() => void create("send")} disabled={Boolean(busy)}>
          {busy === "send" ? <LoaderCircle className="animate-spin" /> : approval ? <ShieldCheck /> : <Send />}
          {approval ? "Request approval" : "Send now"}
        </Button>
      </div>
    </div>
  );
}
