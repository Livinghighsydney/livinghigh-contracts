/**
 * Variables (PandaDoc "[Tenant.FirstName]" tokens): an inline chip in the text, replaced with the real
 * value on the signing page and in the PDF (ROADMAP 14.8).
 *  - System:  Document.CreatedDate, Document.Name, Sender.FirstName / LastName / Email / Company
 *  - Person:  <Role>.FirstName / LastName / Email / Phone / Company — from the people on the contract
 *  - Custom:  anything else (Tenant.Outstanding, Occu.Fees …) — staff fill it in on New Contract;
 *             defaults live in page settings `variables`.
 * Typing [Some.Name] turns into a variable automatically (like PandaDoc).
 */
import { InputRule, Node, mergeAttributes } from "@tiptap/react";
import type { Role } from "./fields/fields";

export type CustomVariable = { name: string; value: string };

export const SYSTEM_VARIABLES: { name: string; hint: string }[] = [
  { name: "Document.CreatedDate", hint: "Date the contract is created" },
  { name: "Document.ExpirationDate", hint: "Date the signing link expires" },
  { name: "Document.RefNumber", hint: "Contract reference (LH-…)" },
  { name: "Document.SentDate", hint: "Date it was sent" },
  { name: "Document.SeqNumber", hint: "Running number of contracts" },
  { name: "Document.Value", hint: "Total of the pricing tables" },
  { name: "Document.Name", hint: "Contract name" },
  { name: "Sender.FirstName", hint: "Staff member who sends it" },
  { name: "Sender.LastName", hint: "" },
  { name: "Sender.Email", hint: "" },
  { name: "Sender.Company", hint: "Living High" },
];
export const PERSON_PARTS = ["FirstName", "LastName", "Email", "Phone", "Company"];

/** Variables filled automatically (not asked on New Contract). */
export function isAutomatic(name: string, roles: Role[]) {
  if (SYSTEM_VARIABLES.some((v) => v.name === name)) return true;
  const [who, part] = name.split(".");
  return !!part && PERSON_PARTS.includes(part) && roles.some((r) => r.name.replace(/\s+/g, "") === who);
}

export const VARIABLE_RE = /\[([A-Za-z][\w.\- –]{0,60}?)\]$/;

declare module "@tiptap/react" {
  interface Commands<ReturnType> {
    variable: { insertVariable: (name: string) => ReturnType };
  }
}

export const Variable = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { name: { default: "", parseHTML: (el: HTMLElement) => el.getAttribute("data-variable") ?? "", renderHTML: () => ({}) } };
  },
  parseHTML: () => [{ tag: "span[data-variable]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "span",
    mergeAttributes(HTMLAttributes, { "data-variable": node.attrs["name"], class: "doc-var" }),
    `[${node.attrs["name"]}]`,
  ],
  renderText: ({ node }) => `[${node.attrs["name"]}]`,
  addCommands() {
    return {
      insertVariable:
        (name: string) =>
        ({ chain }) =>
          chain().insertContent({ type: this.name, attrs: { name } }).run(),
    };
  },
  addInputRules() {
    return [
      new InputRule({
        find: VARIABLE_RE,
        handler: ({ range, match, chain }) => {
          chain().deleteRange(range).insertContent({ type: this.name, attrs: { name: match[1]!.trim() } }).run();
        },
      }),
    ];
  },
});

/** Every variable name used in the document. */
export function usedVariables(doc: { descendants: (f: (n: { type: { name: string }; attrs: Record<string, unknown> }) => void) => void }) {
  const out = new Map<string, number>();
  doc.descendants((n) => {
    if (n.type.name === "variable") {
      const name = String(n.attrs["name"] ?? "");
      out.set(name, (out.get(name) ?? 0) + 1);
    }
  });
  return out;
}
