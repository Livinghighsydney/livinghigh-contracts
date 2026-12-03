import { useEffect, useState } from "react";
import {
  Building2,
  Camera,
  Check,
  Copy,
  Eye,
  FileText,
  ImageIcon,
  LoaderCircle,
  Mail,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Modal } from "./common";
import { contractApi, type SignerUpload } from "@/api/contracts";
import type { Contract, Recipient, RecipientRole } from "@/api/types";
import { date, time } from "@/lib/contracts";

const STATUS: Record<Recipient["status"], { label: string; cls: string }> = {
  waiting: { label: "Waiting for their turn", cls: "text-muted-foreground" },
  sent: { label: "Link sent", cls: "text-sent" },
  opened: { label: "Opened", cls: "text-viewed" },
  signed: { label: "Signed", cls: "text-green-700" },
  declined: { label: "Declined", cls: "text-destructive" },
  viewer: { label: "Viewer (CC)", cls: "text-muted-foreground" },
};

export function roleName(r: Pick<Recipient, "role" | "slot"> & { role_name?: string | null | undefined }, tenants = 2) {
  if (r.role_name) return r.role === "operator" ? `${r.role_name} · Living High` : r.role_name;
  if (r.role === "operator") return "Operator · Living High";
  if (r.role === "viewer") return "Viewer (CC)";
  return tenants > 1 ? `Tenant ${r.slot}` : "Tenant";
}

