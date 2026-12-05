// Money (CONTEXT.md: Invoice, Payment): invoice states and words, amounts per currency, and the
// glass choice pill the older forms share. The Finance dashboard has its own in components/finance.
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { formatMoney } from "./deals.tsx";
import { Icon } from "./icons.tsx";

export type Invoice = Awaited<ReturnType<ApiClient["invoice"]["list"]>>["invoices"][number];
export type InvoicePage = Awaited<ReturnType<ApiClient["invoice"]["get"]>>;
export type InvoiceState = Invoice["state"];
export type Amount = { currency: string; minor: number };

export const stateWords = {
  draft: "Draft",
  sent: "Sent",
  partly_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
} as const satisfies Record<InvoiceState, string>;

const stateTones = {
  draft: "bg-[rgb(20_20_22/0.07)] text-ink",
  sent: "bg-[rgb(120_170_230/0.22)] text-[#1F4E86]",
  partly_paid: "bg-[rgb(255_177_120/0.3)] text-[#8A4B12]",
  paid: "bg-[rgb(43_163_107/0.14)] text-[#1E7A4F]",
  void: "bg-[rgb(20_20_22/0.07)] text-muted",
} as const satisfies Record<InvoiceState, string>;

/** An invoice's state as a rounded pill; overdue shows instead of sent or partly paid. */
export function StatePill({ invoice }: { invoice: Pick<Invoice, "state" | "overdue"> }) {
  if (invoice.overdue) {
    return (
      <span className="inline-flex h-6 items-center rounded-full bg-[rgb(242_84_45/0.14)] px-2.5 text-xs font-semibold whitespace-nowrap text-accent-ink">
        Overdue
      </span>
    );
  }
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap ${stateTones[invoice.state]}`}
    >
      {stateWords[invoice.state]}
    </span>
  );
}

/** INV-0007, or "Draft" before it is sent. */
export const invoiceLabel = (invoice: Pick<Invoice, "number">) =>
  invoice.number === null ? "Draft" : `INV-${String(invoice.number).padStart(4, "0")}`;

/** Amounts in several currencies, never added together: "$1,200 + €300", or a dash. */
export function formatAmounts(amounts: ReadonlyArray<Amount>, whole = true) {
  if (amounts.length === 0) {
    return formatMoney(0, "USD", whole);
  }
  return amounts.map((one) => formatMoney(one.minor, one.currency, whole)).join(" + ");
}

export const methodWords = {
  bank_transfer: "Bank transfer",
  stripe: "Stripe",
  cash: "Cash",
  other: "Other",
} as const;
export const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "AED", "CAD", "AUD", "INR"] as const;

const fullDayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** A calendar day with its year, "3 December 2026", for what is printed and kept. */
export const formatFullDay = (day: string) => fullDayFormat.format(new Date(`${day}T00:00:00Z`));

/** A choice from a short list, as a glass pill that opens a menu. */
export function Choice({
  label,
  id,
  value,
  shown,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  id: string;
  value: string;
  shown?: string;
  options: ReadonlyArray<{ value: string; label: ReactNode }>;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const current = options.find((one) => one.value === value);
  return (
    <div>
      <span className="label" id={id}>
        {label}
      </span>
      <Menu>
        <MenuTrigger
          className="control flex cursor-pointer items-center justify-between gap-2 text-left"
          aria-labelledby={id}
        >
          <span className={`truncate ${current ? "" : "text-muted"}`}>
            {shown ?? current?.label ?? placeholder}
          </span>
          <Icon name="chevron" size={16} />
        </MenuTrigger>
        <MenuContent
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="glass glass-card z-50 max-h-[320px] min-w-[200px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
        >
          <MenuRadioGroup value={value} onValueChange={(next: string) => onChange(next)}>
            {options.map((one) => (
              <MenuRadioItem closeOnSelect key={one.value} value={one.value} className="menu-item">
                {one.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );
}
