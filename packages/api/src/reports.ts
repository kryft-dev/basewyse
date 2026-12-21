// The finance dashboard's figures (CONTEXT.md: Statement, Aging, Target), all read from the ledger
// in the base currency.
//
// - reports.financial.view reads them. The figures come from the whole ledger, as the reports'
//   own read, but sensitive accounts (partner capital and draws) only with ledger.view.equity:
//   without it they are left out, and the statements say so (`hidden`).
// - targets.manage sets the yearly revenue target, in the reporting currency.
import type { Transaction } from "@basewyse/db";
import { proportion, toBase } from "@basewyse/db/currencies";
import { visibilityOf } from "@basewyse/db/permissions";
import {
  fxRate,
  journalEntry,
  journalLine,
  ledgerAccount,
  payment,
  paymentLeg,
  revenueTarget,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, gte, inArray, lte, notExists, or, sql } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { loadAccounts } from "./books.ts";
import { settingsOf, today } from "./ledger.ts";
import { mappedMemberBalances, memberLiabilityMembers } from "./member-liabilities.ts";
import { loadInvoices, remindersOf } from "./money.ts";
import { Day } from "./pipeline.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";

type Context = ApiContext & Caller;

/**
 * Runs a report: the whole ledger and every invoice, and sensitive accounts only with
 * ledger.view.equity. reports.financial.view is checked first.
 */
export function asReport<T>(context: Context, fn: (tx: Transaction) => Promise<T>) {
  requirePermission(context, "reports.financial.view");
  const seen = visibilityOf(context.access);
  return context.database.withWorkspace(context.workspaceId, fn, {
    membershipId: context.membership.id,
    visibility: { ...seen, ledger: "all", money: "all", expenses: "all" },
  });
}

const Money = z.object({ currency: z.string(), minor: z.number().int() });
const Row = z.object({
  accountId: z.uuid().nullable(),
  path: z.string(),
  kind: z.string(),
  /** In base: for income and liabilities shown as positive when they are credits. */
  minor: z.number().int(),
});

/** Every account's movement in base between two days (inclusive), debits positive. */
async function movements(tx: Transaction, from: string | null, to: string) {
  return tx
    .select({
      accountId: ledgerAccount.id,
      path: ledgerAccount.path,
      kind: ledgerAccount.kind,
      cash: ledgerAccount.cash,
      code: ledgerAccount.code,
      base: sql<number>`coalesce(sum(${journalLine.baseMinor}), 0)::bigint`.mapWith(Number),
    })
    .from(journalLine)
    .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
    .where(and(from ? gte(journalEntry.postedOn, from) : undefined, lte(journalEntry.postedOn, to)))
    .groupBy(ledgerAccount.id)
    .orderBy(asc(ledgerAccount.path));
}

const signFor = (kind: string) => (["asset", "expense"].includes(kind) ? 1 : -1);

export interface Statement {
  kind: "pl" | "balance" | "cashflow" | "trial";
  from: string | null;
  to: string;
  currency: string;
  sections: Array<{ title: string; rows: Array<z.infer<typeof Row>>; totalMinor: number }>;
  /** The bottom line: profit, the check that assets equal liabilities and equity, net cash. */
  totals: Array<{ label: string; minor: number }>;
  /** Sensitive accounts were left out for this reader. */
  hidden: boolean;
}

const StatementShape = z.object({
  kind: z.enum(["pl", "balance", "cashflow", "trial"]),
  from: z.string().nullable(),
  to: z.string(),
  currency: z.string(),
  sections: z.array(
    z.object({ title: z.string(), rows: z.array(Row), totalMinor: z.number().int() }),
  ),
  totals: z.array(z.object({ label: z.string(), minor: z.number().int() })),
  hidden: z.boolean(),
});

const rowOf = (one: {
  accountId: string;
  path: string;
  kind: string;
  base: number;
}): z.infer<typeof Row> => ({
  accountId: one.accountId,
  path: one.path,
  kind: one.kind,
  minor: one.base * signFor(one.kind),
});

const sum = (rows: Array<{ minor: number }>) => rows.reduce((total, one) => total + one.minor, 0);

