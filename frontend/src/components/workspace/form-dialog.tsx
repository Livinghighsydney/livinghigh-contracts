/** Create or change a form: which template, who the person on the link is, and who else signs. */
import { useEffect, useMemo, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { documentApi, type TemplateDocument } from "@/api/documents";
import { formApi, type FormLink } from "@/api/forms";
import { templateApi } from "@/api/templates";
import { isAutomatic } from "@/components/editor/variables";
import { Modal } from "./common";
import { usedVariables } from "./new-doc-contract";

export function FormDialog({ form, folderId, onClose, onCreated }: { form?: FormLink; folderId: string | null; onClose: () => void; onCreated?: (f: FormLink) => void }) {
  const templates = templateApi
    .list()
    .filter((t) => t.kind === "document")
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const [name, setName] = useState(form?.name ?? "");
  const [intro, setIntro] = useState(form?.intro ?? "");
  const [templateId, setTemplateId] = useState(form?.template_id ?? "");
  const [doc, setDoc] = useState<TemplateDocument | null>(null);
  const [roleId, setRoleId] = useState(form?.role_id ?? "");
  const [people, setPeople] = useState<Record<string, { name: string; email: string }>>(() => Object.fromEntries((form?.people ?? []).map((p) => [p.role_id, { name: p.name, email: p.email }])));
  const [vars, setVars] = useState<Record<string, string>>(form?.variables ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!templateId) return;
    let alive = true;
    setDoc(null);
    setError("");
    documentApi.get(templateId).then(
      (d) => {
        if (!alive) return;
        setDoc(d);
        const signers = (d.page_settings.roles ?? []).filter((r) => r.kind === "signer").sort((a, b) => a.order - b.order);
        setRoleId((old) => (signers.some((r) => r.id === old) ? old : (signers[0]?.id ?? "")));
      },
      (e: unknown) => alive && setError(e instanceof Error ? e.message : "Couldn’t open the template."),
    );
    return () => {
      alive = false;
    };
  }, [templateId]);

  const roles = useMemo(() => [...(doc?.page_settings.roles ?? [])].sort((a, b) => a.order - b.order), [doc]);
  const custom = useMemo(() => {
    if (!doc) return [];
    const names = new Set((doc.page_settings.variables ?? []).map((v) => v.name));
    for (const n of usedVariables(doc.content as never)) if (!isAutomatic(n, roles)) names.add(n);
    return [...names];
  }, [doc, roles]);
  const others = roles.filter((r) => r.id !== roleId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const data = {
      name: name.trim(),
      intro: intro.trim(),
      template_id: templateId,
      role_id: roleId,
      people: others.map((r) => ({ role_id: r.id, name: people[r.id]?.name.trim() ?? "", email: people[r.id]?.email.trim() ?? "" })).filter((p) => p.email),
      variables: Object.fromEntries(custom.map((n) => [n, (vars[n] ?? "").trim()]).filter(([, v]) => v)) as Record<string, string>,
      folder_id: form ? form.folder_id : folderId,
    };
    try {
      if (form) {
        await formApi.update(form.id, data);
        toast.success("Form saved.");
      } else onCreated?.(await formApi.create(data));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save the form.");
      setBusy(false);
    }
  }

  return (
    <Modal title={form ? "Edit form" : "New form"} description="Anyone with the link fills in and signs their own copy of the template." onClose={() => !busy && onClose()}>
      <form className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto pr-1" onSubmit={(e) => void submit(e)}>
        <label className="field">
          Form name (people see this)
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} placeholder="e.g. Room application" />
        </label>
        <label className="field">
          Text on the first page (optional)
          <textarea rows={2} value={intro} maxLength={2000} onChange={(e) => setIntro(e.target.value)} />
        </label>
        <label className="field">
          Template
          <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
            <option value="">Choose a template…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        {templateId && !doc && !error && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle size={14} className="animate-spin" /> Opening the template…
          </p>
        )}
        {doc && (
          <>
            <label className="field">
              The person who opens the link is
              <select value={roleId} onChange={(e) => setRoleId(e.target.value)} required>
                {roles
                  .filter((r) => r.kind === "signer")
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
              <small>They sign first. Everyone else gets their link after that.</small>
            </label>
            {others.map((r) => {
              const p = people[r.id] ?? { name: "", email: "" };
              const set = (patch: Partial<typeof p>) => setPeople({ ...people, [r.id]: { ...p, ...patch } });
              const fixed = typeof r.assign === "object" && r.assign ? r.assign : null;
              return (
                <div key={r.id} className="grid gap-3 sm:grid-cols-2">
                  <label className="field">
                    {r.name}: name
                    <input value={p.name} onChange={(e) => set({ name: e.target.value })} placeholder={fixed?.name ?? (r.kind === "staff" ? "You" : "")} />
                  </label>
                  <label className="field">
                    {r.name}: email
                    <input type="email" value={p.email} onChange={(e) => set({ email: e.target.value })} placeholder={fixed?.email ?? (r.kind === "staff" ? "Empty = you" : "")} />
                  </label>
                </div>
              );
            })}
            {custom.map((n) => (
              <label key={n} className="field">
                [{n}]
                <input value={vars[n] ?? ""} maxLength={500} onChange={(e) => setVars({ ...vars, [n]: e.target.value })} placeholder="Same text for everyone" />
              </label>
            ))}
          </>
        )}
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !name.trim() || !doc || !roleId}>
            {busy && <LoaderCircle className="animate-spin" />}
            {form ? "Save" : "Create form"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
