/**
 * Contract page, editor-template contracts: the document (edit while draft, view after), PDF preview,
 * approval (Manage → Approval required), variables and suggested edits from recipients.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, Eye, FilePenLine, FileText, Lightbulb, LoaderCircle, LockKeyhole, ShieldCheck, ShieldX, Braces } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { contractApi } from "@/api/contracts";
import { authApi } from "@/api/auth";
import type { Contract } from "@/api/types";

export function DocContractPanel({ c }: { c: Contract }) {
  const [busy, setBusy] = useState("");
  const navigate = useNavigate();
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
  // A sent document is locked; it can be taken back as long as nobody has signed it.
  const canReopen = (c.status === "sent" || c.status === "viewed") && !(c.recipients ?? []).some((r) => r.status === "signed");
  async function reopen() {
    if (!window.confirm("Take this document back to change it? Answers people already gave are kept, but their links stop working until you press Send again.")) return;
    setBusy("reopen");
    try {
      await contractApi.reopen(c.id);
      toast.success("Back to a draft. Change the document, then press Send.");
      void navigate({ to: "/contracts/$id/document", params: { id: c.id } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn’t work.");
    } finally {
      setBusy("");
    }
  }
  async function approve() {
    setBusy("ok");
    try {
      const r = await contractApi.decideApproval(c.id, true);
      if (r.send_problem) toast.error(`Approved, but not sent: ${r.send_problem}`);
      else toast.success(r.status === "draft" ? "Approved — you can send it now." : "Approved and sent.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn’t work.");
    } finally {
      setBusy("");
    }
  }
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
        {canReopen && (
          <Button variant="outline" disabled={Boolean(busy)} onClick={() => void reopen()}>
            {busy === "reopen" ? <LoaderCircle className="animate-spin" /> : <FilePenLine />} Edit &amp; resend
          </Button>
        )}
      </div>

      {c.approval_required && (
        <div className={`notice mt-5 ${c.approval_status === "rejected" ? "!border-destructive/40" : ""}`}>
          {c.approval_status === "approved" ? <ShieldCheck size={16} className="text-green-700" /> : c.approval_status === "rejected" ? <ShieldX size={16} className="text-destructive" /> : <ShieldCheck size={16} />}
          <div className="flex-1">
            {c.approval_status === "approved" && <span>Approved by {c.approval_by}.{draft ? " Ready to send. If the document is changed, it needs approval again." : ""}</span>}
            {c.approval_status === "rejected" && (
              <span>
                Not approved by {c.approval_by}{c.approval_note ? `: “${c.approval_note}”` : ""}. Change the document and request approval again.
              </span>
            )}
            {c.approval_status === "pending" && <span>{c.send_on_approval ? "Waiting for approval. It’s sent by itself as soon as it’s approved." : "Waiting for approval before it can be sent."}</span>}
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
                    <Button size="sm" disabled={Boolean(busy)} onClick={() => void approve()}>
                      {busy === "ok" ? <LoaderCircle className="animate-spin" /> : <Check />} {c.send_on_approval ? "Approve & send" : "Approve"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        const note = window.prompt("Why isn’t it approved? (the sender sees this)");
                        if (note === null) return; // pressed Cancel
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

      <PrivateAnswers c={c} />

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
          {open.length > 0 && !draft && (
            <p className="mb-2 text-xs text-muted-foreground">
              {canReopen ? "To use one: press “Edit & resend”, change the text and send it again." : "Someone has already signed, so the text can’t change any more. To use a suggestion, cancel this contract and send a new one."}
            </p>
          )}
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

/** Answers to masked fields (bank details, ID numbers …): dots for everyone else, readable here. */
function PrivateAnswers({ c }: { c: Contract }) {
  const [list, setList] = useState<Awaited<ReturnType<typeof contractApi.privateAnswers>>>([]);
  const [show, setShow] = useState(false);
  useEffect(() => {
    contractApi.privateAnswers(c.id).then(setList, () => setList([]));
  }, [c.id, c.updated_at]);
  if (!list.length) return null;
  return (
    <div className="mt-5">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <LockKeyhole size={14} /> Private answers
        <button type="button" className="ml-2 text-xs font-normal underline" onClick={() => setShow(!show)}>
          {show ? "Hide" : "Show"}
        </button>
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {list.map((a) => (
          <div key={a.id} className="contents">
            <dt className="text-muted-foreground">
              {a.label}
              {a.who ? ` · ${a.who}` : ""}
            </dt>
            <dd className="break-all">{show ? a.value : "••••••"}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-[11px] text-muted-foreground">Masked in the template: the other people and the PDF only show dots.</p>
    </div>
  );
}
