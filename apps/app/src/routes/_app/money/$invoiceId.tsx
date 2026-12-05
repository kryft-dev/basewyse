import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { formatDay, formatMoney } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import {
  dayFromToday,
  invoiceLabel,
  LinesEditor,
  linesFrom,
  legWords,
  methodWords,
  readLines,
  RecordPaymentDialog,
  StatePill,
  VoidDialog,
} from "#/components/money.tsx";
import type { InvoicePage as Page, LineDraft } from "#/components/money.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { when } from "#/components/tasks.tsx";
import { ClientLink } from "#/components/client-link.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/money/$invoiceId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.invoice.get.queryOptions({ input: { id: params.invoiceId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData ? invoiceLabel(loaderData) : "Invoice"} · Basewyse` }],
  }),
  component: InvoicePage,
  errorComponent: InvoiceMissing,
});

function InvoicePage() {
  const { invoiceId } = Route.useParams();
  const page = useQuery(orpc.invoice.get.queryOptions({ input: { id: invoiceId } }));
  const [paying, setPaying] = useState(false);
  const [voiding, setVoiding] = useState(false);
  if (!page.data) {
    return null;
  }
  const invoice = page.data;
  const open = invoice.state === "sent" || invoice.state === "partly_paid";

  return (
    <>
      <Link
        to="/finance"
        search={{ tab: "invoices" }}
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Finance
      </Link>

      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            <ClientLink company={invoice.company} />
            {invoice.project ? ` · ${invoice.project.name}` : ""}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em]">
            {invoice.state === "draft" ? "Draft invoice" : invoiceLabel(invoice)}
          </h1>
        </div>
        {invoice.state !== "draft" && (
          <div className="ml-1 self-end pb-1.5">
            <StatePill invoice={invoice} />
          </div>
        )}
        <LiveBadge />
      </header>

      <section aria-label="Actions" className="flex flex-wrap items-center gap-2">
        {invoice.state === "draft" && <SendButton invoice={invoice} />}
        {open && (
          <button type="button" className="btn btn-accent" onClick={() => setPaying(true)}>
            <Icon name="check" size={17} />
            Record a payment
          </button>
        )}
        {invoice.state !== "draft" && (
          <a
            href={`/print/invoices/${invoice.id}`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-glass text-ink no-underline"
          >
            <Icon name="print" size={16} />
            Print or save as PDF
          </a>
        )}
        {(invoice.state === "draft" || (invoice.state === "sent" && invoice.paidMinor === 0)) && (
          <button type="button" className="btn btn-glass" onClick={() => setVoiding(true)}>
            <Icon name="close" size={16} />
            Void
          </button>
        )}
        {invoice.state === "draft" && (
          <p className="m-0 basis-full text-sm text-muted">
            Sending gives it the next number and shows it in the client&rsquo;s portal. No email is
            sent yet.
          </p>
        )}
      </section>

      <Totals invoice={invoice} />

      {invoice.state === "draft" ? (
        <DraftEditor
          // Start the form afresh whenever someone saves the draft, here or elsewhere.
          key={invoice.lines.map((one) => one.id).join() + invoice.notes + invoice.dueOn}
          invoice={invoice}
        />
      ) : (
        <Lines invoice={invoice} />
      )}

      {invoice.payments.length > 0 && <Payments invoice={invoice} />}
      {invoice.entries.length > 0 && <Ledger invoice={invoice} />}

      <RecordPaymentDialog invoice={invoice} open={paying} onClose={() => setPaying(false)} />
      <VoidDialog invoice={invoice} open={voiding} onClose={() => setVoiding(false)} />
    </>
  );
}

function SendButton({ invoice }: { invoice: Page }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  return (
    <form className="contents" onSubmit={(event) => event.preventDefault()}>
      <SubmitButton
        className="btn btn-accent"
        onSubmit={async () => {
          setError(null);
          try {
            await client.invoice.send({ id: invoice.id });
            await queryClient.invalidateQueries();
          } catch {
            setError(
              invoice.totalMinor > 0
                ? "Could not send it. Try again."
                : "Add a line with an amount first.",
            );
          }
        }}
      >
        <Icon name="send" size={17} />
        Send invoice
      </SubmitButton>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
    </form>
  );
}