/** The profit and loss, balance sheet, cash flow or trial balance for a period, in base. */
export async function statement(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId"> & { hidden: boolean },
  kind: Statement["kind"],
  from: string,
  to: string,
): Promise<Statement> {
  const settings = await settingsOf(tx, caller);
  const base = { kind, from, to, currency: settings.baseCurrency, hidden: caller.hidden };
  if (kind === "pl") {
    const moved = (await movements(tx, from, to)).filter((one) => one.base !== 0);
    const income = moved.filter((one) => one.kind === "income").map(rowOf);
    const expenses = moved.filter((one) => one.kind === "expense").map(rowOf);
    return {
      ...base,
      sections: [
        { title: "Income", rows: income, totalMinor: sum(income) },
        { title: "Expenses", rows: expenses, totalMinor: sum(expenses) },
      ],
      totals: [{ label: "Profit", minor: sum(income) - sum(expenses) }],
    };
  }
  if (kind === "balance" || kind === "trial") {
    const held = (await movements(tx, null, to)).filter((one) => one.base !== 0);
    if (kind === "trial") {
      const rows = held.map((one) => ({
        accountId: one.accountId,
        path: one.path,
        kind: one.kind,
        minor: one.base,
      }));
      const debits = rows.filter((one) => one.minor > 0);
      const credits = rows.filter((one) => one.minor < 0);
      return {
        ...base,
        from: null,
        sections: [
          { title: "Debits", rows: debits, totalMinor: sum(debits) },
          {
            title: "Credits",
            rows: credits.map((one) => ({ ...one, minor: -one.minor })),
            totalMinor: -sum(credits),
          },
        ],
        totals: [{ label: "Difference", minor: sum(rows) }],
      };
    }
    const of = (k: string) => held.filter((one) => one.kind === k).map(rowOf);
    const assets = of("asset");
    const liabilities = of("liability");
    const equity = of("equity");
    // Profit not yet closed into retained earnings: all income less all expenses to date.
    const earnings = sum(of("income")) - sum(of("expense"));
    equity.push({
      accountId: null,
      path: "Equity:Profit to date",
      kind: "equity",
      minor: earnings,
    });
    return {
      ...base,
      from: null,
      sections: [
        { title: "Assets", rows: assets, totalMinor: sum(assets) },
        { title: "Liabilities", rows: liabilities, totalMinor: sum(liabilities) },
        { title: "Equity", rows: equity, totalMinor: sum(equity) },
      ],
      totals: [
        { label: "Liabilities and equity", minor: sum(liabilities) + sum(equity) },
        { label: "Difference", minor: sum(assets) - sum(liabilities) - sum(equity) },
      ],
    };
  }
  // Cash flow, direct: each entry's movement on cash accounts, put to what the rest of the entry
  // was mostly about.
  const flows = await tx.execute<{ category: string; minor: string }>(sql`
    with moved as (
      select l.entry_id, sum(l.base_minor) as cash
      from ${journalLine} l join ${journalEntry} e on e.id = l.entry_id join ${ledgerAccount} a on a.id = l.account_id
      where a.cash and e.posted_on between ${from}::date and ${to}::date
      group by l.entry_id having sum(l.base_minor) <> 0
    ), counter as (
      select distinct on (l.entry_id) l.entry_id, a.kind::text as kind, a.code
      from ${journalLine} l join ${ledgerAccount} a on a.id = l.account_id
      where l.entry_id in (select entry_id from moved) and not a.cash
      order by l.entry_id, abs(l.base_minor) desc
    )
    select case
        when c.code like 'receivable%' or c.kind = 'income' then 'From clients'
        when c.code like 'payable%' then 'To vendors'
        when c.code like 'due_to%' then 'Reimbursed to members'
        when c.code like 'withholding%' or c.code like 'tax%' or c.code = 'advance_tax' then 'Tax'
        when c.kind = 'expense' then 'Expenses'
        when c.kind = 'equity' then 'Partners and capital'
        when c.kind is null then 'Between own accounts'
        else 'Other'
      end as category, sum(m.cash)::text as minor
    from moved m left join counter c on c.entry_id = m.entry_id
    group by 1 order by 1`);
  const rows = flows.map((one) => ({
    accountId: null,
    path: one.category,
    kind: "cash",
    minor: Number(one.minor),
  }));
  const opening = (await movements(tx, null, dayBefore(from))).filter((one) => one.cash);
  const closing = (await movements(tx, null, to)).filter((one) => one.cash);
  return {
    ...base,
    sections: [
      {
        title: "In",
        rows: rows.filter((one) => one.minor > 0),
        totalMinor: sum(rows.filter((one) => one.minor > 0)),
      },
      {
        title: "Out",
        rows: rows.filter((one) => one.minor < 0),
        totalMinor: sum(rows.filter((one) => one.minor < 0)),
      },
    ],
    totals: [
      { label: "Opening cash", minor: opening.reduce((total, one) => total + one.base, 0) },
      { label: "Net cash flow", minor: sum(rows) },
      { label: "Closing cash", minor: closing.reduce((total, one) => total + one.base, 0) },
    ],
  };
}

