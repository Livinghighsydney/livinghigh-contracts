import { createFileRoute } from "@tanstack/react-router";
import { DocumentEditor } from "@/components/editor/document-editor";
import { ModulePage } from "@/components/workspace/coming-soon";
import { metadata } from "@/components/workspace/common";
export const Route = createFileRoute("/contracts_/$id/document")({
  head: () => metadata("Contract document", "Review and edit the document before sending."),
  component: ContractDocumentPage,
});
function ContractDocumentPage() {
  const { id } = Route.useParams();
  return (
    <ModulePage module="editor_sending">
      <DocumentEditor id={id} kind="contract" />
    </ModulePage>
  );
}