function Totals({ invoice }: { invoice: Page }) {
  const facts: Array<[string, string, boolean?]> = [
    ["Total", formatMoney(invoice.totalMinor, invoice.currency)],
  ];
  if (invoice.state !== "draft" && invoice.state !== "void") {
    facts.push(
      ["Paid", formatMoney(invoice.paidMinor, invoice.currency)],
      ["Owed", formatMoney(invoice.dueMinor, invoice.currency), invoice.overdue],
    );
  }
  return (
    <section
      aria-label="Totals"
      className="glass glass-card flex flex-wrap items-end gap-x-10 gap-y-4 px-6 py-5"
    >
      {facts.map(([label, value, hot]) => (
        <div key={label} className="flex flex-col gap-1">
          <span className="text-sm font-semibold text-muted">{label}</span>
          <span
            className={`text-[26px] leading-tight font-bold tracking-[-0.02em] tabular-nums ${hot ? "text-bad" : ""}`}
            suppressHydrationWarning
          >
            {value}
          </span>
        </div>
      ))}
      <dl className="m-0 ml-auto grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-[14px]">
        {invoice.issuedOn && (
          <>
            <dt className="text-muted">Issued</dt>
            <dd className="m-0 font-medium" suppressHydrationWarning>
              {formatDay(invoice.issuedOn)}
            </dd>
          </>
        )}
        {invoice.dueOn && (
          <>
            <dt className="text-muted">Due</dt>
            <dd
              className={`m-0 font-medium ${invoice.overdue ? "text-bad" : ""}`}
              suppressHydrationWarning
            >
              {formatDay(invoice.dueOn)}
              {invoice.overdue ? " · overdue" : ""}
            </dd>
          </>
        )}
        <dt className="text-muted">Currency</dt>
        <dd className="m-0 font-medium">{invoice.currency}</dd>
        {invoice.voidReason && (
          <>
            <dt className="text-muted">Voided</dt>
            <dd className="m-0 font-medium [overflow-wrap:anywhere]">{invoice.voidReason}</dd>
          </>
        )}
      </dl>
    </section>
  );
}

function Lines({ invoice }: { invoice: Page }) {
  return (
    <section aria-label="Lines" className="glass glass-card flex flex-col gap-3 p-6">
      <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">Lines</h2>
      <table className="w-full border-collapse text-[15px]">
        <thead>
          <tr className="text-left text-[13px] text-muted">
            <th className="pb-2 font-semibold">Description</th>
            <th className="pb-2 text-right font-semibold">Quantity</th>
            <th className="pb-2 text-right font-semibold">Unit price</th>
            <th className="pb-2 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line) => (
            <tr key={line.id} className="border-t border-line">
              <td className="py-3 pr-3 [overflow-wrap:anywhere]">{line.description}</td>
              <td className="py-3 text-right tabular-nums">{line.quantity}</td>
              <td className="py-3 text-right tabular-nums" suppressHydrationWarning>
                {formatMoney(line.unitPriceMinor, invoice.currency)}
              </td>
              <td className="py-3 text-right font-semibold tabular-nums" suppressHydrationWarning>
                {formatMoney(line.amountMinor, invoice.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {invoice.notes && (
        <p className="m-0 text-[15px] whitespace-pre-wrap text-muted">{invoice.notes}</p>
      )}
    </section>
  );
}

function DraftEditor({ invoice }: { invoice: Page }) {
  const queryClient = useQueryClient();
  const [lines, setLines] = useState<Array<LineDraft>>(linesFrom(invoice));
  const [dueOn, setDueOn] = useState(invoice.dueOn ?? "");
  const [notes, setNotes] = useState(invoice.notes);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      aria-label="Draft"
      className="glass glass-card flex flex-col gap-4 p-6"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]">Draft</h2>
        <span className="text-[13px] text-muted">
          Change anything until you send it. Then it is fixed.
        </span>
      </div>
      <LinesEditor lines={lines} currency={invoice.currency} onChange={setLines} />
      <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <Field>
          <FieldLabel className="label">Due on</FieldLabel>
          <Input
            type="date"
            min={dayFromToday(0)}
            value={dueOn}
            onValueChange={(next) => setDueOn(next)}
            className="control"
          />
        </Field>
        <Field>
          <FieldLabel className="label">Notes</FieldLabel>
          <Textarea
            rows={2}
            maxLength={5000}
            value={notes}
            onValueChange={(next) => setNotes(next)}
            className="control !h-auto min-h-[72px] resize-y py-3 leading-relaxed"
          />
        </Field>
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton
          className="btn btn-ink"
          onSubmit={async () => {
            setError(null);
            const read = readLines(lines, invoice.currency);
            if (!read.ok) {
              setError(read.error);
              return;
            }
            try {
              await client.invoice.update({
                id: invoice.id,
                lines: read.lines,
                dueOn: dueOn || null,
                notes,
              });
              await queryClient.invalidateQueries();
            } catch {
              setError("Could not save the draft. Try again.");
            }
          }}
        >
          Save draft
        </SubmitButton>
      </div>
    </form>
  );
}

