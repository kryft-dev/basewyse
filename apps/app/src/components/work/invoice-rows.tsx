// Invoices as rows, and their totals, for the pages that list a project's or a client's money.
import type { ReactNode } from "react";

import { dueDay, invoiceKey, money } from "#/lib/format.ts";
import type { ListRowProps } from "#/lib/keys/index.ts";
import type { client } from "#/lib/orpc.ts";
import { Glyph } from "#/ui/icons.tsx";
import { Row } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";

export type InvoiceSummary = Awaited<ReturnType<typeof client.invoice.list>>["invoices"][number];

/** Sums in several currencies, joined: "$4,800 + €900". */
const words = (map: ReadonlyMap<string, number>) =>
  [...map]
    .flatMap(([currency, minor]) => (minor === 0 ? [] : [money(minor, currency, { whole: true })]))
    .join(" + ");

/** Invoiced, paid and owed, in each currency, joined: "$4,800 + €900". */
export function sumInvoices(invoices: ReadonlyArray<InvoiceSummary>) {
  const sums = { invoiced: new Map<string, number>(), paid: new Map<string, number>() };
  const owed = new Map<string, number>();
  let late = false;
  for (const one of invoices) {
    if (one.state === "draft" || one.state === "void") {
      continue;
    }
    sums.invoiced.set(one.currency, (sums.invoiced.get(one.currency) ?? 0) + one.totalMinor);
    sums.paid.set(one.currency, (sums.paid.get(one.currency) ?? 0) + one.paidMinor);
    if (one.dueMinor > 0) {
      owed.set(one.currency, (owed.get(one.currency) ?? 0) + one.dueMinor);
    }
    late ||= one.overdue;
  }
  return {
    invoiced: words(sums.invoiced),
    paid: words(sums.paid),
    owed: words(owed),
    late,
  };
}

export const invoiceStateWords: Record<InvoiceSummary["state"], string> = {
  draft: "Draft",
  sent: "Sent",
  partly_paid: "Part paid",
  paid: "Paid",
  void: "Void",
};

/** One invoice as a row: key, state, who for, due, amount. */
export function InvoiceRow({
  invoice,
  rowProps,
  onOpen,
  meta,
}: {
  invoice: InvoiceSummary;
  rowProps: ListRowProps;
  onOpen: () => void;
  meta?: ReactNode;
}) {
  const closed = invoice.state === "paid" || invoice.state === "void" || invoice.state === "draft";
  return (
    <Row
      {...rowProps}
      onContextMenu={contextMenu([
        {
          id: "open",
          label: "Open",
          icon: <Glyph name="chevronRight" size={14} />,
          keys: "enter",
          onSelect: onOpen,
        },
      ])}
      itemKey={invoiceKey(invoice.number)}
      title={invoice.project?.name ?? invoice.company.name}
      sub={invoice.overdue ? "Late" : invoiceStateWords[invoice.state]}
      meta={meta}
      due={invoice.dueOn && !closed ? dueDay(invoice.dueOn) : { label: "", tone: "plain" }}
      dim={invoice.state === "void"}
      amount={
        <span className={invoice.overdue ? "text-bad" : undefined}>
          {money(invoice.totalMinor, invoice.currency, { whole: true })}
        </span>
      }
    />
  );
}
