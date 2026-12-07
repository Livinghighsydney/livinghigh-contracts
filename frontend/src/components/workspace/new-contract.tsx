import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Check,
  ArrowRight,
  ArrowLeft,
  FileText,
  UserRound,
  Send,
  Save,
  AlertCircle,
  LoaderCircle,
  ListChecks,
  Plus,
  Trash2,
  Eye,
  Building2,
  PenLine,
} from "lucide-react";
import {
  ContractSummary,
  contractForm,
  defaultAnswers,
  detailLabels,
  validateAnswers,
  settingsOf,
  type Answers,
  type TickGroup,
} from "./field-settings";
import { Button } from "@/components/ui/button";
import { PageHeader, Status, Empty, UnsavedWarning } from "./common";
import { PdfPreview } from "./pdf-preview";
import { templateApi } from "@/api/templates";
import { contractApi, SendError, type PersonIn } from "@/api/contracts";
import { authApi } from "@/api/auth";
import type { Contract, DataKey, TemplateField } from "@/api/types";
import { useResourceVersion } from "@/api/store";
import { fieldValue, validateDetails } from "@/lib/contracts";
import { toast } from "sonner";
import { NewDocContract } from "./new-doc-contract";
import { TemplatePicker } from "./template-picker";
import { hasModule } from "@/api/modules";
import { useFeature } from "@/api/features";
import { FeaturesButton, InDev } from "./feature-switches";
type Details = Omit<
  Contract,
  | "id" | "status" | "template_key" | "created_by" | "created_at" | "updated_at" | "engine" | "reference" | "completed_at" | "recipients"
  | "kind" | "title" | "template_id" | "approval_status" | "approval_required" | "approval_by" | "approval_note" | "suggestions" | "variables" | "sent_at" | "send_on_approval"
