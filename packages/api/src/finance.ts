// The books' settings and exchange rates (CONTEXT.md: Base currency, Reporting currency,
// Exchange rate; docs/adr/0001, amended for base currency).
//
// - Everyone on the team may read the settings: amounts are shown in base wherever money is.
// - Setting up the books (base and reporting currency, how advances are booked) needs
//   ledger.accounts.manage. The base currency is fixed once anything is posted.
// - Rates need fx.rates.manage to set; anyone who sees invoices or the ledger reads them.
import type { Transaction } from "@basewyse/db";
import { CURRENCY_CODE, RATE_PATTERN } from "@basewyse/db/currencies";
import { financeSettings, fxRate, journalLine } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { TAX_PACKS } from "@basewyse/db/tax";

import { settingsOf } from "./ledger.ts";
import { Currency, Day } from "./pipeline.ts";
import { requireAny, requirePermission, teamProcedure } from "./procedures.ts";

export const Settings = z.object({
  baseCurrency: z.string(),
  reportingCurrency: z.string(),
  advances: z.enum(["income", "liability"]),
  /** The tax pack followed, by country (packages/db/src/tax.ts), or null. Not tax advice. */
  taxCountry: z.string().nullable(),
  /** The workspace's own cash-payment limit in base, if stricter than the pack's. */
  cashLimitMinor: z.number().int().nullable(),
  /** Something is posted, so the base currency can no longer change. */
  baseFixed: z.boolean(),
});

const Rate = z.object({
  id: z.uuid(),
  currency: z.string(),
  on: z.string(),
  rate: z.string(),
  source: z.string(),
});

const RateText = z
  .string()
  .trim()
  .regex(RATE_PATTERN, "Write the rate as a number with up to ten decimals, such as 278.45.")
  .refine((value) => Number(value) > 0, "A rate is more than zero.");

/** What a procedure's context offers for reading the workspace. */
export interface InWorkspace {
  workspaceId: string;
  inWorkspace: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
}

async function readSettings(context: InWorkspace) {
  return context.inWorkspace(async (tx) => {
    const settings = await settingsOf(tx, context);
    const [extra] = await tx
      .select({
        taxCountry: financeSettings.taxCountry,
        cashLimitMinor: financeSettings.cashLimitMinor,
      })
      .from(financeSettings);
    const [posted] = await tx.select({ id: journalLine.id }).from(journalLine).limit(1);
    return {
      ...settings,
      taxCountry: extra?.taxCountry ?? null,
      cashLimitMinor: extra?.cashLimitMinor ?? null,
      baseFixed: Boolean(posted),
    };
  });
}

export const financeProcedures = {
  /** The base and reporting currencies, and how customer advances are booked. */
  settings: teamProcedure
    .route({ method: "GET", path: "/finance/settings", summary: "The books' settings" })
    .output(Settings)
    .handler(({ context }) => readSettings(context)),

  /**
   * Sets up the books. The base currency can change only while nothing is posted; the reporting
   * currency, which targets are set in, and the advances setting may change at any time.
   */
  setup: teamProcedure
    .route({ method: "POST", path: "/finance/settings", summary: "Set up the books" })
    .input(
      z.object({
        baseCurrency: Currency.optional(),
        reportingCurrency: Currency.optional(),
        advances: z.enum(["income", "liability"]).optional(),
        taxCountry: z.enum(Object.keys(TAX_PACKS)).nullable().optional(),
        cashLimitMinor: z.number().int().min(0).max(10_000_000_000_000).nullable().optional(),
      }),
    )
    .output(Settings)
    .handler(async ({ input, context }) => {
      requirePermission(context, "ledger.accounts.manage");
      await context.inWorkspace(async (tx) => {
        const now = await settingsOf(tx, context, input.baseCurrency ?? "USD");
        const [kept] = await tx
          .select({
            taxCountry: financeSettings.taxCountry,
            cashLimitMinor: financeSettings.cashLimitMinor,
          })
          .from(financeSettings);
        if (input.baseCurrency && input.baseCurrency !== now.baseCurrency) {
          const [posted] = await tx.select({ id: journalLine.id }).from(journalLine).limit(1);
          if (posted) {
            throw new ORPCError("CONFLICT", {
              message: `The base currency is ${now.baseCurrency}, and it is fixed once anything is posted.`,
            });
          }
        }
        await tx
          .update(financeSettings)
          .set({
            baseCurrency: input.baseCurrency ?? now.baseCurrency,
            reportingCurrency: input.reportingCurrency ?? now.reportingCurrency,
            advances: input.advances ?? now.advances,
            taxCountry: input.taxCountry === undefined ? kept.taxCountry : input.taxCountry,
            cashLimitMinor:
              input.cashLimitMinor === undefined ? kept.cashLimitMinor : input.cashLimitMinor,
            updatedAt: new Date(),
          })
          .where(eq(financeSettings.workspaceId, context.workspaceId));
      });
      return readSettings(context);
    }),
};

