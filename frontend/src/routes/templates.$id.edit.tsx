import { createFileRoute } from "@tanstack/react-router";
import { TemplateEditor } from "@/components/workspace/template-editor";
import { DocumentEditor } from "@/components/editor/document-editor";
import { metadata } from "@/components/workspace/common";
import { templateApi } from "@/api/templates";
import { useResourceVersion } from "@/api/store";
export const Route = createFileRoute("/templates/$id/edit")({
  head: () =>
    metadata(
      "Template editor",
      "Build and edit Living High agreement templates.",
    ),
  component: EditorPage,
});
function EditorPage() {
  useResourceVersion();
  const { id } = Route.useParams();
  // Editor templates open the PandaDoc-style document editor; uploaded PDFs keep the PDF field editor.
  if (templateApi.get(id)?.kind === "document") return <DocumentEditor id={id} />;
  return <TemplateEditor id={id} />;
}
