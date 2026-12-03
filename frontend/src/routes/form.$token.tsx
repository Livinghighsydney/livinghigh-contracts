import { createFileRoute } from "@tanstack/react-router";
import { FormPage } from "@/components/signing/form-page";
import { metadata } from "@/components/workspace/common";
export const Route = createFileRoute("/form/$token")({
  head: () => metadata("Fill in and sign", "Fill in and sign your Living High agreement."),
  component: FormRoute,
});
function FormRoute() {
  const { token } = Route.useParams();
  return <FormPage token={token} />;
}
