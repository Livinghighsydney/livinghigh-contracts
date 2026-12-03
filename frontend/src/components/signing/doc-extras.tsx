/**
 * Extra panels on the signing page for editor templates — what the template's Manage settings allow:
 * attachments to download, download the document, forward a copy (CC), pass my signing on to someone else,
 * suggest an edit and resolve suggestions.
 */
import { useState } from "react";
import { Download, FileText, Forward, Lightbulb, LoaderCircle, Paperclip, UserRoundPen, Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/workspace/common";
import { signApi, type SignPage } from "@/api/sign";

const size = (b: number | null) => (!b ? "" : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export function DocExtras({ token, page, onChanged }: { token: string; page: SignPage; onChanged: () => Promise<void> }) {
  const perm = page.permissions ?? { download: false, documentForwarding: false, signatureForwarding: false, suggestEdits: false, resolveSuggestedEdits: false };
  const [modal, setModal] = useState<null | "forward" | "reassign" | "suggest">(null);
  const canSign = page.stage === "sign";
  const showDownload = perm.download;
  const atts = page.attachments ?? [];
  const sugg = page.suggestions ?? [];
  const actions = showDownload || perm.documentForwarding || (perm.signatureForwarding && canSign) || perm.suggestEdits;
  if (!actions && !atts.length && !sugg.length) return null;

  const openAtt = async (id: string) => {
    try {
      const { url } = await signApi.attachmentUrl(token, id);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t open the file.");
    }
  };

  return (
    <section className="mb-4 rounded-lg border border-border bg-card p-4">
      {actions && (
        <div className="flex flex-wrap gap-2">
          {showDownload && (
            <Button asChild variant="outline" size="sm">
              <a href={signApi.documentPdfUrl(token)} target="_blank" rel="noopener">
                <Download /> {page.signed_copy_ready ? "Download signed copy" : "Download PDF"}
              </a>
            </Button>
          )}
          {perm.documentForwarding && (
            <Button variant="outline" size="sm" onClick={() => setModal("forward")}>
              <Forward /> Forward a copy
            </Button>
          )}
          {perm.signatureForwarding && canSign && (
            <Button variant="outline" size="sm" onClick={() => setModal("reassign")}>
              <UserRoundPen /> Someone else should sign
            </Button>
          )}
          {perm.suggestEdits && page.stage !== "closed" && (
            <Button variant="outline" size="sm" onClick={() => setModal("suggest")}>
              <Lightbulb /> Suggest an edit
            </Button>
          )}
        </div>
      )}
      {atts.length > 0 && (
        <div className={actions ? "mt-4" : ""}>
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Paperclip size={14} /> Attachments
          </p>
          <ul className="flex flex-col gap-1">
            {atts.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => void openAtt(a.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                  <FileText size={15} className="text-muted-foreground" />
                  <span className="flex-1 truncate">{a.name}</span>
                  <span className="text-xs text-muted-foreground">{size(a.size)}</span>
                  <Download size={14} className="text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {sugg.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <Lightbulb size={14} /> Suggested edits
          </p>
          <ul className="flex flex-col gap-2">
            {sugg.map((s) => (
              <li key={s.id} className={`rounded-md border border-border p-2.5 text-sm ${s.resolved_at ? "opacity-60" : ""}`}>
                {s.quote && <p className="mb-1 border-l-2 border-amber-400 pl-2 text-xs italic text-muted-foreground">“{s.quote}”</p>}
                <p>{s.text}</p>
                <p className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                  {s.by} · {new Date(s.at).toLocaleDateString("en-AU")}
                  {s.resolved_at ? (
                    <span className="flex items-center gap-1 text-green-700">
                      <Check size={11} /> Resolved by {s.resolved_by}
                    </span>
                  ) : (
                    perm.resolveSuggestedEdits && (
                      <button
                        type="button"
                        className="underline"
                        onClick={async () => {
                          try {
                            await signApi.resolve(token, s.id);
                            await onChanged();
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : "Couldn’t resolve it.");
                          }
                        }}
                      >
                        Mark resolved
                      </button>
                    )
                  )}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {modal === "forward" && (
        <PersonModal
          title="Forward a copy"
          description="They’ll get their own link to view the document (they can’t sign or change anything) and the signed copy at the end."
          button="Forward"
          onClose={() => setModal(null)}
          onSubmit={async (name, email) => {
            await signApi.forward(token, name, email);
            toast.success(`Sent to ${email}.`);
            await onChanged();
          }}
        />
      )}
      {modal === "reassign" && (
        <PersonModal
          title="Someone else should sign"
          description="Your part (filling in and signing) moves to this person. Your link stops working and anything you filled in is cleared."
          button="Pass it on"
          withReason
          onClose={() => setModal(null)}
          onSubmit={async (name, email, reason) => {
            await signApi.reassign(token, name, email, reason);
            toast.success(`Passed on to ${email}.`);
            window.location.reload();
          }}
        />
      )}
      {modal === "suggest" && <SuggestModal token={token} onClose={() => setModal(null)} onDone={onChanged} />}
    </section>
  );
}

function PersonModal({
  title,
  description,
  button,
  withReason,
  onClose,
  onSubmit,
}: {
  title: string;
  description: string;
  button: string;
  withReason?: boolean;
  onClose: () => void;
  onSubmit: (name: string, email: string, reason: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} description={description} onClose={() => !busy && onClose()}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await onSubmit(name.trim(), email.trim(), reason.trim());
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "That didn’t work.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={255} />
        </label>
        <label className="field">
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} />
        </label>
        {withReason && (
          <label className="field">
            Reason (optional)
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <LoaderCircle className="animate-spin" />} {button}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SuggestModal({ token, onClose, onDone }: { token: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [quote, setQuote] = useState(() => (typeof window !== "undefined" ? (window.getSelection()?.toString() ?? "").slice(0, 500) : ""));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Suggest an edit" description="Living High sees your suggestion. If they change the document, you get a new link — so wait with signing if it matters to you." onClose={() => !busy && onClose()}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await signApi.suggest(token, text.trim(), quote.trim());
            toast.success("Suggestion sent.");
            await onDone();
            onClose();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "That didn’t work.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          Which part? (optional — select text on the page first, or paste it)
          <input value={quote} onChange={(e) => setQuote(e.target.value)} maxLength={500} />
        </label>
        <label className="field">
          Your suggestion
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} required maxLength={2000} />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !text.trim()}>
            {busy && <LoaderCircle className="animate-spin" />} Send suggestion
          </Button>
        </div>
      </form>
    </Modal>
  );
}
