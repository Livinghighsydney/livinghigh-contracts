/**
 * Print page for the PDF (opened by headless Chromium from the backend — render_service.py).
 * Same document view as the signing page, with every answer printed in place. Marks itself
 * `data-render-ready` once text, pictures and fonts are laid out so the PDF is taken at the right moment.
 */
import { useCallback, useEffect, useState } from "react";
import type { JSONContent } from "@tiptap/react";
import { http } from "@/api/http";
import type { PageSettings } from "@/api/documents";
import { DocViewer } from "@/components/editor/doc-viewer";
import type { DocField } from "@/components/editor/fields/fields";

type Printed = { hidden?: boolean; image?: string | null; text?: string; checked?: boolean };
type Payload = {
  doc: { content: JSONContent; page_settings: Partial<PageSettings> };
  variables: Record<string, string>;
  values: Record<string, Printed>;
};

export function RenderPage({ id, renderKey }: { id: string; renderKey: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    http.get<Payload>(`/api/render/${id}?key=${encodeURIComponent(renderKey)}`).then(setData, (e: unknown) => setError(e instanceof Error ? e.message : "Couldn’t load"));
  }, [id, renderKey]);
  const onReady = useCallback(() => setReady(true), []);
  if (error) return <p data-render-error="">{error}</p>;
  if (!data) return null;
  return (
    <div {...(ready ? { "data-render-ready": "" } : {})}>
      <DocViewer
        mode="print"
        content={data.doc.content}
        pageSettings={data.doc.page_settings}
        variables={data.variables}
        onReady={onReady}
        renderField={(f: DocField) => <PrintedValue f={f} v={data.values[f.id]} />}
      />
    </div>
  );
}

function PrintedValue({ f, v }: { f: DocField; v: Printed | undefined }) {
  if (!v || v.hidden) return null;
  const size = { fontSize: f.fontSize ?? (f.h < 22 ? 11 : 13) };
  if (f.type === "checkbox") return <span className="pv check" style={{ width: Math.min(f.w, f.h), height: Math.min(f.w, f.h) }}>{v.checked ? "✓" : ""}</span>;
  if (v.image) return <span className="pv"><img src={v.image} alt="" /></span>;
  if (v.text) return <span className="pv" style={size}>{v.text}</span>;
  return null;
}