const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** A day's year's first day, and its month's first day. */
const yearStart = (day: string) => `${day.slice(0, 4)}-01-01`;

/** Gross revenue month by month in the reporting currency: what clients paid, before any leg. */
async function grossByMonth(tx: Transaction, caller: Pick<Caller, "workspaceId">, year: number) {
  const settings = await settingsOf(tx, caller);
  const rows = await tx
    .select({
      on: payment.receivedOn,
      currency: payment.currency,
      amountMinor: payment.amountMinor,
      grossBase: payment.grossBaseMinor,
    })
    .from(payment)
    .where(and(gte(payment.receivedOn, `${year}-01-01`), lte(payment.receivedOn, `${year}-12-31`)));
  const rates =
    settings.reportingCurrency === settings.baseCurrency
      ? []
      : await tx
          .select({ on: fxRate.on, rate: fxRate.rate })
          .from(fxRate)
          .where(eq(fxRate.currency, settings.reportingCurrency))
          .orderBy(asc(fxRate.on));
  const months = Array.from({ length: 12 }, () => 0);
  let missingRate = false;
  for (const row of rows) {
    const month = Number(row.on.slice(5, 7)) - 1;
    if (row.currency === settings.reportingCurrency) {
      months[month] += row.amountMinor;
      continue;
    }
    const inBase =
      row.grossBase ?? (row.currency === settings.baseCurrency ? row.amountMinor : null);
    if (inBase === null) {
      missingRate = true;
      continue;
    }
    if (settings.reportingCurrency === settings.baseCurrency) {
      months[month] += inBase;
      continue;
    }
    const rate = rates.filter((one) => one.on <= row.on).at(-1) ?? rates[0];
    if (!rate) {
      missingRate = true;
      continue;
    }
    // Base into reporting: divide by the reporting currency's rate in base.
    const perUnit = toBase(
      10 ** 6,
      settings.reportingCurrency,
      settings.baseCurrency,
      String(rate.rate),
    );
    months[month] += proportion(10 ** 6, inBase, perUnit);
  }
  return { months, currency: settings.reportingCurrency, missingRate };
}

export const TargetShape = z.object({
  year: z.number().int(),
  currency: z.string(),
  targetMinor: z.number().int().nullable(),
  /** Gross revenue each month, in the reporting currency. */
  months: z.array(z.number().int()),
  actualMinor: z.number().int(),
  /** What is still needed each month left this year to meet the target. */
  neededPerMonthMinor: z.number().int().nullable(),
  monthsLeft: z.number().int(),
  /** Some payments could not be converted: set a rate for the reporting currency. */
  missingRate: z.boolean(),
});

