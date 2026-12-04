import { createFileRoute, redirect } from "@tanstack/react-router";

// Money grew into the finance dashboard: its invoices are a tab there now.
export const Route = createFileRoute("/_app/money/")({
  beforeLoad: () => {
    throw redirect({ to: "/finance", search: { tab: "invoices" } });
  },
});
