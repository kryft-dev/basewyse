// The printed invoice: clean HTML on white for the browser's Print, or Save as PDF. Outside the
// app's shell, so nothing but the invoice is on the page. The agency's print view and the portal's
// show the same sheet.
import { formatMoney } from "./deals.tsx";
import { formatFullDay, invoiceLabel, stateWords } from "./money.tsx";
import type { InvoiceState } from "./money.tsx";

/** What a printed invoice shows: the same for the agency and in the portal. */
export interface PrintableInvoice {
  number: number | null;
  state: InvoiceState;
  issuedOn: string | null;
  dueOn: string | null;
  from: string;
  company: { name: string };
  project: { name: string } | null;
  currency: string;
  lines: ReadonlyArray<{
    id: string;
    description: string;
    quantity: number;
    unitPriceMinor: number;
    amountMinor: number;
  }>;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  notes: string;
}

export function InvoiceSheet({ invoice }: { invoice: PrintableInvoice }) {
  const money = (minor: number) => formatMoney(minor, invoice.currency);

  return (
    <div className="min-h-dvh bg-surface px-4 py-8 text-ink print:p-0">
      <div className="no-print mx-auto mb-4 flex max-w-[800px] justify-end gap-2">
        <button type="button" className="btn btn-accent" onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </div>
      <article className="print-sheet mx-auto flex max-w-[800px] flex-col gap-10 rounded-[20px] border border-line p-12">
        <header className="flex flex-wrap items-start justify-between gap-6">
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-semibold tracking-[0.08em] text-muted uppercase">
              Invoice
            </span>
            <h1 className="m-0 text-[36px] leading-none font-bold tracking-[-0.03em]">
              {invoiceLabel(invoice)}
            </h1>
            {invoice.state === "void" && (
              <span className="mt-2 w-fit rounded-full bg-[rgb(var(--bw-bad-rgb)/0.14)] px-3 py-1 text-[13px] font-semibold text-bad">
                Void
              </span>
            )}
          </div>
          <dl className="m-0 grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-[14px]">
            <dt className="text-muted">Issued</dt>
            <dd className="m-0 font-medium" suppressHydrationWarning>
              {invoice.issuedOn ? formatFullDay(invoice.issuedOn) : "Not yet"}
            </dd>
            <dt className="text-muted">Due</dt>
            <dd className="m-0 font-medium" suppressHydrationWarning>
              {invoice.dueOn ? formatFullDay(invoice.dueOn) : "On receipt"}
            </dd>
            <dt className="text-muted">Status</dt>
            <dd className="m-0 font-medium">{stateWords[invoice.state]}</dd>
          </dl>
        </header>

        <section className="grid gap-6 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-semibold text-muted">From</span>
            <span className="text-[17px] font-semibold">{invoice.from}</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-semibold text-muted">Bill to</span>
            <span className="text-[17px] font-semibold">{invoice.company.name}</span>
            {invoice.project && (
              <span className="text-[14px] text-muted">For {invoice.project.name}</span>
            )}
          </div>
        </section>

        <table className="w-full border-collapse text-[15px]">
          <thead>
            <tr className="text-left text-[13px] text-muted">
              <th className="border-b border-line pb-2 font-semibold">Description</th>
              <th className="border-b border-line pb-2 text-right font-semibold">Quantity</th>
              <th className="border-b border-line pb-2 text-right font-semibold">Unit price</th>
              <th className="border-b border-line pb-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.id} className="border-b border-line">
                <td className="py-3 pr-3 [overflow-wrap:anywhere]">{line.description}</td>
                <td className="py-3 text-right tabular-nums">{line.quantity}</td>
                <td className="py-3 text-right tabular-nums" suppressHydrationWarning>
                  {money(line.unitPriceMinor)}
                </td>
                <td className="py-3 text-right tabular-nums" suppressHydrationWarning>
                  {money(line.amountMinor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="ml-auto grid w-full max-w-[300px] grid-cols-[1fr_auto] gap-y-2 text-[15px] tabular-nums">
          <span className="text-muted">Total</span>
          <span className="text-right font-semibold" suppressHydrationWarning>
            {money(invoice.totalMinor)}
          </span>
          {invoice.paidMinor > 0 && (
            <>
              <span className="text-muted">Paid</span>
              <span className="text-right" suppressHydrationWarning>
                −{money(invoice.paidMinor)}
              </span>
            </>
          )}
          <span className="border-t border-ink pt-2 text-[17px] font-bold">Amount due</span>
          <span
            className="border-t border-ink pt-2 text-right text-[17px] font-bold"
            suppressHydrationWarning
          >
            {money(invoice.state === "draft" ? invoice.totalMinor : invoice.dueMinor)}
          </span>
        </section>

        {invoice.notes && (
          <p className="m-0 text-[14px] whitespace-pre-wrap text-muted">{invoice.notes}</p>
        )}
      </article>
    </div>
  );
}
