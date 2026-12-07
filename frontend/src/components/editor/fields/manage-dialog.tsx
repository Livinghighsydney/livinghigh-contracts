/**
 * "Manage" (PandaDoc's roles & settings window): the roles with who is pre-assigned, plus
 * Set signing order · Approval required · Redirect after completion · Recipient permissions
 * (document forwarding, signature forwarding, suggest edits, resolve suggested edits, download, attach a PDF to email).
 * Stored in page settings (roles + workflow); the sending step (14.8) acts on them.
 */
import { ArrowDown, ArrowUp } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { hasFeature } from "@/api/features";
import { InDev } from "@/components/workspace/feature-switches";
import { DEFAULT_WORKFLOW, type Role, type RoleAssign, type Workflow } from "./fields";

function Toggle({ title, text, checked, onChange, children, feature }: { title: string; text: string; checked: boolean; onChange: (v: boolean) => void; children?: React.ReactNode; feature?: string }) {
  const dev = feature ? !hasFeature(feature) : false; // hidden by the Features switches: greyed out, "In development"
  return (
    <div className={`mg-row ${dev ? "soon" : ""}`}>
      <div className="min-w-0 flex-1">
        <p className="mg-title">
          {title} {dev && <InDev />}
        </p>
        <p className="mg-text">{text}</p>
        {checked && !dev && children}
      </div>
      <Switch checked={checked} disabled={dev} onCheckedChange={onChange} aria-label={title} />
    </div>
  );
}

function assignLabel(a: RoleAssign | undefined) {
  if (!a) return "";
  return a === "sender" ? "sender" : "person";
}

export function ManageDialog({
  open,
  onOpenChange,
  roles,
  workflow,
  onChange,
  readOnly,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  roles: Role[];
  workflow: Workflow | undefined;
  onChange: (roles: Role[], wf: Workflow) => void;
  readOnly: boolean;
}) {
  const wf: Workflow = { ...DEFAULT_WORKFLOW, ...workflow };
  const set = (patch: Partial<Workflow>) => onChange(roles, { ...wf, ...patch });
  const sorted = [...roles].sort((a, b) => a.order - b.order);
  const setRole = (id: string, patch: Partial<Role>) => onChange(roles.map((r) => (r.id === id ? { ...r, ...patch } : r)), wf);
  const swap = (i: number, j: number) => {
    const next = [...sorted];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next.map((r, k) => ({ ...r, order: k + 1 })), wf);
  };
  const badUrl = wf.redirectUrl !== "" && !/^https:\/\/[^\s]+\.[^\s]+/.test(wf.redirectUrl);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-[620px]">
        <DialogHeader>
          <DialogTitle>Manage roles and settings</DialogTitle>
          <DialogDescription>Who takes part, in which order, and what recipients are allowed to do.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={readOnly} className="mg">
          <p className="doc-panel-section">Roles</p>
          <ol className="mg-roles">
            {sorted.map((r, i) => (
              <li key={r.id} style={{ ["--fc" as string]: r.color }}>
                {wf.signingOrder && <span className="wf-num">{i + 1}</span>}
                <span className="mg-dot" />
                <span className="mg-name">{r.name}</span>
                <select
                  value={assignLabel(r.assign)}
                  aria-label={`Who is ${r.name}`}
                  onChange={(e) =>
                    setRole(r.id, { assign: e.target.value === "sender" ? "sender" : e.target.value === "person" ? { email: "", name: "" } : undefined })
                  }
                >
                  <option value="">Chosen when sending</option>
                  <option value="sender">Document sender (staff member)</option>
                  <option value="person">Always the same person…</option>
                </select>
                {wf.signingOrder && (
                  <span className="mg-move">
                    <button type="button" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={`Move ${r.name} up`}>
                      <ArrowUp size={13} />
                    </button>
                    <button type="button" disabled={i === sorted.length - 1} onClick={() => swap(i, i + 1)} aria-label={`Move ${r.name} down`}>
                      <ArrowDown size={13} />
                    </button>
                  </span>
                )}
                {r.assign && r.assign !== "sender" && (
                  <span className="mg-person">
                    <input type="text" placeholder="Name" value={r.assign.name} onChange={(e) => setRole(r.id, { assign: { ...(r.assign as { email: string; name: string }), name: e.target.value } })} />
                    <input type="email" placeholder="email@livinghigh.com.au" value={r.assign.email} onChange={(e) => setRole(r.id, { assign: { ...(r.assign as { email: string; name: string }), email: e.target.value.trim() } })} />
                  </span>
                )}
              </li>
            ))}
          </ol>
          <p className="doc-panel-hint">Add, rename or recolour roles in the Roles panel.</p>

          <Toggle feature="manage.signing_order" title="Set signing order" text="Customize the order in which your recipients will sign this document." checked={wf.signingOrder} onChange={(v) => set({ signingOrder: v })} />
          <Toggle feature="manage.approval" title="Approval required" text="Require document to be approved before it can be sent to recipients." checked={wf.approvalRequired} onChange={(v) => set({ approvalRequired: v })}>
            <label className="mg-sub">
              Approvers (staff emails, comma separated — empty = any Admin or Manager)
              <input
                type="text"
                value={wf.approvers.join(", ")}
                placeholder="manager@livinghigh.com.au"
                onChange={(e) => set({ approvers: e.target.value.split(/[,\s]+/).filter(Boolean) })}
              />
            </label>
          </Toggle>
          <Toggle feature="manage.redirect" title="Redirect after completion" text="Redirect recipients to a specific URL after they complete the document." checked={wf.redirectUrl !== ""} onChange={(v) => set({ redirectUrl: v ? "https://" : "" })}>
            <label className="mg-sub">
              Link
              <input type="text" value={wf.redirectUrl} placeholder="https://…" onChange={(e) => set({ redirectUrl: e.target.value.trim() })} />
            </label>
            {badUrl && <p className="doc-panel-hint text-destructive">Use a full https:// link.</p>}
          </Toggle>

          <p className="doc-panel-section">Recipient permissions</p>
          <Toggle feature="manage.permissions" title="Document forwarding" text="Allows you to forward this document to another recipient. They will be added as a CC." checked={wf.documentForwarding} onChange={(v) => set({ documentForwarding: v })} />
          <Toggle feature="manage.permissions" title="Signature forwarding" text="Allows your recipients to forward this document to others for signing." checked={wf.signatureForwarding} onChange={(v) => set({ signatureForwarding: v })} />
          <Toggle feature="manage.permissions" title="Suggest edits" text="Allows recipients to suggest edits to document." checked={wf.suggestEdits} onChange={(v) => set({ suggestEdits: v, resolveSuggestedEdits: v ? wf.resolveSuggestedEdits : false })} />
          <Toggle feature="manage.permissions" title="Resolve suggested edits" text="Allows recipients to resolve suggested edits in the document." checked={wf.resolveSuggestedEdits} onChange={(v) => set({ resolveSuggestedEdits: v, suggestEdits: v || wf.suggestEdits })} />
          <Toggle feature="manage.permissions" title="Download" text="Allows recipients to download this document." checked={wf.download} onChange={(v) => set({ download: v })} />
          <Toggle feature="manage.permissions" title="Attach a PDF to email" text="When a document is completed, its recipients will get an automated email with an attached PDF copy of the document." checked={wf.attachPdf} onChange={(v) => set({ attachPdf: v })} />
          {!wf.attachPdf && <p className="doc-panel-hint">Recipients then get a link to the signed copy instead — everyone must always receive it.</p>}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}
