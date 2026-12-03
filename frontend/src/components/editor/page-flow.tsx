/**
 * Automatic page flow (PandaDoc moves overflowing text to the next page). The PDF does this for real — Chromium's
 * print engine continues long text on a new page. On screen we show where those automatic breaks will fall:
 * a dashed line every page-height inside each page (pages still end at manual page breaks as well).
 */
import { useEffect, useState, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { pageRect } from "./fields/field-layer";

export function PageFlowMarkers({
  editor,
  sheetRef,
  contentHeight,
  padTop,
  tick = 0,
}: {
  editor: Editor;
  sheetRef: RefObject<HTMLDivElement | null>;
  contentHeight: number;
  padTop: number;
  tick?: number;
}) {
  const [own, setOwn] = useState(0);
  useEffect(() => {
    const bump = () => setOwn((t) => t + 1);
    editor.on("update", bump);
    const ro = new ResizeObserver(bump);
    ro.observe(editor.view.dom);
    return () => {
      editor.off("update", bump);
      ro.disconnect();
    };
  }, [editor]);
  void own;
  void tick;
  const sheet = sheetRef.current;
  if (!sheet || contentHeight <= 50) return null;
  const pm = pageRect(editor.view.dom as HTMLElement, sheet);
  const breaks = [...editor.view.dom.querySelectorAll<HTMLElement>(":scope > .doc-page-break")].map((b) => pageRect(b, sheet));
  const starts = [pm.top, ...breaks.map((b) => b.top + b.height)];
  const ends = [...breaks.map((b) => b.top), pm.top + pm.height];
  const marks: { y: number; page: number }[] = [];
  let pageNo = 1;
  starts.forEach((start, i) => {
    const end = ends[i] ?? start;
    for (let y = start + contentHeight; y < end - 6; y += contentHeight) {
      pageNo += 1;
      marks.push({ y, page: pageNo });
    }
    pageNo += 1; // the manual page break starts the next page
  });
  void padTop;
  return (
    <>
      {marks.map((m) => (
        <div key={`${m.y}-${m.page}`} className="flow-mark" style={{ top: m.y }} aria-hidden>
          <span>Page {m.page} starts here in the PDF</span>
        </div>
      ))}
    </>
  );
}
