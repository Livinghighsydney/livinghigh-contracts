/**
 * Variables panel (PandaDoc): click or drag a variable into the text. Shows what the document uses,
 * the system variables, the people variables for every role, and custom variables with default values.
 */
import { useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { Braces, Plus, Trash2 } from "lucide-react";
import { endBlockDrag, startBlockDrag } from "./block-controls";
import { PERSON_PARTS, SYSTEM_VARIABLES, isAutomatic, usedVariables, type CustomVariable } from "./variables";
import type { Role } from "./fields/fields";

export function VariablesPanel({
  editor,
  roles,
  variables,
  onVariables,
  readOnly,
}: {
  editor: Editor;
  roles: Role[];
  variables: CustomVariable[];
  onVariables: (v: CustomVariable[]) => void;
  readOnly: boolean;
}) {
  const used = useEditorState({ editor, selector: ({ editor: e }) => (e ? [...usedVariables(e.state.doc)] : []) });
  const [name, setName] = useState("");
  const customNames = new Set(variables.map((v) => v.name));
  // Custom = used in the text but not filled automatically, plus the ones added here.
  const custom: CustomVariable[] = [
    ...variables,
    ...used.filter(([n]) => !customNames.has(n) && !isAutomatic(n, roles)).map(([n]) => ({ name: n, value: "" })),
  ];
  const setValue = (n: string, value: string) =>
    onVariables(customNames.has(n) ? variables.map((v) => (v.name === n ? { ...v, value } : v)) : [...variables, { name: n, value }]);
  const count = new Map(used);

  function Chip({ n, hint }: { n: string; hint?: string }) {
    return (
      <button
        type="button"
        className="vp-chip"
        disabled={readOnly}
        draggable={!readOnly}
        onDragStart={(e) => startBlockDrag(e, editor, "variable", [{ type: "variable", attrs: { name: n } }])}
        onDragEnd={() => endBlockDrag(editor)}
        onClick={() => editor.chain().focus().insertVariable(n).run()}
        title={`${hint ? hint + " — " : ""}click to add at the cursor, or drag into the text`}
      >
        <span>[{n}]</span>
        {count.get(n) ? <em>{count.get(n)}×</em> : null}
      </button>
    );
  }

  return (
    <div className="vp">
      <p className="doc-panel-hint">Variables are filled in automatically when the contract is created. Tip: typing [Tenant.FirstName] in the text works too.</p>

      <p className="doc-panel-section">Custom (staff fill these in)</p>
      {custom.length === 0 && <p className="doc-panel-hint">None yet.</p>}
      {custom.map((v) => (
        <div key={v.name} className="vp-custom">
          <Chip n={v.name} />
          <input type="text" value={v.value} disabled={readOnly} placeholder="Default value (optional)" onChange={(e) => setValue(v.name, e.target.value)} aria-label={`${v.name} default value`} />
          {customNames.has(v.name) && !count.get(v.name) && (
            <button type="button" className="fp-x" disabled={readOnly} onClick={() => onVariables(variables.filter((x) => x.name !== v.name))} aria-label="Remove variable" title="Remove">
              <Trash2 size={13} />
            </button>
          )}
        </div>
      ))}
      <form
        className="vp-add"
        onSubmit={(e) => {
          e.preventDefault();
          const n = name.trim().replace(/[[\]]/g, "");
          if (!n || customNames.has(n)) return;
          onVariables([...variables, { name: n, value: "" }]);
          setName("");
        }}
      >
        <Braces size={14} />
        <input type="text" value={name} disabled={readOnly} onChange={(e) => setName(e.target.value)} placeholder="New variable, e.g. Tenant.Outstanding" aria-label="New variable name" />
        <button type="submit" disabled={readOnly || !name.trim()} aria-label="Add variable" title="Add">
          <Plus size={14} />
        </button>
      </form>

      <p className="doc-panel-section">People (from the contract)</p>
      {roles.map((r) => (
        <div key={r.id} className="vp-group" style={{ ["--fc" as string]: r.color }}>
          <span className="vp-role">{r.name}</span>
          <div className="vp-chips">
            {PERSON_PARTS.map((p) => (
              <Chip key={p} n={`${r.name.replace(/\s+/g, "")}.${p}`} />
            ))}
          </div>
        </div>
      ))}

      <p className="doc-panel-section">System</p>
      <div className="vp-chips">
        {SYSTEM_VARIABLES.map((v) => (
          <Chip key={v.name} n={v.name} hint={v.hint} />
        ))}
      </div>
    </div>
  );
}
