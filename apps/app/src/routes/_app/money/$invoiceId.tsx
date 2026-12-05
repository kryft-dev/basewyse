import { createFileRoute, redirect } from "@tanstack/react-router";

// An invoice's old address: it lives under Finance › Invoices now.
export const Route = createFileRoute("/_app/money/$invoiceId")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/finance/invoices/$invoiceId",
      params: { invoiceId: params.invoiceId },
      replace: true,
    });
  },
});
