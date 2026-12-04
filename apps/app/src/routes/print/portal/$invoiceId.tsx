// The printed invoice in the portal: the same sheet as the agency's, from the portal's own
// procedure, so a client prints only their company's sent invoices.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { InvoiceSheet } from "#/components/invoice-sheet.tsx";
import { invoiceLabel } from "#/components/money.tsx";
import { orpc } from "#/lib/orpc.ts";
import { getMe } from "#/lib/session.ts";

export const Route = createFileRoute("/print/portal/$invoiceId")({
  beforeLoad: async () => {
    if (!(await getMe())) {
      throw redirect({ to: "/sign-in" });
    }
  },
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.portal.invoice.queryOptions({ input: { id: params.invoiceId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData ? `${invoiceLabel(loaderData)} · ${loaderData.from}` : "Invoice",
      },
    ],
  }),
  component: PrintedPortalInvoice,
  errorComponent: () => (
    <p className="p-10 text-center text-[15px]">This invoice is not here, or not yours to see.</p>
  ),
});

function PrintedPortalInvoice() {
  const { invoiceId } = Route.useParams();
  const page = useQuery(orpc.portal.invoice.queryOptions({ input: { id: invoiceId } }));
  return page.data ? <InvoiceSheet invoice={page.data} /> : null;
}
