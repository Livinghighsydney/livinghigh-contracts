import { useEffect, useRef, useState } from "react";
import { Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Draw with a finger/mouse, or type the name (rendered in a handwriting font). Returns a PNG. */
export function SignaturePad({
  defaultName,
  initials = false,
  onDone,
  busy,
}: {
  defaultName: string;
  initials?: boolean;
  onDone: (png: Blob, kind: "drawn" | "typed") => void;
  busy?: boolean;
}) {
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [typed, setTyped] = useState(
    initials
      ? defaultName
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => w[0]!.toUpperCase())
          .join("")
      : defaultName,
  );
  const [hasInk, setHasInk] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);

  /** Match the canvas pixels to its on-screen size (the drawer may still be animating when it mounts). */
  function fit(force = false) {
    const c = canvas.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    const rect = c.getBoundingClientRect();
    const w = Math.round(rect.width * ratio);
    const h = Math.round(rect.height * ratio);
    if (!force && c.width === w && c.height === h) return;
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#162652";
  }
  useEffect(() => {
    if (mode !== "draw") return;
    fit(true);
    setHasInk(false);
  }, [mode]);

  function point(e: React.PointerEvent) {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function down(e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!hasInk) fit();
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
  }
  function move(e: React.PointerEvent) {
    if (!drawing.current || !last.current) return;
    const p = point(e);
    const ctx = canvas.current!.getContext("2d")!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    setHasInk(true);
  }
  function up() {
    drawing.current = false;
    last.current = null;
  }
  function clear() {
    const c = canvas.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    setHasInk(false);
  }

  async function finish() {
    if (mode === "draw") {
      canvas.current!.toBlob((b) => b && onDone(b, "drawn"), "image/png");
      return;
    }
    await document.fonts.load("600 64px 'Dancing Script'").catch(() => undefined);
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    ctx.font = "600 96px 'Dancing Script', cursive";
    const w = Math.ceil(ctx.measureText(typed).width) + 40;
    c.width = Math.max(200, w);
    c.height = 150;
    ctx.font = "600 96px 'Dancing Script', cursive";
    ctx.fillStyle = "#162652";
    ctx.textBaseline = "middle";
    ctx.fillText(typed, 20, 78);
    c.toBlob((b) => b && onDone(b, "typed"), "image/png");
  }

  const ready = mode === "draw" ? hasInk : typed.trim().length > 0;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex rounded-md border border-border p-0.5 w-fit">
        {(["draw", "type"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`rounded px-4 py-1.5 text-xs font-medium ${mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
          >
            {m === "draw" ? "Draw" : "Type"}
          </button>
        ))}
      </div>
      {mode === "draw" ? (
        <div className="relative">
          <canvas
            ref={canvas}
            data-vaul-no-drag
            className="w-full h-44 rounded-md border border-border bg-white touch-none cursor-crosshair"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerLeave={up}
            aria-label={initials ? "Draw your initials" : "Draw your signature"}
          />
          <div className="pointer-events-none absolute left-6 right-6 bottom-9 border-b border-dashed border-muted-foreground/40" />
          {!hasInk && (
            <p className="pointer-events-none absolute inset-0 grid place-items-center text-xs text-muted-foreground">
              {initials ? "Draw your initials here" : "Draw your signature here"}
            </p>
          )}
          <Button type="button" variant="ghost" size="sm" className="absolute top-1 right-1" onClick={clear}>
            <Eraser /> Clear
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <input
            className="h-10 rounded-md border border-border px-3 text-sm"
            value={typed}
            maxLength={60}
            onChange={(e) => setTyped(e.target.value)}
            aria-label={initials ? "Your initials" : "Your full name"}
          />
          <div
            className="h-24 rounded-md border border-border bg-white grid place-items-center text-4xl text-[#162652] overflow-hidden"
            style={{ fontFamily: "'Dancing Script', cursive", fontWeight: 600 }}
          >
            {typed || " "}
          </div>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        By clicking “Use this {initials ? "initials" : "signature"}” you agree it is your electronic{" "}
        {initials ? "initials" : "signature"}, with the same effect as signing on paper.
      </p>
      <Button type="button" disabled={!ready || busy} onClick={() => void finish()}>
        Use this {initials ? "initials" : "signature"}
      </Button>
    </div>
  );
}
