import { createFileRoute, redirect } from "@tanstack/react-router";

// A deal's page moved to /deals/$dealId; old links still land there.
export const Route = createFileRoute("/_app/pipeline/$dealId")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/deals/$dealId", params: { dealId: params.dealId }, replace: true });
  },
});
