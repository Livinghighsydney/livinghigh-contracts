/**
 * The panel at the bottom of the signing page where one box is answered.
 * Built for phones: it always fits the part of the screen you can really see — also when the page is zoomed in or the
 * keyboard is open (the "visual viewport") — and it never locks scrolling or pinching.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Style for a `fixed inset-0` layer so that it covers exactly the visible part of the screen at normal size. */
export function useVisibleArea(): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties>();
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const keyboard = document.documentElement.clientHeight - vv.height * vv.scale > 120;
        if (vv.scale < 1.02 && !keyboard && vv.offsetTop < 2) return setStyle(undefined); // plain CSS is smoothest
        setStyle({
          right: "auto",
          bottom: "auto",
          width: vv.width * vv.scale,
          height: vv.height * vv.scale,
          transformOrigin: "0 0",
          transform: `translate(${vv.offsetLeft}px, ${vv.offsetTop}px) scale(${1 / vv.scale})`,
        });
      });
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);
  return style;
}

/** Zoom the page back out to normal (browsers do this when the largest allowed zoom becomes 1), then allow zooming again. */
export function resetZoom() {
  const vv = window.visualViewport;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!vv || !meta || vv.scale < 1.02) return;
  const normal = "width=device-width, initial-scale=1";
  meta.content = `${normal}, maximum-scale=1`;
  setTimeout(() => {
    meta.content = normal;
    // Chrome only allows zooming again after the page was laid out once more
    const root = document.documentElement;
    root.style.paddingBottom = "1px";
    setTimeout(() => (root.style.paddingBottom = ""), 100);
  }, 400);
}

export function AnswerSheet({
  id,
  step,
  title,
  note,
  error,
  onClose,
  onBack,
  tall = false,
  action,
  children,
}: {
  /** The box being answered (the page scrolls it into view above the panel). */
  id: string;
  step: string;
  title: string;
  note: string;
  error?: string | undefined;
  onClose: () => void;
  onBack?: (() => void) | undefined;
  /** Signature, photo: needs the room. Otherwise long lists scroll inside so the document stays visible. */
  tall?: boolean;
  action: ReactNode;
  children: ReactNode;
}) {
  const area = useVisibleArea();
  const panel = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    if (!panel.current?.querySelector("[data-answer]")) heading.current?.focus({ preventScroll: true });
  }, [id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // show the box in the free space above the panel; again when the keyboard has opened
  const height = area?.height;
  useEffect(() => {
    const show = () => {
      const box = document.querySelector(`[data-sign-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      const top = panel.current?.getBoundingClientRect().top;
      if (!box || top === undefined) return;
      const start = (window.visualViewport?.offsetTop ?? 0) + 8;
      const header = document.querySelector(".sign-page > header")?.getBoundingClientRect().bottom ?? 0;
      const free = top - header > 24 ? header : start;
      window.scrollBy({ top: box.top + box.height / 2 - (free + top) / 2, behavior: "smooth" });
    };
    const t = setTimeout(show, 120);
    return () => clearTimeout(t);
  }, [id, height]);

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex flex-col justify-end" style={area}>
      <div
        ref={panel}
        role="dialog"
        aria-labelledby="answer-title"
        style={{ maxHeight: tall || area ? "94%" : "62%" }}
        className="answer-sheet pointer-events-auto mx-auto flex min-h-0 w-full max-w-xl flex-col rounded-t-2xl border border-b-0 border-border bg-card"
      >
        <div className="flex shrink-0 items-center gap-2 pl-4 pr-2 pt-2">
          <p className="flex-1 text-xs font-medium text-muted-foreground">{step}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-full text-muted-foreground hover:bg-muted">
            <X size={20} />
          </button>
        </div>
        <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3">
          <h2 ref={heading} id="answer-title" tabIndex={-1} className="text-[17px] font-semibold leading-snug outline-none [overflow-wrap:anywhere]">
            {title}
          </h2>
          <p className="mb-3 mt-1 text-xs text-muted-foreground">{note}</p>
          {children}
          {error && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 border-t border-border px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          {onBack && (
            <Button type="button" variant="outline" className="h-11" onClick={onBack}>
              <ChevronLeft /> Back
            </Button>
          )}
          {action}
        </div>
      </div>
    </div>
  );
}
