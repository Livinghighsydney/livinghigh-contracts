/**
 * Contract page, editor-template contracts: the document (edit while draft, view after), PDF preview,
 * approval (Manage → Approval required), variables and suggested edits from recipients.
 */
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Eye, FilePenLine, FileText, Lightbulb, LoaderCircle, ShieldCheck, ShieldX, Braces } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { contractApi } from "@/api/contracts";
import { authApi } from "@/api/auth";
import type { Contract } from "@/api/types";

export function DocContractPanel({ c }: { c: Contract }) {
  const [busy, setBusy] = useState("");
  const draft = c.status === "draft";
  const needsApproval = Boolean(c.approval_required) && c.approval_status !== "approved";
  const canApprove = authApi.canManageTemplates();
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn’t work.");
    } finally {
      setBusy("");
    }
  };
  const open = (c.suggestions ?? []).filter((s) => !s.resolved_at);
  return (
    <section className="detail-block">
      <h2 className="section-title">Document</h2>
      <div className="flex items-start gap-3">
        <FileText size={18} className="mt-0.5 text-muted-foreground" />
        <div className="min-w-0">
          <p className="font-semibold">{c.title}</p>
          <p className="text-xs text-muted-foreground">Editor template · {c.reference}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3 mt-5">
        <Button variant={draft ? "default" : "outline"} asChild>
          <Link to="/contracts/$id/document" params={{ id: c.id }}>
            {draft ? <FilePenLine /> : <Eye />} {draft ? "Review & edit document" : "View document"}
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <a href={contractApi.previewUrl(c.id)} target="_blank" rel="noopener">
            <FileText /> Preview PDF
          </a>
        </Button>
      </div>

      {c.approval_required && (
        <div className={`notice mt-5 ${c.approval_status === "rejected" ? "!border-destructive/40" : ""}`}>
          {c.approval_status === "approved" ? <ShieldCheck size={16} className="text-green-700" /> : c.approval_status === "rejected" ? <ShieldX size={16} className="text-destructive" /> : <ShieldCheck size={16} />}
          <div className="flex-1">
            {c.approval_status === "approved" && <span>Approved by {c.approval_by}. Ready to send.</span>}
            {c.approval_status === "rejected" && (
              <span>
                Not approved by {c.approval_by}{c.approval_note ? `: “${c.approval_note}”` : ""}. Change the document and request approval again.
              </span>
            )}
            {c.approval_status === "pending" && <span>Waiting for approval before it can be sent.</span>}
            {!c.approval_status && <span>This template needs approval before it’s sent.</span>}
            {draft && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(!c.approval_status || c.approval_status === "rejected") && (
                  <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void run("req", () => contractApi.requestApproval(c.id), "Approval requested.")}>
                    {busy === "req" && <LoaderCircle className="animate-spin" />} Request approval
                  </Button>
                )}
                {c.approval_status === "pending" && canApprove && (
                  <>
                    <Button size="sm" disabled={Boolean(busy)} onClick={() => void run("ok", () => contractApi.decideApproval(c.id, true), "Approved — you can send it now.")}>
                      {busy === "ok" ? <LoaderCircle className="animate-spin" /> : <Check />} Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        const note = window.prompt("Why isn’t it approved? (the sender sees this)") ?? "";
                        void run("no", () => contractApi.decideApproval(c.id, false, note), "Marked as not approved.");
                      }}
                    >
                      Reject
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {needsApproval && draft && <p className="mt-2 text-xs text-muted-foreground">“Send” is available once it’s approved.</p>}

      {Object.keys(c.variables ?? {}).length > 0 && (
        <div className="mt-5">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Braces size={14} /> Variables
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            {Object.entries(c.variables ?? {}).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">[{k}]</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {(c.suggestions ?? []).length > 0 && (
        <div className="mt-5">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Lightbulb size={14} /> Suggested edits {open.length > 0 && <span className="rounded-full bg-amber-100 px-2 text-[11px] text-amber-800">{open.length} open</span>}
          </p>
          <ul className="flex flex-col gap-2">
            {(c.suggestions ?? []).map((s) => (
              <li key={s.id} className={`rounded-md border border-border p-3 text-sm ${s.resolved_at ? "opacity-60" : ""}`}>
                {s.quote && <p className="mb-1 border-l-2 border-amber-400 pl-2 text-xs italic text-muted-foreground">“{s.quote}”</p>}
                <p>{s.text}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  {s.by} · {new Date(s.at).toLocaleString("en-AU")}
                  {s.resolved_at ? (
                    <span className="text-green-700">✓ Resolved by {s.resolved_by}</span>
                  ) : (
                    <button type="button" className="underline" onClick={() => void run(`s${s.id}`, () => contractApi.resolveSuggestion(c.id, s.id), "Marked resolved.")}>
                      Mark resolved
                    </button>
                  )}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
