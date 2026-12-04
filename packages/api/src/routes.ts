// Payment routes (CONTEXT.md, Payment route): the whole way money took from the client to the
// bank. A payment records the gross the client paid against the invoice, then each leg in order
// (a platform fee, a withdrawal fee, a conversion into another currency at its rate, a transfer
// fee, tax withheld), then the net that landed in a bank, cash or wallet account.
//
// The legs must add up: every fee and withholding is taken in the currency the money is in at
// that point and never more than is left, and a conversion takes all of what is left. What is
// left at the end is the net.
//
// What each leg is worth in base comes from the end backwards: the net at the day's rate (or as
// itself, if it landed in the base currency), and everything before a conversion at the rate the
// conversion implies. So fees taken in USD before the money became PKR are valued at the rate it
// was actually converted at. The receivable is settled at what the invoice was booked at, and the
// difference is the realised exchange gain or loss.
import { impliedRate, proportion, toBase } from "@basewyse/db/currencies";
import { legKind } from "@basewyse/db/schema";
import type { LegKind } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { Currency } from "./pipeline.ts";

export const LEG_KINDS = legKind.enumValues;

const Minor = z.number().int().min(1).max(10_000_000_000_000);

/** A leg as recorded: a fee or withholding taken, or a conversion. */
export const LegInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum(["platform_fee", "withdrawal_fee", "transfer_fee", "withholding", "other_fee"]),
    currency: Currency,
    amountMinor: Minor,
    /** The account it posts to; each kind has its own by default. */
    accountId: z.uuid().optional(),
    note: z.string().trim().max(200).default(""),
  }),
  z.object({
    kind: z.literal("conversion"),
    /** What went in: all of what was left, which it defaults to. */
    currency: Currency.optional(),
    amountMinor: Minor.optional(),
    toCurrency: Currency,
    toMinor: Minor,
    note: z.string().trim().max(200).default(""),
  }),
]);
export type LegInput = z.infer<typeof LegInput>;

/** One leg once the route adds up. */
export interface PlannedLeg {
  kind: LegKind;
  currency: string;
  amountMinor: number;
  toCurrency: string | null;
  toMinor: number | null;
  accountId: string | null;
  note: string;
  /** Which stage of the route it was taken in: 0 before any conversion. */
  stage: number;
}

export interface Plan {
  legs: Array<PlannedLeg>;
  /** The currency the money was in at each stage: [invoice currency, after 1st conversion, …]. */
  stages: Array<string>;
  net: { currency: string; amountMinor: number };
}

const refuse = (message: string) => new ORPCError("BAD_REQUEST", { message });

/** Checks the legs add up from the gross to a net, and says what each stage's currency was. */
export function planRoute(
  gross: { currency: string; amountMinor: number },
  legs: ReadonlyArray<LegInput>,
): Plan {
  let currency = gross.currency;
  let left = gross.amountMinor;
  const stages = [currency];
  const planned: Array<PlannedLeg> = [];
  for (const [index, leg] of legs.entries()) {
    const which = `Leg ${index + 1}`;
    if (leg.kind === "conversion") {
      if (leg.currency !== undefined && leg.currency !== currency) {
        throw refuse(`${which} converts ${leg.currency}, but the money is in ${currency} then.`);
      }
      if (leg.amountMinor !== undefined && leg.amountMinor !== left) {
        throw refuse(`${which} must convert all that is left at that point.`);
      }
      if (leg.toCurrency === currency) {
        throw refuse(`${which} converts ${currency} into itself.`);
      }
      planned.push({
        kind: "conversion",
        currency,
        amountMinor: left,
        toCurrency: leg.toCurrency,
        toMinor: leg.toMinor,
        accountId: null,
        note: leg.note,
        stage: stages.length - 1,
      });
      currency = leg.toCurrency;
      left = leg.toMinor;
      stages.push(currency);
      continue;
    }
    if (leg.currency !== currency) {
      throw refuse(`${which} is in ${leg.currency}, but the money is in ${currency} then.`);
    }
    if (leg.amountMinor >= left) {
      throw refuse(`${which} takes all that is left, or more.`);
    }
    left -= leg.amountMinor;
    planned.push({
      kind: leg.kind,
      currency,
      amountMinor: leg.amountMinor,
      toCurrency: null,
      toMinor: null,
      accountId: leg.accountId ?? null,
      note: leg.note,
      stage: stages.length - 1,
    });
  }
  return { legs: planned, stages, net: { currency, amountMinor: left } };
}

export interface ValuedRoute {
  /** What the gross was worth in base. */
  grossBase: number;
  netBase: number;
  /** Each leg's value in base, in order; a conversion's is what went in. */
  legBases: Array<number>;
  /** Each conversion's rate: what came out per one unit of what went in. */
  rates: Array<string | null>;
}

/**
 * Values a planned route in base. `netRate` is the day's rate for the net's currency, base per
 * one unit; it is not needed when the net is in base.
 */
export function valueRoute(plan: Plan, base: string, netRate: string | null): ValuedRoute {
  const last = plan.stages.length - 1;
  // value[k](x): what x minor units of stage k's currency are worth in base.
  const value: Array<(amount: number) => number> = [];
  value[last] = (amount) => {
    if (plan.stages[last] === base) {
      return amount;
    }
    if (netRate === null) {
      throw refuse(`Set an exchange rate for ${plan.stages[last]} first.`);
    }
    return toBase(amount, plan.stages[last], base, netRate);
  };
  const conversions = plan.legs.filter((leg) => leg.kind === "conversion");
  for (let stage = last - 1; stage >= 0; stage -= 1) {
    const conversion = conversions[stage];
    const next = value[stage + 1];
    const worth = next(conversion.toMinor ?? 0);
    value[stage] = (amount) => proportion(worth, amount, conversion.amountMinor);
  }
  const legBases = plan.legs.map((leg) => value[leg.stage](leg.amountMinor));
  const grossAmount =
    plan.legs.reduce(
      (sum, leg) => (leg.stage === 0 && leg.kind !== "conversion" ? sum + leg.amountMinor : sum),
      0,
    ) + (conversions[0]?.amountMinor ?? plan.net.amountMinor);
  return {
    grossBase: value[0](grossAmount),
    netBase: value[last](plan.net.amountMinor),
    legBases,
    rates: plan.legs.map((leg) =>
      leg.kind === "conversion" && leg.toCurrency && leg.toMinor
        ? impliedRate(leg.amountMinor, leg.currency, leg.toMinor, leg.toCurrency)
        : null,
    ),
  };
}
