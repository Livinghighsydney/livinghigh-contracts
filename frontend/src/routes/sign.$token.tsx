import { createFileRoute } from "@tanstack/react-router";
import { SigningPage } from "@/components/signing/signing-page";
import { metadata } from "@/components/workspace/common";
export const Route = createFileRoute("/sign/$token")({
  head: () => metadata("Sign your agreement", "Review and sign your Living High agreement."),
  component: SignRoute,
});
function SignRoute() {
  const { token } = Route.useParams();
  return <SigningPage token={token} />;
}
