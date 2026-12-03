import { createFileRoute } from "@tanstack/react-router";
import { NewContract } from "@/components/workspace/new-contract";
import { ModulePage } from "@/components/workspace/coming-soon";
import { metadata } from "@/components/workspace/common";
import { z } from "zod";
export const Route = createFileRoute("/new-contract")({
  validateSearch: z.object({ duplicate: z.string().optional() }),
  head: () =>
    metadata(
      "New contract",
      "Prepare a Living High tenancy agreement and review the tenant and property details.",
    ),
  component: NewContractPage,
});
function NewContractPage() {
  const { duplicate } = Route.useSearch();
  return (
    <ModulePage module="new_contract">
      <NewContract {...(duplicate ? { duplicateId: duplicate } : {})} />
    </ModulePage>
  );
}