export function PeoplePanel({ contract }: { contract: Contract }) {
  const people = contract.recipients ?? [];
  const open = !["completed", "archived", "cancelled", "rejected"].includes(contract.status);
  const draft = contract.status === "draft";
  const signersLocked = contract.kind === "document" && !draft; // a new signer needs boxes in the document
  const tenants = people.filter((p) => p.role === "tenant").length;
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<Recipient | null>(null);
  const [adding, setAdding] = useState<RecipientRole | null>(null);
  const [linkFor, setLinkFor] = useState<Recipient | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try {
      await fn();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="detail-block">
      <div className="flex items-center justify-between mb-4">
        <h2 className="section-title !mb-0">People on this agreement</h2>
        {open && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Plus /> Add person
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={signersLocked} onClick={() => setAdding("tenant")}>
                <UserRound /> Another tenant
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setAdding("viewer")}>
                <Eye /> Viewer (CC)
              </DropdownMenuItem>
              <DropdownMenuItem disabled={signersLocked} onClick={() => setAdding("operator")}>
                <Building2 /> Another operator
              </DropdownMenuItem>
              {signersLocked && <p className="max-w-56 px-2 py-1.5 text-[11px] text-muted-foreground">To add someone who signs, use “Edit &amp; resend” first.</p>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {people.map((p) => {
          const st = STATUS[p.status];
          const Icon = p.role === "operator" ? Building2 : p.role === "viewer" ? Eye : UserRound;
          return (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted">
                <Icon size={15} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">
                  {p.name} <span className="text-xs font-normal text-muted-foreground">· {roleName(p, tenants)}</span>
                </p>
                <p className="text-xs text-muted-foreground truncate">{p.email}</p>
              </div>
              <div className="text-right">
                <p className={`text-xs font-medium ${st.cls}`}>
                  {p.status === "signed" && <Check size={12} className="inline -mt-0.5" />} {draft && p.role !== "viewer" ? "Not sent yet" : st.label}
                </p>
                {p.signed_at ? (
                  <p className="text-[10px] text-muted-foreground">{date(p.signed_at)} · {time(p.signed_at)}</p>
                ) : p.opened_at ? (
                  <p className="text-[10px] text-muted-foreground">Opened {date(p.opened_at)}</p>
                ) : null}
                {!p.require_code && p.role !== "viewer" && p.status !== "signed" && (
                  <p className="text-[10px] text-muted-foreground">Email code off</p>
                )}
              </div>
              {(open || p.role === "viewer") && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm" aria-label={`Actions for ${p.name}`} disabled={Boolean(busy)}>
                      {busy.endsWith(p.id) ? <LoaderCircle className="animate-spin" /> : <MoreHorizontal />}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {!draft && (
                      <DropdownMenuItem onClick={() => setLinkFor(p)}>
                        <Copy /> Copy link
                      </DropdownMenuItem>
                    )}
                    {!draft && (p.status === "sent" || p.status === "opened" || p.role === "viewer") && (
                      <DropdownMenuItem
                        onClick={() => void run(`resend${p.id}`, () => contractApi.resendTo(contract.id, p.id), `Email sent to ${p.email} again.`)}
                      >
                        <Mail /> Resend email
                      </DropdownMenuItem>
                    )}
                    {p.status !== "signed" && p.status !== "declined" && open && (
                      <DropdownMenuItem onClick={() => setEditing(p)}>
                        <Pencil /> Change name or email
                      </DropdownMenuItem>
                    )}
                    {p.status !== "signed" && open && !(signersLocked && p.role !== "viewer") && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive"
                          onClick={() => {
                            if (window.confirm(`Remove ${p.name} from this agreement?`))
                              void run(`remove${p.id}`, () => contractApi.removePerson(contract.id, p.id), `${p.name} removed.`);
                          }}
                        >
                          <Trash2 /> Remove
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] text-muted-foreground">
        {contract.kind === "document"
          ? "People sign in the order set in the template (or all at once when signing order is off). CC only watch and get the signed copy."
          : "The Operator signs first; then every tenant gets their link. Viewers only watch and get the signed copy."}
      </p>
      {editing && <EditPerson contract={contract} person={editing} onClose={() => setEditing(null)} />}
      {adding && <AddPerson contract={contract} role={adding} onClose={() => setAdding(null)} />}
      {linkFor && <CopyLink contract={contract} person={linkFor} onClose={() => setLinkFor(null)} />}
    </section>
  );
}

function CopyLink({ contract, person, onClose }: { contract: Contract; person: Recipient; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [skip, setSkip] = useState(false);
  const [busy, setBusy] = useState(false);
  const needsCode = person.require_code && person.role !== "viewer";
  async function get(skipCode: boolean) {
    setBusy(true);
    try {
      const r = await contractApi.copyLink(contract.id, person.id, skipCode);
      setUrl(r.url);
      await navigator.clipboard.writeText(r.url).catch(() => undefined);
      toast.success("Link copied. Paste it into WhatsApp, SMS or an email.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The link couldn’t be created.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={`Link for ${person.name}`} description="Personal to this person — send it only to them. Every copy is recorded in the audit log." onClose={onClose}>
      {needsCode && !url && (
        <label className="flex items-start gap-3 rounded-md border border-border p-3 text-xs">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
          <span>
            <span className="font-medium">They can’t receive our emails — open without the email code</span>
            <span className="block text-muted-foreground">
              Normally they confirm a 6-digit code sent to {person.email}. Turning it off is recorded in the audit log.
            </span>
          </span>
        </label>
      )}
      {url ? (
        <div className="flex flex-col gap-2">
          <input readOnly value={url} className="h-10 rounded-md border border-border px-3 text-xs" onFocus={(e) => e.target.select()} />
          <Button onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success("Copied."))}>
            <Copy /> Copy again
          </Button>
        </div>
      ) : (
        <Button disabled={busy} onClick={() => void get(skip)}>
          {busy ? <LoaderCircle className="animate-spin" /> : <Copy />} Copy link
        </Button>
      )}
    </Modal>
  );
}

function EditPerson({ contract, person, onClose }: { contract: Contract; person: Recipient; onClose: () => void }) {
  const [name, setName] = useState(person.name);
  const [email, setEmail] = useState(person.email);
  const [code, setCode] = useState(person.require_code);
  const [busy, setBusy] = useState(false);
  const emailChanged = email.trim().toLowerCase() !== person.email;
  return (
    <Modal title={`Change ${person.name}`} onClose={onClose}>
      <label className="field">
        Full name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        Email address
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        {emailChanged && contract.status !== "draft" && (
          <small>A new link is emailed to the new address. The old link stops working.</small>
        )}
      </label>
      {person.role !== "viewer" && (
        <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-xs">
          <span>
            <span className="font-medium">Ask for the email code</span>
            <span className="block text-muted-foreground">A 6-digit code proves they can read this email.</span>
          </span>
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={code} onChange={(e) => setCode(e.target.checked)} />
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={busy || !name.trim() || !email.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await contractApi.updatePerson(contract.id, person.id, {
                ...(name.trim() !== person.name ? { name: name.trim() } : {}),
                ...(emailChanged ? { email: email.trim() } : {}),
                ...(code !== person.require_code ? { require_code: code } : {}),
              });
              toast.success("Saved.");
              onClose();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Couldn’t save.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <LoaderCircle className="animate-spin" />}Save
        </Button>
      </div>
    </Modal>
  );
}

function AddPerson({ contract, role, onClose }: { contract: Contract; role: RecipientRole; onClose: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const title = role === "tenant" ? "Add another tenant" : role === "viewer" ? "Add a viewer (CC)" : "Add an operator";
  const help =
    role === "viewer"
      ? "They can see the agreement and get the signed copy, but can’t change or sign anything."
      : contract.kind === "document"
        ? "A page with their own questions and signature is added at the end of the document."
        : role === "tenant"
        ? "They fill in the tenant questions, upload ID and sign (on an “Additional tenant” page)."
        : "Another Living High person who must sign before the tenants.";
  return (
    <Modal title={title} description={help} onClose={onClose}>
      <label className="field">
        Full name
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <label className="field">
        Email address
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={busy || !name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}
          onClick={async () => {
            setBusy(true);
            try {
              await contractApi.addPerson(contract.id, { role, name, email });
              toast.success(contract.status === "draft" ? `${name} added.` : `${name} added and emailed when it’s their turn.`);
              onClose();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Couldn’t add them.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <LoaderCircle className="animate-spin" />}Add
        </Button>
      </div>
    </Modal>
  );
}

/** ID files and live photos the signers gave. Opened with short-lived private links. */
export function UploadsPanel({ contract }: { contract: Contract }) {
  const [items, setItems] = useState<SignerUpload[] | null>(null);
  const [view, setView] = useState<SignerUpload | null>(null);
  useEffect(() => {
    contractApi.uploads(contract.id).then(setItems).catch(() => setItems([]));
  }, [contract.id, contract.updated_at]);
  if (!items?.length) return null;
  return (
    <section className="detail-block">
      <h2 className="section-title mb-4">ID & photos</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map((u) => (
          <li key={u.id} className="flex items-center gap-3 px-4 py-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded bg-muted">
              {u.kind === "photo" ? <Camera size={15} /> : u.content_type.startsWith("image/") ? <ImageIcon size={15} /> : <FileText size={15} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm truncate">{u.filename}</p>
              <p className="text-xs text-muted-foreground">
                {u.kind === "photo" ? (u.capture === "camera" ? "Live photo (camera)" : "Photo (uploaded)") : "Attachment"} · {u.who}
                {u.role === "tenant" ? ` (Tenant ${u.slot})` : ""} · {date(u.created_at)}
              </p>
            </div>
            {u.content_type.startsWith("image/") && !u.content_type.includes("hei") ? (
              <Button variant="outline" size="sm" onClick={() => setView(u)}>
                <Eye /> View
              </Button>
            ) : (
              <Button variant="outline" size="sm" asChild>
                <a href={u.url} target="_blank" rel="noopener noreferrer">
                  <Eye /> Open
                </a>
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-muted-foreground">Private files — personal information. Don’t forward them.</p>
      {view && (
        <Modal title={view.filename} description={`${view.who} · ${date(view.created_at)}`} onClose={() => setView(null)}>
          <img src={view.url} alt={view.filename} className="max-h-[70vh] w-full rounded object-contain" />
        </Modal>
      )}
    </section>
  );
}

