import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { formatAmounts } from "#/components/money.tsx";
import { PortalHeading, PortalInvoiceRows, PortalNote } from "#/components/portal-overview.tsx";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/portal/invoices/")({
  beforeLoad: ({ context }) => {
    if (!can(context.me, "portal.invoices.view")) {
      throw redirect({ to: "/portal" });
    }
  },
  head: () => ({ meta: [{ title: "Invoices" }] }),
  component: Invoices,
});

function Invoices() {
  const home = useQuery(orpc.portal.home.queryOptions());
  return (
    <>
      <header className="flex flex-wrap items-baseline gap-3">
        <PortalHeading>Invoices</PortalHeading>
        {home.data && (
          <span className="text-sm text-muted" suppressHydrationWarning>
            {home.data.owed.length
              ? `${formatAmounts(home.data.owed, false)} to pay`
              : "Nothing to pay"}
          </span>
        )}
      </header>
      {home.isError && <PortalNote alert>Couldn’t load your invoices.</PortalNote>}
      {home.data && <PortalInvoiceRows invoices={home.data.invoices} />}
    </>
  );
}
