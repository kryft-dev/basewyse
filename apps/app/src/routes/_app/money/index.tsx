import { createFileRoute, redirect } from "@tanstack/react-router";

// The old Money page: invoices live on Finance › Invoices now.
export const Route = createFileRoute("/_app/money/")({
  beforeLoad: () => {
    throw redirect({ to: "/finance/invoices", replace: true });
  },
});
