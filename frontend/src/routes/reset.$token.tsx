import { createFileRoute } from "@tanstack/react-router";
import { ResetPassword } from "@/components/workspace/reset-password";
import { metadata } from "@/components/workspace/common";
export const Route = createFileRoute("/reset/$token")({
  head: () => metadata("New password", "Choose a new password for the Living High contracts workspace."),
  component: ResetRoute,
});
function ResetRoute() {
  const { token } = Route.useParams();
  return <ResetPassword token={token} />;
}