export async function targetFor(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId">,
  year: number,
) {
  const now = await today(tx);
  const [target] = await tx
    .select({ amountMinor: revenueTarget.amountMinor })
    .from(revenueTarget)
    .where(eq(revenueTarget.year, year));
  const gross = await grossByMonth(tx, caller, year);
  const actual = gross.months.reduce((sum, one) => sum + one, 0);
  const thisYear = Number(now.slice(0, 4));
  const monthsLeft = year > thisYear ? 12 : year < thisYear ? 0 : 12 - Number(now.slice(5, 7)) + 1;
  const left = (target?.amountMinor ?? 0) - actual;
  return {
    year,
    currency: gross.currency,
    targetMinor: target?.amountMinor ?? null,
    months: gross.months,
    actualMinor: actual,
    neededPerMonthMinor: target
      ? monthsLeft > 0
        ? Math.max(0, Math.ceil(left / monthsLeft))
        : Math.max(0, left)
      : null,
    monthsLeft,
    missingRate: gross.missingRate,
  };
}

const Bucket = z.enum(["current", "1-30", "31-60", "61-90", "90+"]);

const AgingShape = z.object({
  asOf: z.string(),
  currency: z.string(),
  buckets: z.array(z.object({ bucket: Bucket, minor: z.number().int() })),
  companies: z.array(
    z.object({
      company: z.object({ id: z.uuid(), name: z.string() }),
      buckets: z.record(Bucket, z.number().int()),
      totalMinor: z.number().int(),
    }),
  ),
  invoices: z.array(
    z.object({
      id: z.uuid(),
      number: z.number().int().nullable(),
      company: z.string(),
      currency: z.string(),
      totalMinor: z.number().int(),
      paidMinor: z.number().int(),
      dueMinor: z.number().int(),
      dueBaseMinor: z.number().int(),
      dueOn: z.string().nullable(),
      daysOverdue: z.number().int(),
      bucket: Bucket,
      /** Paid in part and still owed: a short payment to chase, write off or roll on. */
      short: z.boolean(),
      companyId: z.uuid(),
      /** What it is for. */
      project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      issuedOn: z.string().nullable(),
      /** Reminders emailed about it (`invoice.remind`), and when the last went. */
      remindedCount: z.number().int(),
      lastRemindedAt: z.date().nullable(),
    }),
  ),
});

const bucketOf = (days: number): z.infer<typeof Bucket> =>
  days <= 0 ? "current" : days <= 30 ? "1-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";

async function aging(tx: Transaction, caller: Pick<Caller, "workspaceId">, asOf: string) {
  const settings = await settingsOf(tx, caller);
  const open = await loadInvoices(tx, undefined, { state: "open" });
  const carried =
    open.length === 0
      ? []
      : await tx
          .select({
            invoiceId: journalEntry.invoiceId,
            base: sql<number>`sum(${journalLine.baseMinor})::bigint`.mapWith(Number),
          })
          .from(journalLine)
          .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
          .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
          .where(
            and(
              eq(ledgerAccount.code, "receivable"),
              inArray(
                journalEntry.invoiceId,
                open.map((one) => one.id),
              ),
            ),
          )
          .groupBy(journalEntry.invoiceId);
  const reminded = await remindersOf(
    tx,
    open.map((one) => one.id),
  );
  const invoices = open.map((one) => {
    const days = one.dueOn
      ? Math.floor((Date.parse(asOf) - Date.parse(one.dueOn)) / 86_400_000)
      : 0;
    return {
      id: one.id,
      number: one.number,
      company: one.company.name,
      companyId: one.company.id,
      currency: one.currency,
      totalMinor: one.totalMinor,
      paidMinor: one.paidMinor,
      dueMinor: one.dueMinor,
      dueBaseMinor: carried.find((row) => row.invoiceId === one.id)?.base ?? 0,
      dueOn: one.dueOn,
      daysOverdue: Math.max(0, days),
      bucket: bucketOf(days),
      short: one.paidMinor > 0,
      project: one.project,
      issuedOn: one.issuedOn,
      remindedCount: reminded.get(one.id)?.count ?? 0,
      lastRemindedAt: reminded.get(one.id)?.lastAt ?? null,
    };
  });
  const names = ["current", "1-30", "31-60", "61-90", "90+"] as const;
  const byCompany = new Map<
    string,
    {
      company: { id: string; name: string };
      buckets: Record<(typeof names)[number], number>;
      totalMinor: number;
    }
  >();
  for (const one of invoices) {
    const entry = byCompany.get(one.companyId) ?? {
      company: { id: one.companyId, name: one.company },
      buckets: { current: 0, "1-30": 0, "31-60": 0, "61-90": 0, "90+": 0 },
      totalMinor: 0,
    };
    entry.buckets[one.bucket] += one.dueBaseMinor;
    entry.totalMinor += one.dueBaseMinor;
    byCompany.set(one.companyId, entry);
  }
  return {
    asOf,
    currency: settings.baseCurrency,
    buckets: names.map((bucket) => ({
      bucket,
      minor: invoices
        .filter((one) => one.bucket === bucket)
        .reduce((sum, one) => sum + one.dueBaseMinor, 0),
    })),
    companies: [...byCompany.values()].sort((a, b) => b.totalMinor - a.totalMinor),
    invoices: invoices.sort((a, b) => b.daysOverdue - a.daysOverdue),
  };
}