>;
type Person = { name: string; email: string };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const initial: Details = {
  tenant_name: "",
  tenant_email: "",
  property_address: "",
  room_number: "",
  weekly_rent: 0,
  bond_amount: 0,
  start_date: "",
  end_date: "",
};
export function NewContract({ duplicateId }: { duplicateId?: string }) {
  useResourceVersion();
  const has = useFeature();
  const navigate = useNavigate();
  const original = duplicateId ? contractApi.get(duplicateId) : undefined;
  const [step, setStep] = useState(original ? 2 : 1);
  const [key, setKey] = useState(original?.template_key ?? "");
  const [details, setDetails] = useState<Details>(
    original
      ? {
          tenant_name: original.tenant_name,
          tenant_email: original.tenant_email,
          property_address: original.property_address,
          room_number: original.room_number ?? "",
          weekly_rent: original.weekly_rent,
          bond_amount: original.bond_amount,
          start_date: original.start_date,
          end_date: original.end_date ?? "",
          custom_values: original.custom_values ?? {},
        }
      : initial,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [subject, setSubject] = useState("Your agreement from Living High");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  // Own signing: Operator (Living High manager, default = me) signs first, then the tenant(s). Viewers = CC.
  const [operator, setOperator] = useState<Person>({ name: authApi.staffName(), email: authApi.staffEmail() });
  const [moreTenants, setMoreTenants] = useState<Person[]>(
    original?.recipients?.filter((r) => r.role === "tenant" && r.slot > 1).map((r) => ({ name: r.name, email: r.email })) ?? [],
  );
  const [viewers, setViewers] = useState<Person[]>(
    original?.recipients?.filter((r) => r.role === "viewer").map((r) => ({ name: r.name, email: r.email })) ?? [],
  );
  // Always work from the latest version of the templates (they may have just been edited).
  useEffect(() => {
    void templateApi.refresh();
  }, []);
  const templates = templateApi
    .list()
    .filter((t) => t.status === "ready")
    .filter((t) => (t.kind === "document" ? hasModule("editor_sending") : t.engine !== "own" || hasModule("own_signing")));
  const template = templateApi.get(key);
  const allFields = template?.fields ?? [];
  // The form mirrors the template: its fields, its labels, in document order.
  const items = contractForm(allFields);
  const labels = detailLabels(allFields);
  const used = new Set(items.flatMap((i) => (i.kind === "detail" ? [i.key] : [])));
  const blanks = allFields.filter((f) => f.dataKey && !fieldValue(f, details));
  const own = template?.engine === "own";
  const iAmOperator = own && operator.email.trim().toLowerCase() === authApi.staffEmail().toLowerCase();
  const people = (): PersonIn[] =>
    own
      ? [
          { role: "operator", ...operator },
          { role: "tenant", name: details.tenant_name, email: details.tenant_email },
          ...moreTenants.map((t) => ({ role: "tenant" as const, ...t })),
          ...viewers.map((v) => ({ role: "viewer" as const, ...v })),
        ]
      : [];
  // Pre-selected options from the template editor, unless staff changed them.
  const answers: Answers = { ...defaultAnswers(allFields), ...(details.custom_values ?? {}) };
  const setAnswer = (id: string, value: string | string[]) => {
    setDetails({ ...details, custom_values: { ...answers, [id]: value } });
    if (errors[`custom:${id}`]) setErrors({ ...errors, [`custom:${id}`]: "" });
  };
  const set = (name: Exclude<keyof Details, "custom_values">, value: string) =>
    setDetails({
      ...details,
      [name]: name === "weekly_rent" || name === "bond_amount" ? Number(value) : value,
    });
  async function submit(status: "draft" | "sent", signNow = false) {
    if (!template || busy) return;
    setBusy(true);
    try {
      const c = await contractApi.create(
        { ...details, custom_values: answers, template_key: key, status },
        { subject: subject || "Your agreement from Living High", message },
        people(),
      );
      setSaved(true);
      if (own && status === "sent") {
        if (signNow) {
          const { path } = await contractApi.signNow(c.id);
          window.location.assign(path);
          return;
        }
        toast.success(
          iAmOperator
            ? "Contract sent. Open it and click “Fill in & sign now” — the tenant gets their link after you sign."
            : `Contract sent. ${operator.name} fills in the details and signs first, then the tenant gets their link.`,
        );
        void navigate({ to: "/contracts/$id", params: { id: c.id } });
        return;
      }
      toast.success(
        status === "sent"
          ? c.status === "queued"
            ? "Documenso is busy. The contract is queued and will be sent automatically in a few minutes."
            : `Contract sent. ${details.tenant_email} will receive the signing link by email.`
          : "Draft saved.",
      );
      void navigate({ to: "/contracts/$id", params: { id: c.id } });
    } catch (e) {
      if (e instanceof SendError) {
        // The contract was saved; open it so staff can resend instead of creating a duplicate.
        setSaved(true);
        toast.error(e.message);
        void navigate({ to: "/contracts/$id", params: { id: e.contractId } });
        return;
      }
      toast.error(
        e instanceof Error ? e.message : "Could not save the contract. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  function next() {
    if (step === 2) {
      // Own signing: blanks are fine — the Operator can finish the details in their link.
      const custom = own
        ? {}
        : Object.fromEntries(
            Object.entries(validateAnswers(allFields, answers)).map(([k, v]) => [`custom:${k}`, v]),
          );
      const e: Record<string, string> = { ...validateDetails(details, used, labels), ...custom };
      if (own) {
        if (!operator.name.trim()) e["operator_name"] = "Enter the operator’s name.";
        if (!EMAIL.test(operator.email.trim())) e["operator_email"] = "Enter the operator’s email.";
        const all = [...moreTenants.map((t, i) => ["tenant", i, t] as const), ...viewers.map((v, i) => ["viewer", i, v] as const)];
        for (const [role, i, x] of all) {
          if (!x.name.trim()) e[`${role}_${i}_name`] = "Enter a name.";
          if (!EMAIL.test(x.email.trim())) e[`${role}_${i}_email`] = "Enter a valid email.";
        }
        const tenantEmails = [details.tenant_email, ...moreTenants.map((t) => t.email)].map((x) => x.trim().toLowerCase());
        if (new Set(tenantEmails).size !== tenantEmails.length) e["tenant_0_email"] = "Each tenant needs their own email address.";
      }
      setErrors(e);
      if (Object.keys(e).length) return;
    }
    setStep(step + 1);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const DETAIL_INPUT: Record<string, { type: string; optional?: boolean; placeholder?: string }> = {
    property_address: { type: "text", placeholder: "Street address, suburb and postcode" },
    room_number: { type: "text", optional: true, placeholder: "e.g. 02" },
    weekly_rent: { type: "number", placeholder: "0.00" },
    bond_amount: { type: "number", placeholder: "0.00" },
    start_date: { type: "date" },
    end_date: { type: "date", optional: true },
  };
  const field = (
    label: string,
    name: Exclude<keyof Details, "custom_values">,
    type = "text",
    optional = false,
    placeholder?: string,
    hint?: string,
  ) => (
    <label key={name} className={`field ${name === "property_address" ? "full" : ""}`}>
      {label}
      {(optional || hint) && <small>{optional ? "Optional" : hint}</small>}
      <input
        aria-label={label}
        type={type}
        value={
          (name === "weekly_rent" || name === "bond_amount") && details[name] === 0
            ? ""
            : (details[name] ?? "")
        }
        {...(type === "number" ? { min: 0.01, step: 0.01 } : {})}
        onChange={(e) => {
          set(name, e.target.value);
          if (errors[name]) setErrors({ ...errors, [name]: "" });
        }}
        aria-invalid={Boolean(errors[name])}
        aria-describedby={errors[name] ? `${name}-error` : undefined}
        placeholder={placeholder}
      />
      {errors[name] && (
        <span id={`${name}-error`} className="field-error">
          {errors[name]}
        </span>
      )}
    </label>
  );
  const detailInput = (key: DataKey, label: string) => {
    const spec = DETAIL_INPUT[key] ?? { type: "text" };
    return field(label, key as Exclude<keyof Details, "custom_values">, spec.type, spec.optional, spec.placeholder);
  };
  const groupInput = (g: TickGroup) => {
    const v = answers[g.key];
    const err = errors[`custom:${g.key}`];
    const picked = Array.isArray(v) ? v : [];
    return (
      <div key={g.key} className={`field ${g.options.length > 3 ? "full" : ""}`}>
        <span>
          {g.question}
          {(g.mode === "any" || !g.required) && <small> Optional</small>}
        </span>
        <div role={g.mode === "one" ? "radiogroup" : "group"} aria-label={g.question} className="flex flex-wrap gap-4 mt-1">
          {g.options.map((o) =>
            g.mode === "one" ? (
              <label key={o} className="flex items-center gap-2 text-sm font-normal whitespace-nowrap">
                <input type="radio" name={g.key} checked={v === o} onChange={() => setAnswer(g.key, o)} />
                {o}
              </label>
            ) : (
              <label key={o} className="flex items-center gap-2 text-sm font-normal whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={picked.includes(o)}
                  onChange={(e) => setAnswer(g.key, e.target.checked ? [...picked, o] : picked.filter((x) => x !== o))}
                />
                {o}
              </label>
            ),
          )}
        </div>
        {err && <span className="field-error">{err}</span>}
      </div>
    );
  };
  const staffInput = (f: TemplateField) => {
    const st = settingsOf(f);
    const opts = (st.options ?? []).filter(Boolean);
    const v = answers[f.id];
    const err = errors[`custom:${f.id}`];
    const optional = f.type === "CHECKBOX" || st.required === false;
    const picked = Array.isArray(v) ? v : [];
    return (
      <div key={f.id} className={`field ${f.type === "CHECKBOX" || opts.length > 3 ? "full" : ""}`}>
        <span>
          {f.label}
          {optional && <small> Optional</small>}
        </span>
        {f.type === "RADIO" && (
          <div role="radiogroup" aria-label={f.label} className="flex flex-wrap gap-4 mt-1">
            {opts.map((o) => (
              <label key={o} className="flex items-center gap-2 text-sm font-normal whitespace-nowrap">
                <input type="radio" name={`custom-${f.id}`} checked={v === o} onChange={() => setAnswer(f.id, o)} />
                {o}
              </label>
            ))}
          </div>
        )}
        {f.type === "CHECKBOX" && (
          <div className="flex flex-wrap gap-4 mt-1">
            {opts.map((o) => (
              <label key={o} className="flex items-center gap-2 text-sm font-normal whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={picked.includes(o)}
                  onChange={(e) => setAnswer(f.id, e.target.checked ? [...picked, o] : picked.filter((x) => x !== o))}
                />
                {o}
              </label>
            ))}
          </div>
        )}
        {f.type === "DROPDOWN" && (
          <select aria-label={f.label} value={typeof v === "string" ? v : ""} onChange={(e) => setAnswer(f.id, e.target.value)}>
            <option value="">{st.placeholder || "Choose…"}</option>
            {opts.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        )}
        {f.type === "TEXT" && f.dateInput && (
          <input
            aria-label={f.label}
            type="date"
            // stored as dd/mm/yyyy (how it prints); the picker needs yyyy-mm-dd
            value={typeof v === "string" ? v.split("/").reverse().join("-") : ""}
            onChange={(e) => setAnswer(f.id, e.target.value ? e.target.value.split("-").reverse().join("/") : "")}
          />
        )}
        {((f.type === "TEXT" && !f.dateInput) || f.type === "NUMBER") && (
          <input
            aria-label={f.label}
            type={f.type === "NUMBER" ? "number" : "text"}
            value={typeof v === "string" ? v : ""}
            placeholder={st.placeholder ?? undefined}
            {...(f.type === "NUMBER" && st.minValue != null ? { min: st.minValue } : {})}
            {...(f.type === "NUMBER" && st.maxValue != null ? { max: st.maxValue } : {})}
            {...(f.type === "TEXT" && st.characterLimit ? { maxLength: st.characterLimit } : {})}
            onChange={(e) => setAnswer(f.id, e.target.value)}
          />
        )}
        {err && <span className="field-error">{err}</span>}
      </div>
    );
  };
  return (
    <main className="page">
      <UnsavedWarning dirty={!saved && (Boolean(key) || Boolean(details.tenant_name))} />
      <div className="flex justify-end -mb-2">
        <FeaturesButton first={["New contract"]} />
      </div>
      <PageHeader
        title={original ? "Duplicate contract" : "New contract"}
        eyebrow="A new beginning"
        subtitle={
          step === 1
            ? "Choose an agreement to get started."
            : step === 2
              ? "A few details, then you’re ready to send."
              : "One final check before it goes to your tenant."
        }
      />
      <div className="stepper" aria-label="Contract progress">
        {["Choose template", own ? "Details & people" : "Tenant details", "Review & send"].map((s, i) => (
          <div key={s} className="contents">
            {i > 0 && <div className="step-line" />}
            <div
              className={`step ${step >= i + 1 ? "active" : ""}`}
              aria-current={step === i + 1 ? "step" : undefined}
            >
              <span className="step-number">{step > i + 1 ? <Check size={12} /> : i + 1}</span>
              {s}
            </div>
          </div>
        ))}
      </div>
      {step === 1 && (
        <>
          <TemplatePicker templates={templates} selected={key} onSelect={setKey} onContinue={next} />
          {!templates.length && (
            <Empty
              title="No ready templates"
              description="Set up a template with a signature box first."
            >
              <Button onClick={() => void navigate({ to: "/templates" })}>Go to templates</Button>
            </Empty>
          )}
        </>
      )}
      {step >= 2 && template?.kind === "document" && <NewDocContract template={template} onBack={() => setStep(1)} />}
      {step === 2 && template?.kind !== "document" && (
        <div className="form-layout">
          <div className="notice">
            <FileText size={16} />
            {template?.name ?? "Choose a ready template before sending."}
          </div>
          {own && (
            <div className="form-group">
              <h2>
                <Building2 size={17} />
                Operator (Living High)
              </h2>
              <p className="text-[11px] text-muted-foreground -mt-2 mb-4">
                Fills in the agreement details and signs first. Then the tenant gets their link.
              </p>
              <div className="form-grid">
                <PersonInputs
                  value={operator}
                  onChange={setOperator}
                  errors={{ name: errors["operator_name"], email: errors["operator_email"] }}
                />
              </div>
            </div>
          )}
          <div className="form-group">
            <h2>
              <UserRound size={17} />
              {own ? "Tenant 1" : "Tenant"}
            </h2>
            <div className="form-grid">
              {field("Full name", "tenant_name", "text", false, "e.g. Sophie Williams", "Needed to send the signing link")}
              {field("Email address", "tenant_email", "email", false, "e.g. sophie@email.com", "The signing link is sent here")}
            </div>
            {own &&
              moreTenants.map((t, i) => (
                <div key={i} className="mt-5">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold">Tenant {i + 2}</p>
                    <Button variant="ghost" size="sm" onClick={() => setMoreTenants(moreTenants.filter((_, j) => j !== i))}>
                      <Trash2 /> Remove
                    </Button>
                  </div>
                  <div className="form-grid">
                    <PersonInputs
                      value={t}
                      onChange={(v) => setMoreTenants(moreTenants.map((x, j) => (j === i ? v : x)))}
                      errors={{ name: errors[`tenant_${i}_name`], email: errors[`tenant_${i}_email`] }}
                    />
                  </div>
                </div>
              ))}
            {own && (
              <Button variant="outline" size="sm" className="mt-4" disabled={!has("contract.more_tenants")} onClick={() => setMoreTenants([...moreTenants, { name: "", email: "" }])}>
                <Plus /> Add another tenant {!has("contract.more_tenants") && <InDev />}
              </Button>
            )}
            {own && errors["tenant_0_email"] && <p className="field-error mt-2">{errors["tenant_0_email"]}</p>}
          </div>
          {own && (
            <div className="form-group">
              <h2>
                <Eye size={17} />
                Viewers (CC) <small className="font-normal text-muted-foreground">Optional</small>
              </h2>
              <p className="text-[11px] text-muted-foreground -mt-2 mb-4">
                e.g. someone from the tenant’s university. They can see the agreement and get the signed copy, but
                can’t change or sign anything.
              </p>
              {viewers.map((v, i) => (
                <div key={i} className="mb-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-sm font-semibold">Viewer {i + 1}</p>
                    <Button variant="ghost" size="sm" onClick={() => setViewers(viewers.filter((_, j) => j !== i))}>
                      <Trash2 /> Remove
                    </Button>
                  </div>
                  <div className="form-grid">
                    <PersonInputs
                      value={v}
                      onChange={(x) => setViewers(viewers.map((y, j) => (j === i ? x : y)))}
                      errors={{ name: errors[`viewer_${i}_name`], email: errors[`viewer_${i}_email`] }}
                    />
                  </div>
                </div>
              ))}
              <Button variant="outline" size="sm" disabled={!has("contract.cc")} onClick={() => setViewers([...viewers, { name: "", email: "" }])}>
                <Plus /> Add viewer {!has("contract.cc") && <InDev />}
              </Button>
            </div>
          )}
          {items.length > 0 && (
            <div className="form-group">
              <h2>
                <ListChecks size={17} />
                {template?.name ? `${template.name} details` : "Agreement details"}
              </h2>
              <p className="text-[11px] text-muted-foreground -mt-2 mb-4">
                {own
                  ? "In the same order as on the agreement. Fill in what you know — the Operator can complete or change these before signing. The tenant can see them but can’t change them."
                  : "In the same order as on the agreement. Printed on it before sending — the tenant can see these but can’t change them."}
              </p>
              <div className="form-grid">
                {items.map((item) =>
                  item.kind === "detail"
                    ? detailInput(item.key, item.label)
                    : item.kind === "group"
                      ? groupInput(item.group)
                      : staffInput(item.field),
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {step === 3 && template && template.kind !== "document" && (
        <div className="review-grid">
          <PdfPreview template={template} contract={{ ...details, custom_values: answers }} />
          <div>
            <h2 className="section-title">Agreement summary</h2>
            <ContractSummary
              fields={template.fields}
              contract={{ ...details, custom_values: answers }}
              templateName={template.name}
            />
            {blanks.length > 0 && (
              <div className="notice warning mt-6">
                <AlertCircle size={18} />
                <div>
                  Some boxes are blank: {blanks.map((f) => f.label).join(", ")}. Add these details
                  before sending.
                </div>
              </div>
            )}
            <div className="summary-band">
              <h2 className="section-title mb-5">Email to your tenant {!has("contract.email") && <InDev />}</h2>
              <label className="field mb-4">
                Subject <small>Optional</small>
                <input value={subject} disabled={!has("contract.email")} onChange={(e) => setSubject(e.target.value)} />
              </label>
              <label className="field">
                Personal message <small>Optional</small>
                <textarea
                  disabled={!has("contract.email")}
                  rows={4}
                  placeholder="Hi Sophie, here’s your agreement. We’re looking forward to welcoming you."
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </label>
            </div>
            <div className="flex flex-col gap-3 mt-6">
              {own && (
                <div className="rounded-md border border-border p-3 text-xs">
                  <p className="font-semibold mb-1">Signing order</p>
                  <ol className="list-decimal pl-4 text-muted-foreground space-y-0.5">
                    <li>{operator.name || "Operator"} (Living High) — completes details and signs</li>
                    <li>
                      {[details.tenant_name || "Tenant", ...moreTenants.map((t) => t.name || "Tenant")].join(", ")} — fill
                      in their part, upload ID and sign
                    </li>
                  </ol>
                  {viewers.length > 0 && (
                    <p className="mt-1 text-muted-foreground">Viewers: {viewers.map((v) => v.name).join(", ")}</p>
                  )}
                </div>
              )}
              {own && iAmOperator && (
                <Button disabled={busy || !has("contract.sign_now")} onClick={() => void submit("sent", true)} className="h-auto min-h-10">
                  {busy ? <LoaderCircle className="animate-spin" /> : <PenLine />}Send &amp; fill in / sign now {!has("contract.sign_now") && <InDev />}
                </Button>
              )}
              <Button
                variant={own && iAmOperator ? "outline" : "default"}
                disabled={busy || blanks.length > 0}
                onClick={() => void submit("sent")}
                className="h-auto min-h-10 whitespace-normal break-all"
              >
                {busy ? <LoaderCircle className="animate-spin" /> : <Send />}
                {own ? (iAmOperator ? "Send — I’ll sign later" : `Send to ${operator.email}`) : <>Send to {details.tenant_email}</>}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => void submit("draft")}>
                <Save />
                Save as draft
              </Button>
              <small className="text-muted-foreground text-[10px] text-center">
                Sent from Living High’s email with a personal signing link
              </small>
            </div>
          </div>
        </div>
      )}
      {!(step >= 2 && template?.kind === "document") && (
      <div className="form-actions">
        <Button
          variant="outline"
          onClick={() => {
            if (step > 1) setStep(step - 1);
            else if (!key || window.confirm("Leave this contract? Your changes won’t be saved."))
              void navigate({ to: "/" });
          }}
        >
          <ArrowLeft />
          {step === 1 ? "Cancel" : "Back"}
        </Button>
        {step < 3 && (
          <Button disabled={!key || busy} onClick={next}>
            Continue
            <ArrowRight />
          </Button>
        )}
      </div>
      )}
    </main>
  );
}

function PersonInputs({
  value,
  onChange,
  errors,
}: {
  value: Person;
  onChange: (v: Person) => void;
  errors: { name?: string | undefined; email?: string | undefined };
}) {
  return (
    <>
      <label className="field">
        Full name
        <input value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} aria-invalid={Boolean(errors.name)} />
        {errors.name && <span className="field-error">{errors.name}</span>}
      </label>
      <label className="field">
        Email address
        <input
          type="email"
          value={value.email}
          onChange={(e) => onChange({ ...value, email: e.target.value })}
          aria-invalid={Boolean(errors.email)}
        />
        {errors.email && <span className="field-error">{errors.email}</span>}
      </label>
    </>
  );
}
