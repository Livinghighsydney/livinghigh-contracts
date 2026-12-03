import { createFileRoute } from "@tanstack/react-router";
import { Templates } from "@/components/workspace/templates";
import { metadata } from "@/components/workspace/common";
import { z } from "zod";
export const Route = createFileRoute("/templates/")({
  head: () =>
    metadata("Templates", "Manage Living High agreement templates and tenant signing fields."),
  validateSearch: z.object({
    section: z.enum(["templates", "content_library", "forms", "email", "shared", "archived"]).optional(),
    folder: z.string().optional(),
  }),
  component: TemplatesPage,
});
function TemplatesPage() {
  const { section, folder } = Route.useSearch();
  return <Templates section={section ?? "templates"} folder={folder ?? null} />;
}