const RouteShape = z.object({
  route: z.string(),
  payments: z.number().int(),
  grossMinor: z.number().int(),
  fees: z.array(z.object({ kind: z.string(), minor: z.number().int() })),
  feesMinor: z.number().int(),
  withheldMinor: z.number().int(),
  fxMinor: z.number().int(),
  netMinor: z.number().int(),
  /** Fees as a share of the gross, in basis points (1/100 of a percent). */
  feeBasisPoints: z.number().int(),
  rates: z.array(z.object({ on: z.string(), from: z.string(), to: z.string(), rate: z.string() })),
});

async function routes(tx: Transaction, from: string, to: string) {
  const rows = await tx
    .select({
      id: payment.id,
      route: payment.route,
      method: payment.method,
      on: payment.receivedOn,
      gross: payment.grossBaseMinor,
      net: payment.netBaseMinor,
      fx: payment.fxBaseMinor,
    })
    .from(payment)
    .where(and(gte(payment.receivedOn, from), lte(payment.receivedOn, to)));
  const legs =
    rows.length === 0
      ? []
      : await tx
          .select({
            paymentId: paymentLeg.paymentId,
            kind: paymentLeg.kind,
            base: paymentLeg.baseMinor,
            currency: paymentLeg.currency,
            toCurrency: paymentLeg.toCurrency,
            rate: paymentLeg.rate,
          })
          .from(paymentLeg)
          .where(
            inArray(
              paymentLeg.paymentId,
              rows.map((one) => one.id),
            ),
          );
  const groups = new Map<string, z.infer<typeof RouteShape>>();
  for (const row of rows) {
    const name =
      row.route ||
      { bank_transfer: "Bank transfer", stripe: "Stripe", cash: "Cash", other: "Other" }[
        row.method
      ];
    const group = groups.get(name) ?? {
      route: name,
      payments: 0,
      grossMinor: 0,
      fees: [],
      feesMinor: 0,
      withheldMinor: 0,
      fxMinor: 0,
      netMinor: 0,
      feeBasisPoints: 0,
      rates: [],
    };
    group.payments += 1;
    group.grossMinor += row.gross ?? 0;
    group.netMinor += row.net ?? 0;
    group.fxMinor += row.fx ?? 0;
    for (const leg of legs.filter((one) => one.paymentId === row.id)) {
      if (leg.kind === "conversion") {
        group.rates.push({
          on: row.on,
          from: leg.currency,
          to: leg.toCurrency ?? "",
          rate: leg.rate ?? "",
        });
      } else if (leg.kind === "withholding") {
        group.withheldMinor += leg.base;
      } else {
        const fee = group.fees.find((one) => one.kind === leg.kind);
        if (fee) {
          fee.minor += leg.base;
        } else {
          group.fees.push({ kind: leg.kind, minor: leg.base });
        }
        group.feesMinor += leg.base;
      }
    }
    groups.set(name, group);
  }
  return [...groups.values()]
    .map((one) => ({
      ...one,
      feeBasisPoints:
        one.grossMinor > 0 ? Math.round((one.feesMinor * 10_000) / one.grossMinor) : 0,
    }))
    .sort((a, b) => b.grossMinor - a.grossMinor);
}

