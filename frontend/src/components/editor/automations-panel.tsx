/** Automations (PandaDoc): when something happens to a contract made from this template → email these people. */
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { DEFAULT_WORKFLOW, type Automation, type Workflow } from "./fields/fields";

const WHEN: Record<Automation["when"], string> = {
  sent: "The contract is sent",
  viewed: "Someone opens it for the first time",
  completed: "Everyone has signed",
  declined: "Someone declines",
};
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const split = (s: string) => s.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);

export function AutomationsPanel({ workflow, onChange, readOnly }: { workflow: Workflow | undefined; onChange: (wf: Workflow) => void; readOnly: boolean }) {
  const wf = { ...DEFAULT_WORKFLOW, ...workflow };
  const rules = wf.automations ?? [];
  const save = (automations: Automation[]) => onChange({ ...wf, automations });
  const set = (id: string, patch: Partial<Automation>) =>
    save(
      rules.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...patch };
        return next.when === "completed" ? next : { ...next, action: "notify" }; // a signed copy only exists at the end
      }),
    );
  return (
    <fieldset disabled={readOnly} className="doc-design">
      <p className="doc-panel-hint">Works for contracts made after the change. The person who made the contract is emailed anyway (Settings → Your account).</p>
      {rules.map((r, i) => (
        <div key={r.id} className="au-rule">
          <header>
            Automation {i + 1}
            <button type="button" className="dt-btn" aria-label={`Delete automation ${i + 1}`} title="Delete" onClick={() => save(rules.filter((x) => x.id !== r.id))}>
              <Trash2 size={14} />
            </button>
          </header>
          <label>
            When
            <select value={r.when} onChange={(e) => set(r.id, { when: e.target.value as Automation["when"] })}>
              {Object.entries(WHEN).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Do this
            <select value={r.action} onChange={(e) => set(r.id, { action: e.target.value as Automation["action"] })}>
              <option value="notify">Email a short notice</option>
              {r.when === "completed" && <option value="email_copy">Email the signed copy</option>}
            </select>
          </label>
          <Emails key={r.id} value={r.emails} onChange={(emails) => set(r.id, { emails })} />
        </div>
      ))}
      <button
        type="button"
        className="dz-btn w-full justify-center"
        disabled={readOnly || rules.length >= 20}
        onClick={() => save([...rules, { id: "a" + Math.random().toString(36).slice(2, 10), when: "completed", action: "notify", emails: [] }])}
      >
        <Plus size={14} /> Add automation
      </button>
    </fieldset>
  );
}

function Emails({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(", "));
  const wrong = split(text).filter((e) => !EMAIL.test(e));
  return (
    <>
      <label>
        Send to
        <input
          type="text"
          value={text}
          placeholder="name@livinghigh.com.au, …"
          onChange={(e) => {
            setText(e.target.value);
            onChange([...new Set(split(e.target.value).filter((x) => EMAIL.test(x)))].slice(0, 10));
          }}
        />
      </label>
      {wrong.length > 0 ? (
        <p className="doc-panel-hint text-destructive">Not an email address: {wrong.join(", ")}</p>
      ) : (
        value.length === 0 && <p className="doc-panel-hint text-destructive">Add at least one email address, or nothing happens.</p>
      )}
    </>
  );
}
