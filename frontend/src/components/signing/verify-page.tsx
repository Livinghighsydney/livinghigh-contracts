import { useEffect, useState } from "react";
import { BadgeCheck, FileSearch, LoaderCircle, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { Brand } from "@/components/workspace/common";
import { verifyApi, type VerifyResult } from "@/api/sign";
import { date, time } from "@/lib/contracts";

/** Public page the certificate's QR code opens. Drop the PDF to check it's the exact signed file
 *  (the check runs in the browser — the file is never uploaded). */
export function VerifyPage({ reference }: { reference: string }) {
  const [data, setData] = useState<VerifyResult | null>(null);
  const [error, setError] = useState("");
  const [check, setCheck] = useState<"" | "checking" | "match" | "nomatch">("");

  useEffect(() => {
    verifyApi.get(reference).then(setData).catch((e: unknown) => setError(e instanceof Error ? e.message : "Not found."));
  }, [reference]);

  async function checkFile(file: File) {
    setCheck("checking");
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    setCheck(hex === data?.signed_sha256 ? "match" : "nomatch");
  }

  const done = data && (data.status === "archived" || data.status === "completed");
  return (
    <div className="min-h-screen bg-muted/40">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-2xl items-center px-4 py-3">
          <Brand />
          <span className="ml-auto text-xs text-muted-foreground">Document verification</span>
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-8">
        {error ? (
          <Card>
            <XCircle className="h-8 w-8 text-destructive" />
            <h1 className="text-lg font-semibold">Document not found</h1>
            <p className="text-sm text-muted-foreground">
              No Living High document has the ID <strong>{reference}</strong>. Check the ID on the certificate.
            </p>
          </Card>
        ) : !data ? (
          <Card>
            <LoaderCircle className="h-6 w-6 animate-spin" />
            <p className="text-sm">Checking…</p>
          </Card>
        ) : (
          <div className="flex flex-col gap-4">
            <Card>
              {done ? <BadgeCheck className="h-9 w-9 text-green-700" /> : <ShieldAlert className="h-9 w-9 text-amber-700" />}
              <h1 className="text-lg font-semibold">{done ? "Genuine signed document" : "Signing not finished"}</h1>
              <p className="font-mono text-sm tracking-wide">{data.reference}</p>
              {done && data.completed_at && (
                <p className="text-sm text-muted-foreground">
                  Completed {date(data.completed_at)} at {time(data.completed_at)} (Sydney time)
                </p>
              )}
            </Card>
            <section className="rounded-lg border border-border bg-card p-5">
              <h2 className="text-sm font-semibold mb-3">Signers</h2>
              <ul className="flex flex-col divide-y divide-border">
                {data.signers.map((s, i) => (
                  <li key={i} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {s.name} <span className="text-muted-foreground">· {s.role}</span>
                    </span>
                    <span className="text-muted-foreground">
                      {s.signed_at ? `Signed ${date(s.signed_at)}` : "Not signed yet"}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            {data.signed_sha256 && (
              <section className="rounded-lg border border-border bg-card p-5">
                <h2 className="text-sm font-semibold mb-1">Check your copy</h2>
                <p className="text-xs text-muted-foreground mb-3">
                  Choose the signed PDF you received. We check it on your device — the file isn’t uploaded.
                </p>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border px-4 py-6 text-sm hover:bg-muted">
                  <FileSearch size={18} /> Choose the signed PDF
                  <input type="file" accept="application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && void checkFile(e.target.files[0])} />
                </label>
                {check === "checking" && <p className="mt-3 text-sm">Checking…</p>}
                {check === "match" && (
                  <p className="mt-3 flex items-center gap-2 text-sm text-green-800">
                    <ShieldCheck size={16} /> This is the exact signed file. It hasn’t been changed.
                  </p>
                )}
                {check === "nomatch" && (
                  <p className="mt-3 flex items-center gap-2 text-sm text-destructive">
                    <ShieldAlert size={16} /> This file doesn’t match the signed document. It may have been changed, or it’s a different file.
                  </p>
                )}
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-card p-8 text-center">{children}</div>;
}