const PeopleShape = z.object({
  /** What the workspace owes each member who paid for something themselves. */
  owedToMembers: z.array(
    z.object({ memberId: z.uuid().nullable(), name: z.string(), minor: z.number().int() }),
  ),
  /** Commission: expensed this year, and still payable. */
  commissionThisYearMinor: z.number().int(),
  commissionPayableMinor: z.number().int(),
  /** Payouts to members this year: reimbursements and pay. */
  payouts: z.array(
    z.object({ on: z.string(), payee: z.string(), memo: z.string(), minor: z.number().int() }),
  ),
  /** Partner capital and draws, only with ledger.view.equity; null without. */
  partners: z.array(z.object({ path: z.string(), minor: z.number().int() })).nullable(),
});

async function people(tx: Transaction, context: Context, year: string) {
  const accounts = await loadAccounts(tx);
  const members = new Map((await memberLiabilityMembers(tx)).map((one) => [one.id, one.name]));
  const owed = Array.from(await mappedMemberBalances(tx, await today(tx)), ([memberId, minor]) => ({
    memberId,
    name: members.get(memberId) ?? "Former team member",
    minor,
  }))
    .filter(({ minor }) => minor !== 0)
    .sort((a, b) => a.name.localeCompare(b.name) || a.memberId.localeCompare(b.memberId));
  const ytd = await movements(tx, `${year}-01-01`, `${year}-12-31`);
  return {
    owedToMembers: owed,
    commissionThisYearMinor: ytd
      .filter((one) => one.code === "commission")
      .reduce((sum, one) => sum + one.base, 0),
    commissionPayableMinor: -accounts
      .filter((one) => one.code === "commission_payable")
      .reduce((sum, one) => sum + one.baseMinor, 0),
    partners: can(context, "ledger.view.equity")
      ? accounts
          .filter((one) => one.kind === "equity")
          .map((one) => ({ path: one.path, minor: -one.baseMinor }))
      : null,
  };
}

/** Checks the whole payout before exposing its memo, payee, or amount. */
function peoplePayouts(context: Context, year: string) {
  const includeEquity = can(context, "ledger.view.equity");
  // A caller's ordinary RLS scope would hide the private leg and leave its counterpart visible.
  // Read narrowly here so a withheld leg suppresses the entire payout for that caller.
  return context.database.withWorkspace(
    context.workspaceId,
    (tx) => {
      const restrictedLeg = tx
        .select({ id: journalLine.id })
        .from(journalLine)
        .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
        .where(
          and(
            eq(journalLine.entryId, journalEntry.id),
            or(eq(ledgerAccount.sensitive, true), eq(ledgerAccount.kind, "equity")),
          ),
        );
      return tx
        .select({
          on: journalEntry.postedOn,
          payee: journalEntry.payee,
          memo: journalEntry.memo,
          minor:
            sql<number>`coalesce(sum(${journalLine.baseMinor}) filter (where ${journalLine.baseMinor} > 0), 0)::bigint`.mapWith(
              Number,
            ),
        })
        .from(journalEntry)
        .innerJoin(journalLine, eq(journalLine.entryId, journalEntry.id))
        .where(
          and(
            eq(journalEntry.source, "payout"),
            gte(journalEntry.postedOn, `${year}-01-01`),
            lte(journalEntry.postedOn, `${year}-12-31`),
            includeEquity ? undefined : notExists(restrictedLeg),
          ),
        )
        .groupBy(journalEntry.id)
        .orderBy(asc(journalEntry.postedOn));
    },
    {
      membershipId: context.membership.id,
      visibility: { ...visibilityOf(context.access), ledger: "all", equity: "all" },
    },
  );
}

const OverviewShape = z.object({
  asOf: z.string(),
  baseCurrency: z.string(),
  reportingCurrency: z.string(),
  cash: z.array(
    z.object({
      id: z.uuid(),
      path: z.string(),
      name: z.string(),
      baseMinor: z.number().int(),
      amounts: z.array(Money),
    }),
  ),
  cashTotalMinor: z.number().int(),
  owedToUsMinor: z.number().int(),
  overdueMinor: z.number().int(),
  owedByUsMinor: z.number().int(),
  owedToMembersMinor: z.number().int(),
  taxPayableMinor: z.number().int(),
  /** This month, and each of the last twelve: income, expenses and profit in base. */
  months: z.array(
    z.object({
      month: z.string(),
      incomeMinor: z.number().int(),
      expensesMinor: z.number().int(),
      profitMinor: z.number().int(),
    }),
  ),
  target: TargetShape,
});

