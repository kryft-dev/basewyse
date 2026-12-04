// A print link (docs/api.md, Print links): one invoice's printable sheet for a browser with no
// session, such as the system browser the phone app opens it in. The token in the address is the
// proof, signed by the instance, and works for a few minutes only.
import { createFileRoute } from "@tanstack/react-router";

import { InvoiceSheet } from "#/components/invoice-sheet.tsx";
import { invoiceLabel } from "#/components/money.tsx";
import { client } from "#/lib/orpc.ts";

export const Route = createFileRoute("/print/link/$token")({
  loader: ({ params }) => client.print.invoice({ token: params.token }),
  head: ({ loaderData }) => ({
    meta: [
      { title: loaderData ? `${invoiceLabel(loaderData)} · ${loaderData.from}` : "Invoice" },
      // The address holds the token: never send it on to anywhere the page links or loads from.
      { name: "referrer", content: "no-referrer" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PrintedFromLink,
  errorComponent: () => (
    <p className="p-10 text-center text-[15px]">
      This link has expired. Open the invoice in the app and print it again.
    </p>
  ),
});

function PrintedFromLink() {
  return <InvoiceSheet invoice={Route.useLoaderData()} />;
}
