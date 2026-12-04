// Money (CONTEXT.md: Invoice, Payment): words for invoice states and how amounts read.
// Amounts are integer minor units with their currency beside them, never converted (ADR 0001).
import type { ApiClient } from "./api";

export type Invoice = Awaited<ReturnType<ApiClient["invoice"]["list"]>>["invoices"][number];
export type InvoicePage = Awaited<ReturnType<ApiClient["invoice"]["get"]>>;
export type MoneySummary = Awaited<ReturnType<ApiClient["money"]["summary"]>>;
export type InvoiceState = Invoice["state"];
export type Amount = { currency: string; minor: number };

export const stateWords = {
  draft: "Draft",
  sent: "Sent",
  partly_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
} as const satisfies Record<InvoiceState, string>;

/** The currencies the forms offer, as on the web. The API takes any three-letter code. */
export const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "AED", "CAD", "AUD", "INR"] as const;

export const METHODS = ["bank_transfer", "stripe", "cash", "other"] as const;
export type Method = (typeof METHODS)[number];
export const methodWords = {
  bank_transfer: "Bank",
  stripe: "Stripe",
  cash: "Cash",
  other: "Other",
} as const satisfies Record<Method, string>;

const digitsByCurrency = new Map<string, number>();

export function minorDigits(currency: string) {
  let digits = digitsByCurrency.get(currency);
  if (digits === undefined) {
    try {
      digits =
        new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
          .maximumFractionDigits ?? 2;
    } catch {
      digits = 2;
    }
    digitsByCurrency.set(currency, digits);
  }
  return digits;
}

/** An amount with its cents, such as "$1,749.00"; `whole` drops them, for big figures. */
export function formatAmount(minor: number, currency: string, whole = false) {
  const digits = minorDigits(currency);
  const major = minor / 10 ** digits;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: whole ? 0 : digits,
      maximumFractionDigits: whole ? 0 : digits,
    }).format(major);
  } catch {
    return `${major.toFixed(whole ? 0 : digits)} ${currency}`;
  }
}

/** Amounts in several currencies, never added together: "$1,200 + €300". */
export function formatAmounts(amounts: ReadonlyArray<Amount>) {
  if (amounts.length === 0) {
    return formatAmount(0, "USD", true);
  }
  return amounts.map((one) => formatAmount(one.minor, one.currency, true)).join(" + ");
}

/** Reads an amount someone typed, "1,749.50", as minor units. Null if it is not one. */
export function toMinor(text: string, currency: string): number | null {
  const cleaned = text.replaceAll(/[\s,]/g, "");
  if (cleaned === "") {
    return null;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value * 10 ** minorDigits(currency));
}

/** Minor units as the plain number a person would type, "1749.5". */
export const toMajorText = (minor: number, currency: string) =>
  String(minor / 10 ** minorDigits(currency));

/** INV-0007, or "Draft" before it is sent. */
export const invoiceLabel = (invoice: Pick<Invoice, "number">) =>
  invoice.number === null ? "Draft" : `INV-${String(invoice.number).padStart(4, "0")}`;

/** Today, `YYYY-MM-DD`, in UTC like the server. */
export const today = () => new Date().toISOString().slice(0, 10);
