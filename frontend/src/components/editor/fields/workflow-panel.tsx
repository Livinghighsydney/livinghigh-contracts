/**
 * Workflow panel (PandaDoc "Workflow"): signing order, what happens after the last signature,
 * reminders, link expiry and the default email for this template. Stored in page settings.
 */
import { ArrowDown, ArrowUp } from "lucide-react";
import { DEFAULT_WORKFLOW, type Role, type Workflow } from "./fields";

const KIND: Record<Role["kind"], string> = { staff: "Living High staff", signer: "Signer", viewer: "Gets a copy" };

export function WorkflowPanel({
  roles,
  workflow,
  onChange,
  readOnly,
  onManage,
}: {
  roles: Role[];
  workflow: Workflow | undefined;
  onChange: (roles: Role[], wf: Workflow) => void;
  readOnly: boolean;
  onManage: () => void;
}) {
  const wf = { ...DEFAULT_WORKFLOW, ...workflow };
  const set = (patch: Partial<Workflow>) => onChange(roles, { ...wf, ...patch });
  const sorted = [...roles].sort((a, b) => a.order - b.order);
  const swap = (i: number, j: number) => {
    const next = [...sorted];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next.map((r, k) => ({ ...r, order: k + 1 })), wf); // renumber 1, 2, 3 …
  };
  const badUrl = wf.redirectUrl !== "" && !/^https:\/\/[^\s]+\.[^\s]+/.test(wf.redirectUrl);
  return (
    <fieldset disabled={readOnly} className="doc-design">
      <button type="button" className="dz-btn w-full justify-center" onClick={onManage}>
        Manage roles and settings…
      </button>
      <p className="doc-panel-hint">Approval, recipient permissions (forwarding, download, suggest edits, PDF in email) and pre-assigned people.</p>
      <p className="doc-panel-section">Signing order</p>
      <label className="fp-check">
        <input type="checkbox" checked={wf.signingOrder} onChange={(e) => set({ signingOrder: e.target.checked })} /> People sign one after another
      </label>
      <p className="doc-panel-hint">
        {wf.signingOrder
          ? "Each person gets the link when the one before has finished."
          : "Everyone gets the link at the same time — Living High staff too. Each person fills only their own fields; other people’s fields stay greyed out until they have filled them."}
      </p>
      <ol className="wf-order">
        {sorted.map((r, i) => (
          <li key={r.id} style={{ ["--fc" as string]: r.color }}>
            <span className="wf-num">{wf.signingOrder ? i + 1 : "•"}</span>
            <span className="wf-name">
              {r.name}
              <em>{KIND[r.kind]}</em>
            </span>
            <button type="button" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={`Move ${r.name} up`} title="Earlier">
              <ArrowUp size={14} />
            </button>
            <button type="button" disabled={i === sorted.length - 1} onClick={() => swap(i, i + 1)} aria-label={`Move ${r.name} down`} title="Later">
              <ArrowDown size={14} />
            </button>
          </li>
        ))}
      </ol>

      <p className="doc-panel-section">After the last signature</p>
      <label>
        Send people to this page (optional)
        <input type="text" value={wf.redirectUrl} placeholder="https://… e.g. the credit card payment form" onChange={(e) => set({ redirectUrl: e.target.value.trim() })} />
      </label>
      {badUrl && <p className="doc-panel-hint text-destructive">Use a full https:// link.</p>}
      <p className="doc-panel-hint">Everyone always gets the signed PDF by email.</p>

      <p className="doc-panel-section">Reminders and expiry</p>
      <label>
        Remind people who haven’t signed
        <select value={wf.reminderDays} onChange={(e) => set({ reminderDays: Number(e.target.value) })}>
          <option value={0}>Off</option>
          {[1, 2, 3, 5, 7].map((d) => (
            <option key={d} value={d}>
              Every {d} day{d > 1 ? "s" : ""}
            </option>
          ))}
        </select>
      </label>
      <label>
        Signing link expires after (days)
        <input type="number" min={1} max={180} value={wf.expiryDays} onChange={(e) => set({ expiryDays: Math.max(1, Math.min(180, Number(e.target.value) || 30)) })} />
      </label>

      <p className="doc-panel-section">Default email</p>
      <label>
        Subject
        <input type="text" value={wf.emailSubject} placeholder="Please sign: [document name]" onChange={(e) => set({ emailSubject: e.target.value })} />
      </label>
      <label>
        Message
        <textarea rows={4} value={wf.emailMessage} placeholder="Hi, please review and sign this document." onChange={(e) => set({ emailMessage: e.target.value })} />
      </label>
      <p className="doc-panel-hint">Staff can still change the email when sending.</p>
    </fieldset>
  );
}