async function overview(tx: Transaction, caller: Caller, asOf: string) {
  const settings = await settingsOf(tx, caller);
  const accounts = await loadAccounts(tx, { asOf });
  const cash = accounts.filter((one) => one.cash && one.kind === "asset");
  const byCode = (test: (code: string) => boolean) => accounts.filter((one) => test(one.code));
  const credit = (list: typeof accounts) => list.reduce((sum, one) => sum - one.baseMinor, 0);
  const owedToUs = byCode((code) => code === "receivable").reduce(
    (sum, one) => sum + one.baseMinor,
    0,
  );
  const due = await aging(tx, caller, asOf);
  const owedToMembers = await mappedMemberBalances(tx, asOf);
  const lines = await tx.execute<{ month: string; kind: string; base: string }>(sql`
    select to_char(date_trunc('month', e.posted_on), 'YYYY-MM') as month, a.kind::text as kind, sum(l.base_minor)::text as base
    from ${journalLine} l join ${journalEntry} e on e.id = l.entry_id join ${ledgerAccount} a on a.id = l.account_id
    where a.kind in ('income', 'expense') and e.posted_on > (date_trunc('month', ${asOf}::date) - interval '12 months') and e.posted_on <= ${asOf}::date
    group by 1, 2`);
  const months = Array.from({ length: 12 }, (_one, index) => {
    const at = new Date(`${asOf.slice(0, 7)}-01T00:00:00Z`);
    at.setUTCMonth(at.getUTCMonth() - (11 - index));
    const month = at.toISOString().slice(0, 7);
    const income = -Number(
      lines.find((one) => one.month === month && one.kind === "income")?.base ?? 0,
    );
    const expenses = Number(
      lines.find((one) => one.month === month && one.kind === "expense")?.base ?? 0,
    );
    return { month, incomeMinor: income, expensesMinor: expenses, profitMinor: income - expenses };
  });
  return {
    asOf,
    baseCurrency: settings.baseCurrency,
    reportingCurrency: settings.reportingCurrency,
    cash: cash.map((one) => ({
      id: one.id,
      path: one.path,
      name: one.name,
      baseMinor: one.baseMinor,
      amounts: one.amounts,
    })),
    cashTotalMinor: cash.reduce((sum, one) => sum + one.baseMinor, 0),
    owedToUsMinor: owedToUs,
    overdueMinor: due.buckets
      .filter((one) => one.bucket !== "current")
      .reduce((sum, one) => sum + one.minor, 0),
    owedByUsMinor: credit(
      byCode((code) => code.startsWith("payable") || code === "commission_payable"),
    ),
    owedToMembersMinor: [...owedToMembers.values()].reduce((sum, minor) => sum + minor, 0),
    taxPayableMinor: credit(byCode((code) => code === "withholding_payable")),
    months,
    target: await targetFor(tx, caller, Number(asOf.slice(0, 4))),
  };
}

const Period = z.object({ from: Day.optional(), to: Day.optional() });

/** The period asked for, or this year to today. */
async function periodOf(tx: Transaction, input: z.infer<typeof Period> | undefined) {
  const now = await today(tx);
  const to = input?.to ?? now;
  const from = input?.from ?? yearStart(to);
  if (from > to) {
    throw new ORPCError("BAD_REQUEST", { message: "The period starts after it ends." });
  }
  return { from, to };
}

