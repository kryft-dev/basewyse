// The printed invoice for the agency: the sheet in components/invoice-sheet.tsx, outside the app's
// shell. Same API and rules as the invoice page. Clients print theirs from /print/portal.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { InvoiceSheet } from "#/components/invoice-sheet.tsx";
import { invoiceLabel } from "#/components/money.tsx";
import { orpc } from "#/lib/orpc.ts";
import { getMe } from "#/lib/session.ts";

export const Route = createFileRoute("/print/invoices/$invoiceId")({
  beforeLoad: async () => {
    if (!(await getMe())) {
      throw redirect({ to: "/sign-in" });
    }
  },
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.invoice.get.queryOptions({ input: { id: params.invoiceId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData
          ? `${invoiceLabel(loaderData)} · ${loaderData.company.name}`
          : "Invoice · Basewyse",
      },
    ],
  }),
  component: PrintedInvoice,
  errorComponent: () => (
    <p className="p-10 text-center text-[15px]">This invoice is not here, or not yours to see.</p>
  ),
});

function PrintedInvoice() {
  const { invoiceId } = Route.useParams();
  const page = useQuery(orpc.invoice.get.queryOptions({ input: { id: invoiceId } }));
  return page.data ? <InvoiceSheet invoice={page.data} /> : null;
}
