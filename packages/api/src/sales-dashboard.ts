// The sales dashboard's figures (docs/adr/0017-sales-and-outreach.md): the forecast against the
// revenue target, the funnel and conversion by stage, sources, outreach per rep, proposals and
// contracts, and why deals are won and lost.
//
// Everything is read from the deals, leads and touches the caller sees, so a rep's dashboard is
// their own (sales.reports.view.own) and the Sales lead's everyone's (sales.reports.view.all).
// The revenue target and what has been received against it come from the books, and are shown
// only with sales.reports.view.all.
import type { Transaction } from "@basewyse/db";
import { proportion, toBase } from "@basewyse/db/currencies";
import { TEMPLATE_KINDS } from "@basewyse/db/documents";
import {
  dealStageLog,
  document,
  fxRate,
  lead,
  lostReason,
  outreachTouch,
  pipelineStage,
  salesSource,
} from "@basewyse/db/schema";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { settingsOf, today } from "./ledger.ts";
import { loadDeals } from "./pipeline.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import { TargetShape, targetFor } from "./reports.ts";
import type { Caller } from "./work.ts";
import { displayName, Person } from "./work.ts";

type Context = ApiContext & Caller;

/**
 * The books' currencies and today's rates, read as the server: rates are the books', which a rep
 * does not see, but converting a deal's value with them reveals nothing of the books.
 */
async function ratesOf(context: Context, day: string) {
  return context.database.withWorkspace(
    context.workspaceId,
    async (tx) => {
      const settings = await settingsOf(tx, context);
      const rows = await tx
        .selectDistinctOn([fxRate.currency], { currency: fxRate.currency, rate: fxRate.rate })
        .from(fxRate)
        .where(lte(fxRate.on, day))
        .orderBy(fxRate.currency, desc(fxRate.on));
      return { settings, rates: new Map(rows.map((one) => [one.currency, String(one.rate)])) };
    },
    { membershipId: context.membership.id },
  );
}

/** Converts amounts into the reporting currency at today's rates, remembering what it could not. */
function converter({ settings, rates }: Awaited<ReturnType<typeof ratesOf>>) {
  const missing = new Set<string>();
  const convert = (minor: number, currency: string): number => {
    const reporting = settings.reportingCurrency;
    if (currency === reporting) {
      return minor;
    }
    let inBase = minor;
    if (currency !== settings.baseCurrency) {
      const found = rates.get(currency);
      if (!found) {
        missing.add(currency);
        return 0;
      }
      inBase = toBase(minor, currency, settings.baseCurrency, found);
    }
    if (reporting === settings.baseCurrency) {
      return inBase;
    }
    const perUnit = rates.get(reporting);
    if (!perUnit) {
      missing.add(reporting);
      return 0;
    }
    // Base into reporting: divide by what one unit of the reporting currency is worth in base.
    return proportion(10 ** 6, inBase, toBase(10 ** 6, reporting, settings.baseCurrency, perUnit));
  };
  return { convert, currency: settings.reportingCurrency, missing };
}

const Overview = z.object({
  year: z.number().int(),
  /** The reporting currency every amount is in. */
  currency: z.string(),
  /** Currencies with no exchange rate yet: their deals count as nothing. */
  missingRates: z.array(z.string()),
  /** Everyone's figures (sales.reports.view.all), or the caller's own. */
  all: z.boolean(),
  open: z.object({
    count: z.number().int(),
    valueMinor: z.number().int(),
    /** Each open deal's value times its stage's probability. */
    weightedMinor: z.number().int(),
    overdue: z.number().int(),
  }),
  closed: z.object({
    won: z.number().int(),
    wonValueMinor: z.number().int(),
    lost: z.number().int(),
    /** Won out of won and lost, closed this year; null with none closed. */
    winRate: z.number().nullable(),
  }),
  /**
   * The year's revenue against target (with sales.reports.view.all): gross revenue received so
   * far, and the forecast, which adds the weighted open deals expected to close this year.
   */
  target: TargetShape.extend({ forecastMinor: z.number().int() }).nullable(),
  /** Each stage in board order: what is in it now, and how many deals ever reached it. */
  funnel: z.array(
    z.object({
      stage: z.object({
        id: z.uuid(),
        name: z.string(),
        kind: z.enum(["open", "won", "lost"]),
        probability: z.number().int(),
      }),
      count: z.number().int(),
      valueMinor: z.number().int(),
      reached: z.number().int(),
      /** Of the deals that reached this stage, the share that reached the next; null at the end. */
      conversion: z.number().nullable(),
    }),
  ),
  sources: z.array(
    z.object({
      source: z.object({ id: z.uuid(), name: z.string(), kind: z.string() }).nullable(),
      leads: z.number().int(),
      deals: z.number().int(),
      won: z.number().int(),
      wonValueMinor: z.number().int(),
    }),
  ),
  /** Touches in the last 30 days, per member. */
  outreach: z.array(z.object({ member: Person, out: z.number().int(), in: z.number().int() })),
  /** Each of the last 30 days' touches, oldest first. */
  outreachDays: z.array(z.object({ day: z.string(), count: z.number().int() })),
  documents: z.array(
    z.object({ kind: z.enum(TEMPLATE_KINDS), status: z.string(), count: z.number().int() }),
  ),
  lostReasons: z.array(z.object({ name: z.string(), count: z.number().int() })),
  wonReasons: z.array(z.object({ name: z.string(), count: z.number().int() })),
});