export const fxProcedures = {
  /** Exchange rates, newest first, optionally for one currency. */
  list: teamProcedure
    .route({ method: "GET", path: "/fx/rates", summary: "Exchange rates" })
    .input(z.object({ currency: Currency.optional() }).optional())
    .output(z.array(Rate))
    .handler(({ input, context }) => {
      requireAny(context, ["ledger.view", "invoice.view.project", "fx.rates.manage"]);
      return context.inWorkspace(async (tx) => {
        const rows = await tx
          .select({
            id: fxRate.id,
            currency: fxRate.currency,
            on: fxRate.on,
            rate: fxRate.rate,
            source: fxRate.source,
          })
          .from(fxRate)
          .where(input?.currency ? eq(fxRate.currency, input.currency) : undefined)
          .orderBy(desc(fxRate.on), fxRate.currency)
          .limit(500);
        return rows.map((row) => ({ ...row, rate: String(row.rate) }));
      });
    }),

  /**
   * Sets what one unit of `currency` is worth in the base currency on a day, replacing that day's
   * rate. Lines already posted keep the value they were posted at.
   */
  set: teamProcedure
    .route({ method: "POST", path: "/fx/rates", summary: "Set an exchange rate" })
    .input(
      z.object({
        currency: Currency,
        on: Day,
        rate: RateText,
        source: z.string().trim().max(120).default(""),
      }),
    )
    .output(Rate)
    .handler(({ input, context }) => {
      requirePermission(context, "fx.rates.manage");
      if (!CURRENCY_CODE.test(input.currency)) {
        throw new ORPCError("BAD_REQUEST", { message: "Use a three-letter currency code." });
      }
      return context.inWorkspace(async (tx) => {
        const settings = await settingsOf(tx, context);
        if (input.currency === settings.baseCurrency) {
          throw new ORPCError("BAD_REQUEST", {
            message: `${input.currency} is the base currency: it is always worth 1.`,
          });
        }
        const [row] = await tx
          .insert(fxRate)
          .values({
            workspaceId: context.workspaceId,
            currency: input.currency,
            on: input.on,
            rate: input.rate,
            source: input.source,
            createdById: context.membership.id,
          })
          .onConflictDoUpdate({
            target: [fxRate.workspaceId, fxRate.currency, fxRate.on],
            set: { rate: input.rate, source: input.source, createdById: context.membership.id },
          })
          .returning();
        return { ...row, rate: String(row.rate) };
      });
    }),

  /** Removes a rate. What was posted at it keeps its value. */
  remove: teamProcedure
    .route({ method: "POST", path: "/fx/rates/{id}/remove", summary: "Remove an exchange rate" })
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ id: z.uuid() }))
    .handler(({ input, context }) => {
      requirePermission(context, "fx.rates.manage");
      return context.inWorkspace(async (tx) => {
        const [gone] = await tx
          .delete(fxRate)
          .where(and(eq(fxRate.id, input.id)))
          .returning({ id: fxRate.id });
        if (!gone) {
          throw new ORPCError("NOT_FOUND", { message: "No such rate." });
        }
        return gone;
      });
    }),
};
