/**
 * Video block: a YouTube, Vimeo or Loom link. Nothing loads from those sites until someone presses Play;
 * the PDF shows the title and the link.
 */
import { useState } from "react";
import { Node, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Play, Video as VideoIcon } from "lucide-react";

/** Only these sites (and only https) — anything else isn't a video link. */
export function videoInfo(raw: unknown): { url: string; embed: string; site: string } | null {
  let u: URL;
  try {
    const s = String(raw ?? "").trim();
    u = new URL(/^[a-z]+:/i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.replace(/^(www|m)\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const id = host === "youtu.be" ? parts[0] : (u.searchParams.get("v") ?? (/^(embed|shorts|live)$/.test(parts[0] ?? "") ? parts[1] : undefined));
    return id && /^[\w-]{6,20}$/.test(id) ? { url: `https://www.youtube.com/watch?v=${id}`, embed: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`, site: "YouTube" } : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const i = parts.findIndex((p) => /^\d{5,12}$/.test(p));
    if (i < 0) return null;
    const hash = /^[0-9a-f]{6,20}$/.test(parts[i + 1] ?? "") ? parts[i + 1]! : (u.searchParams.get("h") ?? "").replace(/[^0-9a-f]/g, "");
    return { url: `https://vimeo.com/${parts[i]}${hash ? `/${hash}` : ""}`, embed: `https://player.vimeo.com/video/${parts[i]}?autoplay=1${hash ? `&h=${hash}` : ""}`, site: "Vimeo" };
  }
  if (host === "loom.com" && /^(share|embed)$/.test(parts[0] ?? "") && /^[0-9a-f]{20,40}$/.test(parts[1] ?? ""))
    return { url: `https://www.loom.com/share/${parts[1]}`, embed: `https://www.loom.com/embed/${parts[1]}?autoplay=1`, site: "Loom" };
  return null;
}

function VideoView({ editor, node, updateAttributes }: NodeViewProps) {
  const edit = editor.isEditable;
  const info = videoInfo(node.attrs["src"]);
  const title = String(node.attrs["title"] ?? "");
  const [link, setLink] = useState("");
  const [bad, setBad] = useState(false);
  const [playing, setPlaying] = useState(false);
  const use = () => {
    const v = videoInfo(link);
    setBad(!v);
    if (v) updateAttributes({ src: v.url });
  };
  if (!info)
    return (
      <NodeViewWrapper className="img-slot" contentEditable={false}>
        <VideoIcon size={26} />
        <b>Add a video</b>
        <span>{bad ? "That isn’t a YouTube, Vimeo or Loom video link." : "Paste a YouTube, Vimeo or Loom link"}</span>
        {edit && (
          <span className="vid-form">
            <input
              value={link}
              placeholder="https://www.youtube.com/watch?v=…"
              aria-label="Video link"
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  use();
                }
              }}
            />
            <button type="button" className="img-slot-btn" onClick={use}>
              Add
            </button>
          </span>
        )}
      </NodeViewWrapper>
    );
  return (
    <NodeViewWrapper className="vid" contentEditable={false}>
      {playing ? (
        <iframe src={info.embed} title={title || "Video"} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      ) : (
        <button type="button" className="vid-play" onClick={() => setPlaying(true)} aria-label={`Play video${title ? `: ${title}` : ""}`}>
          <Play size={26} fill="currentColor" />
        </button>
      )}
      <div className="vid-text">
        {edit ? (
          <input value={title} maxLength={200} placeholder="Title (optional)" aria-label="Video title" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => updateAttributes({ title: e.target.value })} />
        ) : (
          <b>{title || "Video"}</b>
        )}
        <a href={info.url} target="_blank" rel="noopener noreferrer">
          {info.url}
        </a>
        {edit && (
          <button type="button" className="vid-change" onClick={() => updateAttributes({ src: null })}>
            Change link
          </button>
        )}
      </div>
    </NodeViewWrapper>
  );
}

export const VideoBlock = Node.create({
  name: "video",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: null, parseHTML: (el: HTMLElement) => videoInfo(el.getAttribute("data-video"))?.url ?? null, renderHTML: (a: { src?: string | null }) => ({ "data-video": a.src ?? "" }) },
      title: { default: "", parseHTML: (el: HTMLElement) => el.getAttribute("data-title") ?? "", renderHTML: (a: { title?: string }) => ({ "data-title": a.title ?? "" }) },
    };
  },
  parseHTML: () => [{ tag: "div[data-video]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
  addNodeView() {
    return ReactNodeViewRenderer(VideoView, { stopEvent: ({ event }) => /^(INPUT|BUTTON|A)$/.test((event.target as HTMLElement | null)?.tagName ?? "") });
  },
});
