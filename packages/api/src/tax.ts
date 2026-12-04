// Tax as data (CONTEXT.md, Tax pack; packages/db/src/tax.ts). NOT TAX ADVICE: every figure here
// is a starting point the agency checks with its accountant, and it can always enter what was
// actually withheld or paid.
//
// - Anyone who reads the ledger or every expense sees the pack and the tax summary.
// - tax.manage chooses the pack, deposits withholding, and puts the tax calendar on the task list.
// - party.tax.manage records whether a party is a filer, which picks the rate withheld from it.
import type { Transaction } from "@basewyse/db";
import { minorDigitsOf } from "@basewyse/db/currencies";
import {
  company,
  financeSettings,
  ledgerAccount,
  ledgerBalance,
  task,
  taskAssignee,
} from "@basewyse/db/schema";
import { dutiesDue, FILER_STATUSES, percentOf, TAX_PACKS, taxPackOf } from "@basewyse/db/tax";
import type { TaxPack } from "@basewyse/db/tax";
import { ORPCError } from "@orpc/server";
import { and, eq, gte, inArray, like, sql } from "drizzle-orm";
import { z } from "zod";

import { accountFor, post, settingsOf, today } from "./ledger.ts";
import { Day, ValueMinor } from "./pipeline.ts";
import { requireAny, requirePermission, teamProcedure } from "./procedures.ts";

export interface TaxPackRef {
  pack: TaxPack | null;
  cashLimit: { currency: string; minor: number } | null;
}

/** The workspace's country pack and the cash limit it keeps, its own or the pack's. */
export async function taxPackFor(tx: Transaction): Promise<TaxPackRef> {
  const [row] = await tx
    .select({
      country: financeSettings.taxCountry,
      cashLimitMinor: financeSettings.cashLimitMinor,
      base: financeSettings.baseCurrency,
    })
    .from(financeSettings);
  const pack = taxPackOf(row?.country);
  const own = row?.cashLimitMinor;
  const cashLimit =
    row && own !== null && own !== undefined
      ? { currency: row.base, minor: own }
      : pack
        ? { currency: pack.cashLimit.currency, minor: pack.cashLimit.minor }
        : null;
  return { pack, cashLimit };
}

/** A warning when a cash payment is over the limit. Not a block: the agency decides. */
export function cashLimitWarning(
  ref: TaxPackRef | null,
  spent: { cash: boolean; currency: string; amountMinor: number },
): string | null {
  const limit = ref?.cashLimit;
  if (!limit || !spent.cash || spent.currency !== limit.currency) {
    return null;
  }
  const shown = (limit.minor / 10 ** minorDigitsOf(limit.currency)).toLocaleString("en");
  return spent.amountMinor > limit.minor
    ? `Paid in cash above ${limit.currency} ${shown}: the tax rules may not allow it as a business expense.`
    : null;
}

const PackShape = z.custom<TaxPack>((value) => typeof value === "object" && value !== null);

const Summary = z.object({
  pack: PackShape.nullable(),
  baseCurrency: z.string(),
  /** Withheld from vendors and contractors, still to deposit: owed to the tax authority. */
  withholdingPayableMinor: z.number().int(),
  /** Withheld by clients from what they paid: claimable. */
  withheldByClientsMinor: z.number().int(),
  /** Advance tax paid at source, such as on cards: claimable. */
  advanceTaxMinor: z.number().int(),
  /** Taxes on fees this year, by account. */
  feeTaxesThisYear: z.array(z.object({ path: z.string(), minor: z.number().int() })),
  cashLimit: z.object({ currency: z.string(), minor: z.number().int() }).nullable(),
  upcoming: z.array(z.object({ key: z.string(), label: z.string(), dueOn: z.string() })),
});

