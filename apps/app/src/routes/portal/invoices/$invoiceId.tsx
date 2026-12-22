import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { LiveBadge } from "#/components/app-shell.tsx";
import { formatDay, formatMoney } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import { invoiceLabel, methodWords, StatePill } from "#/components/money.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/portal/invoices/$invoiceId")({
  // Opening the invoice records a client view. A preloaded link must not fetch it.
  loader: ({ context, params, preload }) =>
    preload
      ? undefined
      : context.queryClient.ensureQueryData(
          orpc.portal.invoice.queryOptions({ input: { id: params.invoiceId } }),
        ),
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData ? invoiceLabel(loaderData) : "Invoice" }],
  }),
  component: PortalInvoice,
  errorComponent: () => (
    <section className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This invoice is not here</p>
      <p className="mt-1.5 mb-0 text-[15px] text-muted">
        <Link to="/portal/invoices" className="font-semibold text-ink">
          Back to invoices
        </Link>
      </p>
    </section>
  ),
});

const methodByName = new Map<string, string>(Object.entries(methodWords));
const methodWord = (method: string) => methodByName.get(method) ?? method;

/** One invoice in the portal: what it is for, what has been paid, and what is still owed. */
function PortalInvoice() {
  const { invoiceId } = Route.useParams();
  const page = useQuery({
    ...orpc.portal.invoice.queryOptions({ input: { id: invoiceId } }),
    retry: false,
  });
  if (page.isError) {
    return (
      <Link to="/portal/invoices" className="btn btn-glass btn-small w-fit">
        Back to invoices
      </Link>
    );
  }
  if (!page.data) {
    return null;
  }
  const invoice = page.data;
  const money = (minor: number) => formatMoney(minor, invoice.currency);

  return (
    <>
      <Link
        to="/portal/invoices"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Invoices
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            From {invoice.from}
            {invoice.project ? ` · ${invoice.project.name}` : ""}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em]">
            {invoiceLabel(invoice)}
          </h1>
        </div>
        <div className="self-end pb-1.5">
          <StatePill invoice={invoice} />
        </div>
        <LiveBadge />
        <a
          href={`/print/portal/${invoice.id}`}
          target="_blank"
          rel="noreferrer"
          className="btn btn-accent no-underline"
        >
          <Icon name="print" size={18} />
          Print or PDF
        </a>
      </header>

      <section aria-label="Amounts" className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Total", value: money(invoice.totalMinor) },
          { label: "Paid", value: money(invoice.paidMinor) },
          {
            label: invoice.state === "void" ? "Owed (void)" : "Still to pay",
            value: money(invoice.state === "void" ? 0 : invoice.dueMinor),
            strong: true,
          },
        ].map((one) => (
          <div key={one.label} className="glass glass-card flex flex-col gap-1 px-5 py-4">
            <span className="text-[13px] font-semibold text-muted">{one.label}</span>
            <span
              className={`text-[24px] font-bold tracking-[-0.02em] tabular-nums ${one.strong && invoice.dueMinor > 0 ? "text-accent-ink" : ""}`}
              suppressHydrationWarning
            >
              {one.value}
            </span>
          </div>
        ))}
      </section>

      <section className="glass glass-card overflow-hidden" aria-label="Lines">
        <div className="flex flex-wrap gap-x-8 gap-y-1 border-b border-line px-5 py-3.5 text-[14px]">
          <span suppressHydrationWarning>
            <span className="text-muted">Issued </span>
            {invoice.issuedOn ? formatDay(invoice.issuedOn) : "—"}
          </span>
          <span suppressHydrationWarning>
            <span className="text-muted">Due </span>
            {invoice.dueOn ? formatDay(invoice.dueOn) : "On receipt"}
          </span>
          <span>
            <span className="text-muted">Bill to </span>
            {invoice.company.name}
          </span>
        </div>
        <table className="w-full border-collapse text-[15px]">
          <thead>
            <tr className="text-left text-[13px] text-muted">
              <th className="px-5 py-2.5 font-semibold">Description</th>
              <th className="px-3 py-2.5 text-right font-semibold">Quantity</th>
              <th className="hidden px-3 py-2.5 text-right font-semibold sm:table-cell">
                Unit price
              </th>
              <th className="px-5 py-2.5 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.id} className="border-t border-line">
                <td className="px-5 py-3 [overflow-wrap:anywhere]">{line.description}</td>
                <td className="px-3 py-3 text-right tabular-nums">{line.quantity}</td>
                <td
                  className="hidden px-3 py-3 text-right tabular-nums sm:table-cell"
                  suppressHydrationWarning
                >
                  {money(line.unitPriceMinor)}
                </td>
                <td className="px-5 py-3 text-right tabular-nums" suppressHydrationWarning>
                  {money(line.amountMinor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {invoice.notes && (
          <p className="m-0 border-t border-line px-5 py-3.5 text-[14px] whitespace-pre-wrap text-muted">
            {invoice.notes}
          </p>
        )}
      </section>

      {invoice.payments.length > 0 && (
        <section className="glass glass-card p-5" aria-labelledby="payments-heading">
          <h2 id="payments-heading" className="m-0 mb-3 text-[17px] font-bold">
            Payments received
          </h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {invoice.payments.map((one) => (
              <li key={one.id} className="flex items-center gap-3 text-[15px]">
                <span className="flex-1" suppressHydrationWarning>
                  {formatDay(one.receivedOn)} · {methodWord(one.method)}
                </span>
                <span className="font-semibold tabular-nums" suppressHydrationWarning>
                  {money(one.amountMinor)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
