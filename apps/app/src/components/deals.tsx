// Money and day helpers older pages share: integer minor units with the currency beside them
// (ADR 0001), and calendar days. The Sales pages live in components/sales/.
import { minorDigitsOf } from "@basewyse/db/currencies";

/** How many minor units a currency has: 2 for USD, 0 for JPY. */
export function minorDigits(currency: string) {
  return minorDigitsOf(currency);
}

/** An amount for people to read. `whole` drops the cents, for cards and totals. */
export function formatMoney(minor: number, currency: string, whole = false) {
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

/** Reads an amount someone typed, such as "12,500.50", as minor units. Null if it is not one. */
export function toMinor(text: string, currency: string): number | null {
  const cleaned = text.replaceAll(/[\s,]/g, "");
  if (cleaned === "") {
    return 0;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value * 10 ** minorDigits(currency));
}

/** Minor units as the plain number a person would type back, "12500.5". */
export const toMajorText = (minor: number, currency: string) =>
  minor === 0 ? "" : String(minor / 10 ** minorDigits(currency));

const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayYearFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** A calendar day, `YYYY-MM-DD`, as "18 Dec", with the year when it is not this year. */
export function formatDay(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  return date.getUTCFullYear() === new Date().getUTCFullYear()
    ? dayFormat.format(date)
    : dayYearFormat.format(date);
}