export const reportProcedures = {
  /** The dashboard's first page: cash, owed to and by, profit by month, revenue against target. */
  overview: teamProcedure
    .route({ method: "GET", path: "/reports/overview", summary: "Finance overview" })
    .input(z.object({ asOf: Day.optional() }).optional())
    .output(OverviewShape)
    .handler(({ input, context }) =>
      asReport(context, async (tx) => overview(tx, context, input?.asOf ?? (await today(tx)))),
    ),

  /** A statement for a period, in base: pl, balance (as of `to`), cashflow, or trial (as of `to`). */
  statement: teamProcedure
    .route({ method: "GET", path: "/reports/statements/{kind}", summary: "A financial statement" })
    .input(Period.extend({ kind: z.enum(["pl", "balance", "cashflow", "trial"]) }))
    .output(StatementShape)
    .handler(({ input, context }) =>
      asReport(context, async (tx) => {
        const { from, to } = await periodOf(tx, input);
        return statement(
          tx,
          { workspaceId: context.workspaceId, hidden: !can(context, "ledger.view.equity") },
          input.kind,
          from,
          to,
        );
      }),
    ),

  /** What clients owe by how late it is, per company and per invoice, with short payments marked. */
  aging: teamProcedure
    .route({ method: "GET", path: "/reports/aging", summary: "Receivables aging" })
    .input(z.object({ asOf: Day.optional() }).optional())
    .output(AgingShape)
    .handler(({ input, context }) =>
      asReport(context, async (tx) => aging(tx, context, input?.asOf ?? (await today(tx)))),
    ),

  /** Fees, withholding and FX by payment route for a period, with the conversion rates used. */
  routes: teamProcedure
    .route({ method: "GET", path: "/reports/routes", summary: "Fees and FX by route" })
    .input(Period.optional())
    .output(z.object({ currency: z.string(), routes: z.array(RouteShape) }))
    .handler(({ input, context }) =>
      asReport(context, async (tx) => {
        const { from, to } = await periodOf(tx, input);
        return {
          currency: (await settingsOf(tx, context)).baseCurrency,
          routes: await routes(tx, from, to),
        };
      }),
    ),

  /** People costs: owed to members, commission, payouts, and partners' capital and draws. */
  people: teamProcedure
    .route({ method: "GET", path: "/reports/people", summary: "People costs" })
    .input(z.object({ year: z.number().int().min(2000).max(2200).optional() }).optional())
    .output(PeopleShape)
    .handler(async ({ input, context }) => {
      const { year, summary } = await asReport(context, async (tx) => {
        const year = String(input?.year ?? (await today(tx)).slice(0, 4));
        return { year, summary: await people(tx, context, year) };
      });
      return { ...summary, payouts: await peoplePayouts(context, year) };
    }),

  /** The year's revenue target against gross revenue, month by month, in the reporting currency. */
  target: teamProcedure
    .route({ method: "GET", path: "/reports/target", summary: "Revenue against target" })
    .input(z.object({ year: z.number().int().min(2000).max(2200).optional() }).optional())
    .output(TargetShape)
    .handler(({ input, context }) =>
      asReport(context, async (tx) =>
        targetFor(tx, context, input?.year ?? Number((await today(tx)).slice(0, 4))),
      ),
    ),
};

export const targetProcedures = {
  /** Sets the year's revenue target in the reporting currency. */
  set: teamProcedure
    .route({ method: "POST", path: "/targets", summary: "Set a revenue target" })
    .input(
      z.object({
        year: z.number().int().min(2000).max(2200),
        amountMinor: z.number().int().min(1).max(10_000_000_000_000),
        note: z.string().trim().max(500).default(""),
      }),
    )
    .output(TargetShape)
    .handler(({ input, context }) => {
      requirePermission(context, "targets.manage");
      return context.inWorkspace(async (tx) => {
        const settings = await settingsOf(tx, context);
        await tx
          .insert(revenueTarget)
          .values({
            workspaceId: context.workspaceId,
            year: input.year,
            currency: settings.reportingCurrency,
            amountMinor: input.amountMinor,
            note: input.note,
            setById: context.membership.id,
          })
          .onConflictDoUpdate({
            target: [revenueTarget.workspaceId, revenueTarget.year],
            set: {
              amountMinor: input.amountMinor,
              currency: settings.reportingCurrency,
              note: input.note,
              setById: context.membership.id,
              updatedAt: new Date(),
            },
          });
        return targetFor(tx, context, input.year);
      });
    }),
};
