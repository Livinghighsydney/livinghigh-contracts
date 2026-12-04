import { useEffect, useRef, useState } from "react";
import { Camera, RefreshCw, SwitchCamera } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Live photo: the camera opens inside the page with a live preview (front camera first).
 * If the browser blocks the camera, falls back to the phone's own camera button —
 * that upload is marked "file" so the certificate tells the truth.
 */
export function CameraCapture({
  onDone,
  busy,
}: {
  onDone: (jpeg: Blob, capture: "camera" | "file", filename: string) => void;
  busy?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [error, setError] = useState("");
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);
  const [ready, setReady] = useState(false); // the camera is showing a picture

  useEffect(() => {
    if (shot) return;
    let cancelled = false;
    async function start() {
      setError("");
      setReady(false);
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera API");
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
      } catch {
        setError("We couldn’t open your camera here. Allow camera access, or use the button below to take a photo.");
      }
    }
    void start();
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, [facing, shot]);

  useEffect(() => () => {
    if (shot) URL.revokeObjectURL(shot.url);
  }, [shot]);

  function capture() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d")!;
    if (facing === "user") {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1); // un-mirror the selfie preview
    }
    ctx.drawImage(v, 0, 0);
    c.toBlob((b) => b && setShot({ blob: b, url: URL.createObjectURL(b) }), "image/jpeg", 0.9);
  }

  if (shot)
    return (
      <div className="flex flex-col gap-3">
        <img src={shot.url} alt="Your photo" className="max-h-[42svh] w-full rounded-md border border-border object-contain" />
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" onClick={() => setShot(null)}>
            <RefreshCw /> Retake
          </Button>
          <Button type="button" disabled={busy} onClick={() => onDone(shot.blob, "camera", "live-photo.jpg")}>
            Use this photo
          </Button>
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">{error}</p>
      ) : (
        <div className="relative overflow-hidden rounded-md bg-black">
          <video
            ref={video}
            playsInline
            muted
            onLoadedData={() => setReady(true)}
            onPlaying={() => setReady(true)}
            className="w-full max-h-[42svh] object-cover"
            style={facing === "user" ? { transform: "scaleX(-1)" } : undefined}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="absolute top-2 right-2"
            onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          >
            <SwitchCamera /> Switch
          </Button>
        </div>
      )}
      {!error && (
        <Button type="button" onClick={capture} disabled={!ready}>
          <Camera /> {ready ? "Take photo" : "Starting camera…"}
        </Button>
      )}
      {error && (
        <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          <Camera size={16} /> Open camera
          <input
            type="file"
            accept="image/jpeg,image/png"
            capture="user"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onDone(file, "file", file.name || "photo.jpg");
            }}
          />
        </label>
      )}
    </div>
  );
}
