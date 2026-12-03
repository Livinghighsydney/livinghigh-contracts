import { createFileRoute } from "@tanstack/react-router";
import { DocumentEditor } from "@/components/editor/document-editor";
import { metadata } from "@/components/workspace/common";
export const Route = createFileRoute("/content-library/$id/edit")({
  head: () => metadata("Content block", "Edit a reusable Living High content block."),
  component: ContentBlockPage,
});
function ContentBlockPage() {
  const { id } = Route.useParams();
  return <DocumentEditor id={id} kind="content" />;
}