/** Accounts' balance in base, by code, 0 if none is open yet. */
async function balanceOf(tx: Transaction, codes: Array<string>) {
  const [row] = await tx
    .select({
      base: sql<number>`coalesce(sum(${ledgerBalance.baseMinor}), 0)::bigint`.mapWith(Number),
    })
    .from(ledgerBalance)
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, ledgerBalance.accountId))
    .where(inArray(ledgerAccount.code, codes));
  return row?.base ?? 0;
}

export const taxProcedures = {
  /** The packs there are, by country. */
  packs: teamProcedure
    .route({ method: "GET", path: "/tax/packs", summary: "Tax packs" })
    .output(z.array(z.object({ country: z.string(), label: z.string(), checkedOn: z.string() })))
    .handler(() =>
      Object.values(TAX_PACKS).map((one) => ({
        country: one.country,
        label: one.label,
        checkedOn: one.checkedOn,
      })),
    ),

  /** What is owed to and claimable from the tax authority, and the duties falling due. */
  summary: teamProcedure
    .route({ method: "GET", path: "/tax", summary: "Tax summary" })
    .output(Summary)
    .handler(({ context }) => {
      requireAny(context, ["ledger.view", "tax.manage", "expense.view.all"]);
      return context.inWorkspace(async (tx) => {
        const settings = await settingsOf(tx, context);
        const ref = await taxPackFor(tx);
        const now = await today(tx);
        const yearStart = `${now.slice(0, 4)}-01-01`;
        const fees = await tx
          .select({
            path: ledgerAccount.path,
            minor: sql<number>`coalesce(sum(${ledgerBalance.baseMinor}), 0)::bigint`.mapWith(
              Number,
            ),
          })
          .from(ledgerBalance)
          .innerJoin(ledgerAccount, eq(ledgerAccount.id, ledgerBalance.accountId))
          .where(and(like(ledgerAccount.code, "tax:%"), gte(ledgerBalance.month, yearStart)))
          .groupBy(ledgerAccount.path);
        return {
          pack: ref.pack,
          baseCurrency: settings.baseCurrency,
          withholdingPayableMinor: 0 - (await balanceOf(tx, ["withholding_payable"])) || 0,
          withheldByClientsMinor: await balanceOf(tx, ["withholding_receivable"]),
          advanceTaxMinor: await balanceOf(tx, ["advance_tax"]),
          feeTaxesThisYear: fees.filter((one) => one.minor !== 0),
          cashLimit: ref.cashLimit,
          upcoming: ref.pack ? dutiesDue(ref.pack, now, 3) : [],
        };
      });
    }),

  /**
   * What to withhold when paying a party for something: the pack's rate for the party's filer
   * status (a non-filer when unknown, as the law presumes), and the amount.
   */
  withholding: teamProcedure
    .route({ method: "GET", path: "/tax/withholding", summary: "What to withhold" })
    .input(
      z.object({
        code: z.string().max(40),
        amountMinor: ValueMinor,
        companyId: z.uuid().optional(),
      }),
    )
    .output(
      z.object({
        rule: z.object({ code: z.string(), label: z.string(), section: z.string() }),
        status: z.enum(FILER_STATUSES),
        rate: z.string(),
        withheldMinor: z.number().int(),
        notice: z.string(),
      }),
    )
    .handler(({ input, context }) => {
      requireAny(context, ["tax.manage", "vendor_bill.manage", "payout.record", "ledger.post"]);
      return context.inWorkspace(async (tx) => {
        const { pack } = await taxPackFor(tx);
        const rule = pack?.withholding.find((one) => one.code === input.code);
        if (!pack || !rule) {
          throw new ORPCError("BAD_REQUEST", {
            message: "No such withholding in the workspace's tax pack.",
          });
        }
        const [party] = input.companyId
          ? await tx
              .select({ status: company.taxStatus })
              .from(company)
              .where(eq(company.id, input.companyId))
          : [];
        const status = party?.status === "filer" ? "filer" : "non_filer";
        return {
          rule: { code: rule.code, label: rule.label, section: rule.section },
          status,
          rate: rule.rates[status],
          withheldMinor: percentOf(input.amountMinor, rule.rates[status]),
          notice: pack.notice,
        };
      });
    }),

  /** Records whether a party is a filer: public, and it sets what is withheld from them. */
  setStatus: teamProcedure
    .route({ method: "POST", path: "/tax/status", summary: "Set a party's filer status" })
    .input(z.object({ companyId: z.uuid(), status: z.enum(FILER_STATUSES).nullable() }))
    .output(z.object({ companyId: z.uuid(), status: z.enum(FILER_STATUSES).nullable() }))
    .handler(({ input, context }) => {
      requirePermission(context, "party.tax.manage");
      return context.inWorkspace(async (tx) => {
        const [row] = await tx
          .update(company)
          .set({ taxStatus: input.status })
          .where(eq(company.id, input.companyId))
          .returning({ id: company.id });
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such company." });
        }
        return input;
      });
    }),

  /** Deposits tax withheld with the authority: debit withholding payable, credit the bank. */
  deposit: teamProcedure
    .route({ method: "POST", path: "/tax/deposits", summary: "Deposit withholding tax" })
    .input(
      z.object({
        amountMinor: ValueMinor.refine((value) => value > 0, "More than zero."),
        on: Day.optional(),
        accountId: z.uuid().optional(),
        /** The challan or payment slip number. */
        reference: z.string().trim().min(1).max(120),
      }),
    )
    .output(z.object({ entryId: z.uuid() }))
    .handler(({ input, context }) => {
      requirePermission(context, "tax.manage");
      return context.inWorkspace(async (tx) => {
        const settings = await settingsOf(tx, context);
        const entryId = await post(tx, context, {
          postedOn: input.on ?? (await today(tx)),
          memo: "Withholding tax deposited",
          reference: input.reference,
          payee: "Tax authority",
          source: "tax",
          lines: [
            {
              accountId: await accountFor(tx, context, "withholding_payable"),
              currency: settings.baseCurrency,
              amountMinor: input.amountMinor,
            },
            {
              accountId: input.accountId ?? (await accountFor(tx, context, "bank")),
              currency: settings.baseCurrency,
              amountMinor: -input.amountMinor,
            },
          ],
        });
        return { entryId };
      });
    }),

  /**
   * Puts the tax calendar's duties for the next `months` months on the caller's task list, each
   * once, due on the day the duty is.
   */
  createTasks: teamProcedure
    .route({ method: "POST", path: "/tax/calendar/tasks", summary: "Add tax duties as tasks" })
    .input(z.object({ months: z.number().int().min(1).max(12).default(3) }))
    .output(z.object({ added: z.array(z.string()) }))
    .handler(({ input, context }) => {
      requirePermission(context, "tax.manage");
      return context.inWorkspace(async (tx) => {
        const { pack } = await taxPackFor(tx);
        if (!pack) {
          throw new ORPCError("PRECONDITION_FAILED", { message: "Choose a tax pack first." });
        }
        const due = dutiesDue(pack, await today(tx), input.months);
        const existing = await tx
          .select({ title: task.title, dueOn: task.dueOn })
          .from(task)
          .where(
            inArray(
              task.title,
              due.map((one) => one.label),
            ),
          );
        const fresh = due.filter(
          (one) => !existing.some((row) => row.title === one.label && row.dueOn === one.dueOn),
        );
        const added = fresh.map((one) => `${one.label} (due ${one.dueOn})`);
        for (const duty of fresh) {
          const [row] = await tx
            .insert(task)
            .values({
              workspaceId: context.workspaceId,
              title: duty.label,
              dueOn: duty.dueOn,
              createdById: context.membership.id,
            })
            .returning({ id: task.id });
          await tx.insert(taskAssignee).values({
            workspaceId: context.workspaceId,
            taskId: row.id,
            membershipId: context.membership.id,
          });
        }
        return { added };
      });
    }),
};
