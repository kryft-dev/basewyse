// Words for dates and money as every list shows them (docs/ux/README.md section 7).

export type DueTone = "late" | "soon" | "plain";

/** A due day in words and its tone, for a row's due lane. */
export interface Due {
  label: string;
  tone: DueTone;
}

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "2-digit",
});

/** A `YYYY-MM-DD` day as a local midnight Date. */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Whole days from today to `day`: 0 today, 1 tomorrow, -2 two days ago. */
export function daysFromToday(day: string | Date, now = new Date()): number {
  const date = typeof day === "string" ? parseDay(day) : startOfDay(day);
  return Math.round((date.getTime() - startOfDay(now).getTime()) / 86_400_000);
}

/**
 * A due day as a list reads it: "2d late", "today", "tomorrow", "Fri" within the week, then
 * "12 Dec", and "12 Dec 27" in another year. The tone is red when late and amber within two days.
 * A closed item is never late: pass `closed` and the tone stays plain.
 */
export function dueDay(
  day: string | null | undefined,
  { now = new Date(), closed = false }: { now?: Date; closed?: boolean } = {},
): Due {
  if (!day) {
    return { label: "", tone: "plain" };
  }
  const days = daysFromToday(day, now);
  const date = parseDay(day);
  const tone: DueTone = closed ? "plain" : days < 0 ? "late" : days <= 2 ? "soon" : "plain";
  let label: string;
  if (days < 0 && !closed) {
    label = `${-days}d late`;
  } else if (days === 0) {
    label = "today";
  } else if (days === 1) {
    label = "tomorrow";
  } else if (days > 1 && days < 7) {
    label = WEEKDAY.format(date);
  } else if (date.getFullYear() === now.getFullYear()) {
    label = DAY_MONTH.format(date);
  } else {
    label = DAY_MONTH_YEAR.format(date);
  }
  return { label, tone };
}

/** How long ago, short: "now", "5m", "3h", "2d", "3w", then "12 Dec". */
export function age(date: Date | string, now = new Date()): string {
  const then = typeof date === "string" ? new Date(date) : date;
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) {
    return "now";
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days}d`;
  }
  if (days < 28) {
    return `${Math.floor(days / 7)}w`;
  }
  return then.getFullYear() === now.getFullYear()
    ? DAY_MONTH.format(then)
    : DAY_MONTH_YEAR.format(then);
}

const moneyFormats = new Map<string, Intl.NumberFormat>();

function moneyFormat(currency: string, fraction: boolean) {
  const key = `${currency}:${fraction}`;
  let format = moneyFormats.get(key);
  if (!format) {
    try {
      format = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency,
        minimumFractionDigits: fraction ? 2 : 0,
        maximumFractionDigits: fraction ? 2 : 0,
      });
    } catch {
      format = new Intl.NumberFormat("en-US", {
        minimumFractionDigits: fraction ? 2 : 0,
        maximumFractionDigits: fraction ? 2 : 0,
      });
    }
    moneyFormats.set(key, format);
  }
  return format;
}

/**
 * Money from minor units: `money(480000, "USD")` is "$4,800.00"; `{ whole: true }` drops the
 * cents ("$4,800"), `{ compact: true }` shortens ("$4.8k", "$1.2m") for legends and margins.
 */
export function money(
  minor: number,
  currency = "USD",
  { whole = false, compact = false }: { whole?: boolean; compact?: boolean } = {},
): string {
  const major = minor / 100;
  if (compact && Math.abs(major) >= 1000) {
    const [value, suffix] =
      Math.abs(major) >= 1_000_000 ? [major / 1_000_000, "m"] : [major / 1000, "k"];
    const symbol = moneyFormat(currency, false)
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value;
    const digits = Math.abs(value) >= 100 ? 0 : 1;
    return `${value < 0 ? "-" : ""}${symbol ?? ""}${Math.abs(value).toFixed(digits).replace(/\.0$/, "")}${suffix}`;
  }
  return moneyFormat(currency, !whole).format(major);
}

/** A task's key: "#214". */
export const taskKey = (number: number) => `#${number}`;

/** A deal's key: "D-17". */
export const dealKey = (number: number) => `D-${number}`;

/** An invoice's key: "INV-0042", or "Draft" before it has a number. */
export const invoiceKey = (number: number | null) =>
  number === null ? "Draft" : `INV-${String(number).padStart(4, "0")}`;

/** Two letters for a name: "Sara Kim" → "SK", "Hammad" → "HA". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "";
  const last = parts.length > 1 ? (parts.at(-1) ?? "") : "";
  return ((first[0] ?? "") + (last ? last[0] : (first[1] ?? ""))).toUpperCase();
}

/** "1 task", "3 tasks". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