function Payments({ invoice }: { invoice: Page }) {
  return (
    <section aria-label="Payments" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">Payments · {invoice.payments.length}</h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {invoice.payments.map((one, index) => (
          <li
            key={one.id}
            className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-4 ${index > 0 ? "border-t border-line" : ""}`}
          >
            <span
              aria-hidden="true"
              className="grid size-9 flex-none place-items-center rounded-full bg-[rgb(var(--bw-good-rgb)/0.16)]"
            >
              <Icon name="check" size={16} color="var(--bw-good-ink)" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[15px] font-semibold" suppressHydrationWarning>
                {formatMoney(one.amountMinor, invoice.currency)} · {methodWords[one.method]}
              </span>
              <span className="text-[13px] text-muted" suppressHydrationWarning>
                Received {formatDay(one.receivedOn)}
                {one.route ? ` · ${one.route}` : ""}
                {one.reference ? ` · ${one.reference}` : ""} · recorded by {one.recordedBy.name}{" "}
                {when(one.createdAt)}
              </span>
            </span>
            {one.legs.length > 0 && (
              <ol
                aria-label="Route"
                className="m-0 mt-2 flex w-full list-none flex-col gap-1 rounded-[14px] bg-[rgb(var(--bw-fg-rgb)/0.04)] p-3 text-sm"
              >
                <li className="flex justify-between gap-3">
                  <span className="font-semibold">Client paid</span>
                  <span className="tabular-nums" suppressHydrationWarning>
                    {formatMoney(one.amountMinor, invoice.currency, false)}
                  </span>
                </li>
                {one.legs.map((leg, at) => (
                  <li key={at} className="flex justify-between gap-3 text-muted">
                    <span>
                      {legWords[leg.kind]}
                      {leg.account ? ` → ${leg.account}` : ""}
                      {leg.rate ? ` at ${leg.rate}` : ""}
                    </span>
                    <span className="tabular-nums" suppressHydrationWarning>
                      {leg.kind === "conversion"
                        ? `${formatMoney(leg.amountMinor, leg.currency, false)} → ${formatMoney(leg.toMinor ?? 0, leg.toCurrency ?? leg.currency, false)}`
                        : `−${formatMoney(leg.amountMinor, leg.currency, false)}`}
                    </span>
                  </li>
                ))}
                {one.net && (
                  <li className="flex justify-between gap-3 border-t border-line pt-1">
                    <span className="font-semibold">
                      Landed{one.account ? ` in ${one.account}` : ""}
                    </span>
                    <span className="font-semibold tabular-nums" suppressHydrationWarning>
                      {formatMoney(one.net.amountMinor, one.net.currency, false)}
                    </span>
                  </li>
                )}
                {one.fxBaseMinor !== null && one.fxBaseMinor !== 0 && (
                  <li className="flex justify-between gap-3 text-muted">
                    <span>Exchange {one.fxBaseMinor > 0 ? "gain" : "loss"}, in base</span>
                    <span className="tabular-nums">
                      {one.fxBaseMinor > 0 ? "+" : "−"}
                      {(Math.abs(one.fxBaseMinor) / 100).toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                      })}
                    </span>
                  </li>
                )}
              </ol>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the invoice posted to the ledger: every entry and its lines, debits then credits. */
function Ledger({ invoice }: { invoice: Page }) {
  return (
    <section aria-label="Ledger" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">In the ledger</h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {invoice.entries.map((entry, index) => (
          <li
            key={entry.id}
            className={`flex flex-col gap-2 px-5 py-4 ${index > 0 ? "border-t border-line" : ""}`}
          >
            <span className="flex flex-wrap items-baseline gap-x-3 text-[14px]">
              <span className="font-semibold [overflow-wrap:anywhere]">{entry.memo}</span>
              <span className="text-muted" suppressHydrationWarning>
                {formatDay(entry.postedOn)}
              </span>
              {entry.reversesId && (
                <span className="rounded-full bg-[rgb(var(--bw-fg-rgb)/0.07)] px-2 py-0.5 text-xs font-semibold">
                  Reversal
                </span>
              )}
            </span>
            <table className="w-full max-w-[560px] border-collapse text-[14px] tabular-nums">
              <thead>
                <tr className="text-[12px] text-muted">
                  <th className="sr-only">Account</th>
                  <th className="w-[130px] pb-1 text-right font-semibold">Debit</th>
                  <th className="w-[130px] pb-1 text-right font-semibold">Credit</th>
                </tr>
              </thead>
              <tbody>
                {entry.lines.map((line) => (
                  <tr key={`${line.account}${line.amountMinor}`}>
                    <td className={`py-0.5 ${line.amountMinor < 0 ? "pl-6" : ""}`}>
                      {line.account}
                    </td>
                    <td className="w-[130px] py-0.5 text-right" suppressHydrationWarning>
                      {line.amountMinor > 0 ? formatMoney(line.amountMinor, line.currency) : ""}
                    </td>
                    <td className="w-[130px] py-0.5 text-right" suppressHydrationWarning>
                      {line.amountMinor < 0 ? formatMoney(-line.amountMinor, line.currency) : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </li>
        ))}
      </ul>
    </section>
  );
}

function InvoiceMissing() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This invoice is not here</p>
      <p className="mt-1.5 mb-4 text-[15px] text-muted">
        It may be in another workspace, or money is not yours to see here.
      </p>
      <Link
        to="/finance"
        search={{ tab: "invoices" }}
        className="btn btn-glass btn-small text-ink no-underline"
      >
        Finance
      </Link>
    </div>
  );
}
