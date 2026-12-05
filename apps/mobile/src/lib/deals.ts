// Deals (CONTEXT.md: Deal, Stage, Pipeline): words for their stages and how their money reads.
import type { ApiClient } from "./api";
import type { Palette } from "./theme";

export type Deal = Awaited<ReturnType<ApiClient["deal"]["list"]>>[number];
export type DealPage = Awaited<ReturnType<ApiClient["deal"]["get"]>>;
export type Stage = Deal["stage"];

export type Pipeline = Awaited<ReturnType<ApiClient["pipeline"]["get"]>>;
export type BoardStage = Pipeline["stages"][number];

/** A won deal whose project has started stays where it is. */
export const hasStarted = (deal: Pick<Deal, "outcome" | "project">) =>
  deal.outcome === "won" && deal.project !== null;

/**
 * A stage's colours: won green, lost grey, and open stages darkening from grey to ink as they get
 * likelier to win.
 */
export function stageTone(stage: Pick<Stage, "kind" | "probability">, colors: Palette) {
  if (stage.kind === "won") {
    return { backgroundColor: colors.goodTint(0.14), color: colors.good, dot: colors.goodDot };
  }
  if (stage.kind === "lost") {
    return { backgroundColor: colors.fg(0.07), color: colors.muted, dot: colors.fg(0.18) };
  }
  if (stage.probability >= 50) {
    return { backgroundColor: colors.ink, color: colors.onInk, dot: colors.ink };
  }
  if (stage.probability >= 15) {
    return { backgroundColor: colors.fg(0.14), color: colors.ink, dot: colors.fg(0.45) };
  }
  return { backgroundColor: colors.fg(0.07), color: colors.ink, dot: colors.fg(0.3) };
}

/**
 * ISO 4217 exponents where they are not 2, as the books keep them (packages/db/src/currencies.ts).
 * CLDR, which number formatting follows, shows PKR without decimals; the amounts keep paisa.
 */
const NOT_TWO = new Map<string, number>(
  Object.entries({
    BIF: 0,
    CLP: 0,
    DJF: 0,
    GNF: 0,
    ISK: 0,
    JPY: 0,
    KMF: 0,
    KRW: 0,
    PYG: 0,
    RWF: 0,
    UGX: 0,
    UYI: 0,
    VND: 0,
    VUV: 0,
    XAF: 0,
    XOF: 0,
    XPF: 0,
    BHD: 3,
    IQD: 3,
    JOD: 3,
    KWD: 3,
    LYD: 3,
    OMR: 3,
    TND: 3,
    CLF: 4,
    UYW: 4,
  }),
);

function minorDigits(currency: string) {
  return NOT_TWO.get(currency) ?? 2;
}

/** An amount in whole units of its currency, such as "$12,000". Integer minor units in (ADR 0001). */
export function formatMoney(minor: number, currency: string) {
  const major = minor / 10 ** minorDigits(currency);
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
    }).format(major);
  } catch {
    return `${Math.round(major).toLocaleString()} ${currency}`;
  }
}

/** The sum of some deals, one amount per currency: "$12,000 + €3,000". Null when there are none. */
export function totalOf(deals: ReadonlyArray<Pick<Deal, "valueMinor" | "currency">>) {
  const sums = new Map<string, number>();
  for (const deal of deals) {
    sums.set(deal.currency, (sums.get(deal.currency) ?? 0) + deal.valueMinor);
  }
  if (sums.size === 0) {
    return null;
  }
  // Hermes has no toSorted yet, and the array is a fresh copy anyway.
  return [...sums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, minor]) => formatMoney(minor, currency))
    .join(" + ");
}

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A calendar day, `YYYY-MM-DD`, as "18 Dec". */
export function formatDay(day: string) {
  const [, month, date] = day.split("-").map(Number);
  return `${date} ${months[month - 1] ?? ""}`;
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}
