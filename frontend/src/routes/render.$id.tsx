import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { RenderPage } from "@/components/render/render-page";

// Print page for the PDF — opened by the backend's headless Chromium with a short-lived key (no staff login).
export const Route = createFileRoute("/render/$id")({
  validateSearch: z.object({ key: z.string().default("") }),
  head: () => ({ meta: [{ title: "Document" }, { name: "robots", content: "noindex" }] }),
  component: () => {
    const { id } = Route.useParams();
    const { key } = Route.useSearch();
    return <RenderPage id={id} renderKey={key} />;
  },
});
