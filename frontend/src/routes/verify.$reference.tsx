import { createFileRoute } from "@tanstack/react-router";
import { VerifyPage } from "@/components/signing/verify-page";
import { metadata } from "@/components/workspace/common";
export const Route = createFileRoute("/verify/$reference")({
  head: () => metadata("Verify a document", "Check that a Living High signed document is genuine."),
  component: VerifyRoute,
});
function VerifyRoute() {
  const { reference } = Route.useParams();
  return <VerifyPage reference={reference} />;
}