/** The most common names first, at most eight. */
const tally = (names: Array<string>) => {
  const counts = new Map<string, number>();
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 8);
};

async function overview(tx: Transaction, context: Context, year: number) {
  const now = await today(tx);
  const { convert, currency, missing } = converter(await ratesOf(context, now));
  const deals = await loadDeals(tx, context);
  const values = new Map(deals.map((one) => [one.id, convert(one.valueMinor, one.currency)]));
  const valueOf = (id: string) => values.get(id) ?? 0;
  const inYear = (date: Date | null) => date !== null && date.getUTCFullYear() === year;

  const open = deals.filter((one) => one.outcome === "open");
  const weighted = (list: typeof deals) =>
    list.reduce((sum, one) => sum + Math.round((valueOf(one.id) * one.stage.probability) / 100), 0);
  const won = deals.filter((one) => one.outcome === "won" && inYear(one.closedAt));
  const lost = deals.filter((one) => one.outcome === "lost" && inYear(one.closedAt));

  // The funnel: where deals are, and the furthest each ever got.
  const stages = await tx
    .select({
      id: pipelineStage.id,
      name: pipelineStage.name,
      kind: pipelineStage.kind,
      probability: pipelineStage.probability,
      position: pipelineStage.position,
    })
    .from(pipelineStage)
    .where(and(isNull(pipelineStage.archivedAt), sql`${pipelineStage.kind} <> 'lost'`))
    .orderBy(
      sql`case ${pipelineStage.kind} when 'open' then 0 else 1 end`,
      asc(pipelineStage.position),
    );
  const order = new Map(stages.map((one, index) => [one.id, index]));
  const visible = deals.map((one) => one.id);
  const logs =
    visible.length === 0
      ? []
      : await tx
          .select({ dealId: dealStageLog.dealId, stageId: dealStageLog.stageId })
          .from(dealStageLog)
          .where(inArray(dealStageLog.dealId, visible));
  const furthest = new Map<string, number>();
  for (const row of logs) {
    const at = order.get(row.stageId);
    if (at !== undefined) {
      furthest.set(row.dealId, Math.max(furthest.get(row.dealId) ?? -1, at));
    }
  }
  const reached = stages.map(
    (_stage, index) => [...furthest.values()].filter((one) => one >= index).length,
  );
  const funnel = stages.map((stage, index) => {
    const here = deals.filter((one) => one.stage.id === stage.id);
    const next = reached[index + 1];
    return {
      stage: { id: stage.id, name: stage.name, kind: stage.kind, probability: stage.probability },
      count: here.length,
      valueMinor: here.reduce((sum, one) => sum + valueOf(one.id), 0),
      reached: reached[index],
      conversion: next === undefined || reached[index] === 0 ? null : next / reached[index],
    };
  });

  // Sources: the leads and deals from each.
  const leads = await tx
    .select({ sourceId: lead.sourceId, n: sql<number>`count(*)::int` })
    .from(lead)
    .where(
      can(context, "lead.view.all")
        ? undefined
        : can(context, "lead.view.own")
          ? eq(lead.ownerId, context.membership.id)
          : sql`false`,
    )
    .groupBy(lead.sourceId);
  const sourceRows = await tx
    .select({ id: salesSource.id, name: salesSource.name, kind: salesSource.kind })
    .from(salesSource)
    .orderBy(asc(salesSource.position));
  const sources = [...sourceRows, null].flatMap((source) => {
    const id = source?.id ?? null;
    const mine = deals.filter((one) => (one.source?.id ?? null) === id);
    const wonHere = mine.filter((one) => one.outcome === "won");
    const leadCount = leads.find((one) => one.sourceId === id)?.n ?? 0;
    if (mine.length === 0 && leadCount === 0) {
      return [];
    }
    return [
      {
        source,
        leads: leadCount,
        deals: mine.length,
        won: wonHere.length,
        wonValueMinor: wonHere.reduce((sum, one) => sum + valueOf(one.id), 0),
      },
    ];
  });

  // Outreach in the last 30 days, under the caller's own outreach visibility.
  const since = new Date(`${now}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - 29);
  const touches = can(context, "outreach.view.own")
    ? await tx
        .select({
          memberId: outreachTouch.memberId,
          direction: outreachTouch.direction,
          day: sql<string>`(${outreachTouch.happenedAt} at time zone 'utc')::date::text`,
          name: sql<string>`(select u.name from membership m join "user" u on u.id = m.user_id where m.id = ${outreachTouch.memberId})`,
          email: sql<string>`(select u.email from membership m join "user" u on u.id = m.user_id where m.id = ${outreachTouch.memberId})`,
        })
        .from(outreachTouch)
        .where(gte(outreachTouch.happenedAt, since))
    : [];
  const perMember = new Map<
    string,
    { member: { id: string; name: string }; out: number; in: number }
  >();
  const perDay = new Map<string, number>();
  for (const touch of touches) {
    const entry = perMember.get(touch.memberId) ?? {
      member: { id: touch.memberId, name: displayName(touch.name, touch.email) },
      out: 0,
      in: 0,
    };
    entry[touch.direction] += 1;
    perMember.set(touch.memberId, entry);
    perDay.set(touch.day, (perDay.get(touch.day) ?? 0) + 1);
  }
  const outreachDays = Array.from({ length: 30 }, (_one, index) => {
    const date = new Date(since);
    date.setUTCDate(date.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return { day: key, count: perDay.get(key) ?? 0 };
  });

  // Proposals and contracts on the deals the caller sees, as far as they see documents.
  const documents =
    visible.length === 0
      ? []
      : await tx
          .select({
            kind: document.kind,
            status: document.status,
            count: sql<number>`count(*)::int`,
          })
          .from(document)
          .where(and(isNotNull(document.dealId), inArray(document.dealId, visible)))
          .groupBy(document.kind, document.status);

  const reasons = await tx.select({ id: lostReason.id, name: lostReason.name }).from(lostReason);
  const lostReasons = tally(
    lost.map(
      (one) =>
        reasons.find((reason) => reason.id === one.lostReason?.id)?.name ??
        one.closedReason ??
        "No reason",
    ),
  );
  const wonReasons = tally(won.flatMap((one) => (one.closedReason ? [one.closedReason] : [])));

  const all = can(context, "sales.reports.view.all");
  let target: z.infer<typeof Overview>["target"] = null;
  if (all) {
    // The books, read as the server: whoever sees all sales figures sees revenue against target.
    const fromBooks = await context.database.withWorkspace(
      context.workspaceId,
      (server) => targetFor(server, context, year),
      { membershipId: context.membership.id },
    );
    const closingThisYear = open.filter(
      (one) => one.expectedCloseOn === null || Number(one.expectedCloseOn.slice(0, 4)) === year,
    );
    target = { ...fromBooks, forecastMinor: fromBooks.actualMinor + weighted(closingThisYear) };
  }

  return {
    year,
    currency,
    missingRates: [...missing].toSorted(),
    all,
    open: {
      count: open.length,
      valueMinor: open.reduce((sum, one) => sum + valueOf(one.id), 0),
      weightedMinor: weighted(open),
      overdue: open.filter((one) => one.overdue).length,
    },
    closed: {
      won: won.length,
      wonValueMinor: won.reduce((sum, one) => sum + valueOf(one.id), 0),
      lost: lost.length,
      winRate: won.length + lost.length === 0 ? null : won.length / (won.length + lost.length),
    },
    target,
    funnel,
    sources,
    outreach: [...perMember.values()].sort((a, b) => b.out + b.in - (a.out + a.in)),
    outreachDays,
    documents: documents.filter(
      (one) => one.kind === "proposal" || one.kind === "contract" || one.kind === "sow",
    ),
    lostReasons,
    wonReasons,
  };
}

export const salesDashboardProcedures = {
  /**
   * The sales dashboard for a year (this one by default), in the reporting currency: open and
   * weighted pipeline, wins and losses, the forecast against the revenue target, the funnel,
   * sources, outreach per rep, proposals and contracts, and win and loss reasons.
   */
  overview: teamProcedure
    .route({ method: "GET", path: "/sales/overview", summary: "The sales dashboard" })
    .input(z.object({ year: z.number().int().min(2000).max(2200).optional() }).optional())
    .output(Overview)
    .handler(async ({ input, context }) => {
      requirePermission(context, "sales.reports.view.own");
      return context.inWorkspace(async (tx) =>
        overview(tx, context, input?.year ?? Number((await today(tx)).slice(0, 4))),
      );
    }),
};
