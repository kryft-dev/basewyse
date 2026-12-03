// Deals (CONTEXT.md: Deal, Stage, Pipeline): words for their stages and how their money reads.
import type { ApiClient } from "./api";

export type Deal = Awaited<ReturnType<ApiClient["deal"]["list"]>>[number];
export type DealPage = Awaited<ReturnType<ApiClient["deal"]["get"]>>;
export type Stage = Deal["stage"];

export const STAGES = ["lead", "contacted", "proposal", "won", "lost"] as const;
export const OPEN_STAGES = ["lead", "contacted", "proposal"] as const;
export type OpenStage = (typeof OPEN_STAGES)[number];

export const stageWords = {
  lead: "Lead",
  contacted: "Contacted",
  proposal: "Proposal",
  won: "Won",
  lost: "Lost",
} as const satisfies Record<Stage, string>;

/** A won deal whose project has started stays where it is. */
export const hasStarted = (deal: Pick<Deal, "stage" | "project">) =>
  deal.stage === "won" && deal.project !== null;

/** Owners and admins run the whole workspace, and start the project a won deal becomes. */
export const leadsWorkspace = (role: string) =>
  role.split(",").some((one) => ["owner", "admin"].includes(one.trim()));

const digitsByCurrency = new Map<string, number>();

function minorDigits(currency: string) {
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
