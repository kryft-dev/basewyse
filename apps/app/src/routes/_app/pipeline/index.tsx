import { createFileRoute, redirect } from "@tanstack/react-router";

// The Pipeline lives under Sales.
export const Route = createFileRoute("/_app/pipeline/")({
  beforeLoad: () => {
    throw redirect({ to: "/sales/pipeline", replace: true });
  },
});
