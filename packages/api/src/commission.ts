// Pay rules and commission (CONTEXT.md: Pay rule, Commission), docs/adr/0017-sales-and-outreach.md.
//
// Commission accrues from net receipts: what landed in the bank after every leg of a payment's
// route (ADR 0016), valued in base. A payment counts for the deal its invoice bills (or, for an
// invoice with no deal, the won deal that became its project). The deal's owner earns the
// percentage their pay rule gives for the deal's value, if their own outreach with it falls in
// the rule's attribution window or a workspace owner records an exception; whoever referred it
// earns their referrer share. Worked out when
// read, from the rule in force on the day each payment was received, so a statement for a payment
// never changes when a rule does later.
//
// Who sees what: commission.view.own one's own commission and rule, commission.view.all
// everyone's (the Sales lead and the CFO); payrule.manage sets rules. Nobody else sees payments
// through this: lines are worked out by the server and only the caller's own are returned.
import type { Transaction } from "@basewyse/db";
import { proportion, toBase } from "@basewyse/db/currencies";
import {
  commissionAttributionDecision,
  deal,
  invoice,
  invoiceCheckout,
  invoiceCheckoutRefund,
  journalLine,
  lead,
  membership,
  outreachTouch,
  payment,
  payRule,
  pipelineStage,
  user,
} from "@basewyse/db/schema";
import type { CommissionTier } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { agentBehind } from "./extensions.ts";
import { rateOn, settingsOf, today } from "./ledger.ts";
import { activeMember, can, requirePermission, teamProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { announce, displayName, Person } from "./work.ts";

type Context = ApiContext & Caller;

/** Work done once the permission is checked: reads payments, invoices and touches in full. */
const asServer = <T>(context: Context, fn: (tx: Transaction) => Promise<T>) =>
  context.database.withWorkspace(context.workspaceId, fn, { membershipId: context.membership.id });

// ---------------------------------------------------------------------------------------------
// The maths, kept free of the database so it can be read and tested on its own

/** The tier a deal worth `valueBase` falls in: the first whose ceiling it does not pass. */
export function tierFor(tiers: ReadonlyArray<CommissionTier>, valueBase: number) {
  return tiers.find((one) => one.upToMinor === null || valueBase <= one.upToMinor) ?? tiers.at(-1);
}

/** `basisPoints` of `netMinor`, to the nearest minor unit. */
export const share = (netMinor: number, basisPoints: number) =>
  proportion(netMinor, basisPoints, 10_000);

// ---------------------------------------------------------------------------------------------
// Shapes

const Tier = z.object({
  /** The deal value in base this tier goes up to, inclusive; null for any value above. */
  upToMinor: z.number().int().min(0).nullable(),
  /** Hundredths of a percent of net receipts: 1000 is 10%. */
  basisPoints: z.number().int().min(0).max(10_000),
});

export const Rule = z.object({
  id: z.uuid(),
  member: Person,
  startsOn: z.string(),
  endsOn: z.string().nullable(),
  tiers: z.array(Tier),
  attributionDays: z.number().int().nullable(),
  referrerBasisPoints: z.number().int(),
  note: z.string(),
  /** The base currency tiers are in. */
  currency: z.string(),
});

const AttributionTarget = z.object({ dealId: z.uuid(), memberId: z.uuid() });

const AttributionDecision = AttributionTarget.extend({
  id: z.uuid(),
  action: z.enum(["grant", "revoke"]),
  owner: Person,
  reason: z.string(),
  recordedAt: z.iso.datetime(),
});

export const Line = z.object({
  paymentId: z.uuid(),
  receivedOn: z.string(),
  invoice: z.object({ id: z.uuid(), number: z.number().int().nullable() }),
  deal: z.object({ id: z.uuid(), title: z.string() }),
  member: Person,
  /** The deal's owner, or its referrer. */
  kind: z.enum(["rep", "referrer"]),
  /** What landed after the payment's route, in base: what commission is a share of. */
  netBaseMinor: z.number().int(),
  basisPoints: z.number().int(),
  /** Earned, in base. Zero when not attributed. */
  amountMinor: z.number().int(),
  attributed: z.boolean(),
  /** The current reviewed decision for the rep, including whether it changed this line. */
  attributionException: AttributionDecision.extend({ applied: z.boolean() }).nullable(),
  /** Why it earned nothing, or what to know about it. */
  note: z.string().nullable(),
});
export type Line = z.infer<typeof Line>;

const Expected = z.object({
  deal: z.object({ id: z.uuid(), title: z.string(), outcome: z.enum(["open", "won", "lost"]) }),
  member: Person,
  kind: z.enum(["rep", "referrer"]),
  /** The deal's value in base, weighted by its stage's probability while open. */
  basisMinor: z.number().int(),
  basisPoints: z.number().int(),
  expectedMinor: z.number().int(),
});

// ---------------------------------------------------------------------------------------------
// Working it out

interface RuleRow {
  id: string;
  memberId: string;
  startsOn: string;
  endsOn: string | null;
  tiers: Array<CommissionTier>;
  attributionDays: number | null;
  referrerBasisPoints: number;
  note: string;
}

const ruleOn = (rules: ReadonlyArray<RuleRow>, memberId: string, day: string) =>
  rules.find(
    (one) =>
      one.memberId === memberId &&
      one.startsOn <= day &&
      (one.endsOn === null || one.endsOn >= day),
  );

/** Every member's display name, by membership. */
async function namesOf(tx: Transaction) {
  const rows = await tx
    .select({ id: membership.id, name: user.name, email: user.email })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId));
  return new Map(rows.map((one) => [one.id, displayName(one.name, one.email)]));
}

function decisionOf(
  row: typeof commissionAttributionDecision.$inferSelect,
  names: Map<string, string>,
): z.infer<typeof AttributionDecision> {
  return {
    id: row.id,
    dealId: row.dealId,
    memberId: row.memberId,
    action: row.action,
    owner: { id: row.ownerId, name: names.get(row.ownerId) ?? "" },
    reason: row.reason,
    recordedAt: row.createdAt.toISOString(),
  };
}

const decisionKey = (dealId: string, memberId: string) => `${dealId}/${memberId}`;

/** A deal's value in base on `day`: at the newest rate on or before it, or null with none. */
async function valueInBase(
  tx: Transaction,
  base: string,
  row: { valueMinor: number; currency: string },
  day: string,
) {
  if (row.currency === base) {
    return row.valueMinor;
  }
  const rate = await rateOn(tx, row.currency, day);
  return rate ? toBase(row.valueMinor, row.currency, base, rate.rate) : null;
}

/** Whether `memberId` logged a touch out with the deal or its lead in the `days` up to `until`. */
async function touchedInWindow(
  tx: Transaction,
  memberId: string,
  dealId: string,
  until: Date,
  days: number,
) {
  const since = new Date(until.getTime() - days * 86_400_000);
  const [found] = await tx
    .select({ id: outreachTouch.id })
    .from(outreachTouch)
    .where(
      and(
        eq(outreachTouch.memberId, memberId),
        eq(outreachTouch.direction, "out"),
        gte(outreachTouch.happenedAt, since),
        lte(outreachTouch.happenedAt, until),
        or(
          eq(outreachTouch.dealId, dealId),
          sql`${outreachTouch.leadId} in (select ${lead.id} from ${lead} where ${lead.dealId} = ${dealId})`,
        ),
      ),
    )
    .limit(1);
  return found !== undefined;
}

export function wonDealForProject(projectId: typeof invoice.projectId | string) {
  return sql<string | null>`(select d.id from ${deal} d where d.project_id = ${projectId}
    and d.outcome = 'won' order by d.closed_at desc, d.id desc limit 1)`;
}

/** The deal an invoice bills: its own, or the won deal that became its project. */
const dealOfInvoice = sql<
  string | null
>`coalesce(${invoice.dealId}, ${wonDealForProject(invoice.projectId)})`;

/** Net cash taken from or returned to clearing, including a refund failure's reversal. */
const refundCashBase = sql<string | null>`(
  select sum(movement.base_minor)
  from ${invoiceCheckoutRefund} refund
  join ${journalLine} movement
    on movement.workspace_id = refund.workspace_id
    and movement.entry_id in (refund.entry_id, refund.failure_entry_id)
    and movement.account_id = ${invoiceCheckout.clearingAccountId}
  where refund.workspace_id = ${invoiceCheckout.workspaceId}
    and refund.checkout_id = ${invoiceCheckout.id}
)`;

/**
 * The commission lines of the payments matching `where`, for everyone: one for the deal's owner
 * and one for its referrer, where their rules give them one. Runs as the server.
 */
export async function commissionLines(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId">,
  where?: SQL,
): Promise<Array<Line>> {
  const settings = await settingsOf(tx, caller);
  const rules: Array<RuleRow> = await tx.select().from(payRule);
  if (rules.length === 0) {
    return [];
  }
  const payments = await tx
    .select({
      id: payment.id,
      receivedOn: payment.receivedOn,
      currency: payment.currency,
      amountMinor: payment.amountMinor,
      netBaseMinor: payment.netBaseMinor,
      grossBaseMinor: payment.grossBaseMinor,
      refundedMinor: invoiceCheckout.refundedMinor,
      customerCreditMinor: invoiceCheckout.customerCreditMinor,
      customerCreditBaseMinor: invoiceCheckout.customerCreditBaseMinor,
      refundCashBase,
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      dealId: dealOfInvoice,
    })
    .from(payment)
    .innerJoin(invoice, eq(invoice.id, payment.invoiceId))
    .leftJoin(invoiceCheckout, eq(invoiceCheckout.paymentId, payment.id))
    .where(where)
    .orderBy(asc(payment.receivedOn), asc(payment.createdAt));
  const names = await namesOf(tx);
  const paidDealIds = [...new Set(payments.flatMap(({ dealId }) => (dealId ? [dealId] : [])))];
  const decisions = await tx
    .selectDistinctOn([
      commissionAttributionDecision.dealId,
      commissionAttributionDecision.memberId,
    ])
    .from(commissionAttributionDecision)
    .where(inArray(commissionAttributionDecision.dealId, paidDealIds))
    .orderBy(
      commissionAttributionDecision.dealId,
      commissionAttributionDecision.memberId,
      desc(commissionAttributionDecision.revision),
    );
  const latest = new Map(decisions.map((row) => [decisionKey(row.dealId, row.memberId), row]));
  const lines: Array<Line> = [];
  const deals = new Map<string, typeof deal.$inferSelect>();
  for (const paid of payments) {
    if (!paid.dealId) {
      continue;
    }
    let row = deals.get(paid.dealId);
    if (!row) {
      [row] = await tx.select().from(deal).where(eq(deal.id, paid.dealId));
      deals.set(paid.dealId, row);
    }
    // Payments recorded before routes have no net: in base, the gross is all that is known.
    const originalNet =
      paid.netBaseMinor ??
      paid.grossBaseMinor ??
      (paid.currency === settings.baseCurrency ? paid.amountMinor : null);
    if (originalNet === null) {
      continue;
    }
    // Only the part still applied to this invoice can earn commission.
    const removed = (paid.refundedMinor ?? 0) + (paid.customerCreditMinor ?? 0);
    const net =
      removed >= paid.amountMinor
        ? 0
        : Math.max(
            0,
            originalNet + Number(paid.refundCashBase ?? 0) - (paid.customerCreditBaseMinor ?? 0),
          );
    const base = {
      paymentId: paid.id,
      receivedOn: paid.receivedOn,
      invoice: { id: paid.invoiceId, number: paid.invoiceNumber },
      deal: { id: row.id, title: row.title },
      netBaseMinor: net,
    };
    const rule = ruleOn(rules, row.ownerId, paid.receivedOn);
    if (rule) {
      const won = row.closedAt && row.outcome === "won" ? row.closedAt : null;
      const day = won ? won.toISOString().slice(0, 10) : paid.receivedOn;
      const value = await valueInBase(tx, settings.baseCurrency, row, day);
      const tier = tierFor(rule.tiers, value ?? 0);
      const hasAttribution =
        rule.attributionDays === null ||
        (await touchedInWindow(
          tx,
          row.ownerId,
          row.id,
          won ?? new Date(`${paid.receivedOn}T23:59:59Z`),
          rule.attributionDays,
        ));
      const decision = latest.get(decisionKey(row.id, row.ownerId));
      const applied = !hasAttribution && decision?.action === "grant";
      const attributed = hasAttribution || applied;
      const basisPoints = tier?.basisPoints ?? 0;
      lines.push({
        ...base,
        member: { id: row.ownerId, name: names.get(row.ownerId) ?? "" },
        kind: "rep",
        basisPoints,
        amountMinor: attributed ? share(net, basisPoints) : 0,
        attributed,
        attributionException: decision ? { ...decisionOf(decision, names), applied } : null,
        note: !attributed
          ? `No touch of theirs with it in the ${rule.attributionDays} days before it was won.`
          : value === null
            ? `No ${row.currency} rate on ${day}: the lowest tier applies.`
            : null,
      });
    }
    const referrer = row.referrerId ? ruleOn(rules, row.referrerId, paid.receivedOn) : undefined;
    if (row.referrerId && referrer && referrer.referrerBasisPoints > 0) {
      lines.push({
        ...base,
        member: { id: row.referrerId, name: names.get(row.referrerId) ?? "" },
        kind: "referrer",
        basisPoints: referrer.referrerBasisPoints,
        amountMinor: share(net, referrer.referrerBasisPoints),
        attributed: true,
        attributionException: null,
        note: null,
      });
    }
  }
  return lines;
}

/**
 * What the open and part-paid deals should still earn, by today's rules: an open deal's value
 * weighted by its stage's probability, a won deal's value less what has been paid against it.
 */
async function expectedOf(tx: Transaction, caller: Pick<Caller, "workspaceId">) {
  const settings = await settingsOf(tx, caller);
  const day = await today(tx);
  const rules: Array<RuleRow> = await tx.select().from(payRule);
  if (rules.length === 0) {
    return [];
  }
  const names = await namesOf(tx);
  const rows = await tx
    .select({ row: deal, probability: pipelineStage.probability })
    .from(deal)
    .innerJoin(pipelineStage, eq(pipelineStage.id, deal.stageId))
    .where(sql`${deal.outcome} <> 'lost'`);
  // Subtract receipts in the deal's currency before revaluing the unpaid amount. Keep the
  // booked base value for receipts in a different currency.
  const gross = sql`coalesce(${payment.grossBaseMinor}, case when ${payment.currency} = ${settings.baseCurrency} then ${payment.amountMinor} else 0 end)`;
  const removed = sql`least(${payment.amountMinor}, coalesce(${invoiceCheckout.refundedMinor}, 0) + coalesce(${invoiceCheckout.customerCreditMinor}, 0))`;
  const refundedGross = sql`round((${gross})::numeric * ${removed} / ${payment.amountMinor})`;
  const paid = await tx
    .select({
      dealId: deal.id,
      dealCurrencyMinor: sql<number>`sum(case when ${payment.currency} = ${deal.currency} then ${payment.amountMinor} - ${removed} else 0 end)::bigint`,
      otherCurrencyBase: sql<number>`sum(case when ${payment.currency} <> ${deal.currency} then ${gross} - ${refundedGross} else 0 end)::bigint`,
    })
    .from(payment)
    .innerJoin(invoice, eq(invoice.id, payment.invoiceId))
    .innerJoin(deal, eq(deal.id, dealOfInvoice))
    .leftJoin(invoiceCheckout, eq(invoiceCheckout.paymentId, payment.id))
    .groupBy(deal.id);
  const received = new Map(paid.map((one) => [one.dealId, one]));
  const out: Array<z.infer<typeof Expected>> = [];
  for (const { row, probability } of rows) {
    const value = await valueInBase(tx, settings.baseCurrency, row, day);
    if (value === null || value === 0) {
      continue;
    }
    let basis = Math.round((value * probability) / 100);
    if (row.outcome === "won") {
      const receipts = received.get(row.id);
      const remaining = Math.max(0, row.valueMinor - Number(receipts?.dealCurrencyMinor ?? 0));
      if (remaining === 0) {
        continue;
      }
      const remainingBase =
        remaining === row.valueMinor
          ? value
          : ((await valueInBase(
              tx,
              settings.baseCurrency,
              { ...row, valueMinor: remaining },
              day,
            )) ?? 0);
      basis = Math.max(0, remainingBase - Number(receipts?.otherCurrencyBase ?? 0));
    }
    if (basis === 0) {
      continue;
    }
    const ref = { id: row.id, title: row.title, outcome: row.outcome };
    const rule = ruleOn(rules, row.ownerId, day);
    const tier = rule ? tierFor(rule.tiers, value) : undefined;
    if (tier && tier.basisPoints > 0) {
      out.push({
        deal: ref,
        member: { id: row.ownerId, name: names.get(row.ownerId) ?? "" },
        kind: "rep",
        basisMinor: basis,
        basisPoints: tier.basisPoints,
        expectedMinor: share(basis, tier.basisPoints),
      });
    }
    const referrer = row.referrerId ? ruleOn(rules, row.referrerId, day) : undefined;
    if (row.referrerId && referrer && referrer.referrerBasisPoints > 0) {
      out.push({
        deal: ref,
        member: { id: row.referrerId, name: names.get(row.referrerId) ?? "" },
        kind: "referrer",
        basisMinor: basis,
        basisPoints: referrer.referrerBasisPoints,
        expectedMinor: share(basis, referrer.referrerBasisPoints),
      });
    }
  }
  return out;
}

/** Keeps only the caller's own, unless they see everyone's commission. */
const mineUnlessAll = <T extends { member: { id: string } }>(caller: Caller, rows: Array<T>) =>
  can(caller, "commission.view.all")
    ? rows
    : rows.filter((one) => one.member.id === caller.membership.id);

async function rulesOf(tx: Transaction, caller: Pick<Caller, "workspaceId">, where?: SQL) {
  const settings = await settingsOf(tx, caller);
  const names = await namesOf(tx);
  const rows = await tx
    .select()
    .from(payRule)
    .where(where)
    .orderBy(asc(payRule.memberId), asc(payRule.startsOn));
  return rows.map((row) => ({
    id: row.id,
    member: { id: row.memberId, name: names.get(row.memberId) ?? "" },
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    tiers: row.tiers,
    attributionDays: row.attributionDays,
    referrerBasisPoints: row.referrerBasisPoints,
    note: row.note,
    currency: settings.baseCurrency,
  }));
}

// ---------------------------------------------------------------------------------------------
// Procedures

const Overview = z.object({
  year: z.number().int(),
  /** The base currency every amount is in. */
  currency: z.string(),
  members: z.array(
    z.object({
      member: Person,
      earnedMinor: z.number().int(),
      expectedMinor: z.number().int(),
      /** Receipts this year on their deals that earned nothing, outside the window. */
      unattributedCount: z.number().int(),
    }),
  ),
  lines: z.array(Line),
  expected: z.array(Expected),
  /** Sees everyone's (commission.view.all), not only their own. */
  all: z.boolean(),
  canManage: z.boolean(),
  canOverrideAttribution: z.boolean(),
});

type AttributionReviewer = Pick<ApiContext, "headers"> & { membership: { owner: boolean } };

async function canOverrideAttribution(context: AttributionReviewer) {
  return context.membership.owner && !(await agentBehind(context.headers));
}

async function requireAttributionOwner(context: AttributionReviewer) {
  if (!(await canOverrideAttribution(context))) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only a workspace owner can review commission attribution exceptions.",
    });
  }
}

const decisionsFor = ({ dealId, memberId }: z.infer<typeof AttributionTarget>) =>
  and(
    eq(commissionAttributionDecision.dealId, dealId),
    eq(commissionAttributionDecision.memberId, memberId),
  );

export const commissionProcedures = {
  /** Pay rules: the caller's own, or everyone's with commission.view.all. */
  rules: teamProcedure
    .route({ method: "GET", path: "/commission/rules", summary: "Pay rules" })
    .output(z.object({ rules: z.array(Rule), canManage: z.boolean() }))
    .handler(async ({ context }) => {
      requirePermission(context, "commission.view.own");
      const rules = await context.inWorkspace((tx) => rulesOf(tx, context));
      return { rules: mineUnlessAll(context, rules), canManage: can(context, "payrule.manage") };
    }),

  /**
   * Sets a member's pay rule from `startsOn`: tiers of a percentage of net receipts by deal value
   * in base, the attribution window, and their referrer share. Their current rule ends the day
   * before. Needs payrule.manage. Rules are never rewritten, so past statements stay as they were.
   */
  setRule: teamProcedure
    .route({ method: "POST", path: "/commission/rules", summary: "Set a member's pay rule" })
    .input(
      z.object({
        memberId: z.uuid(),
        startsOn: z.iso.date(),
        tiers: z
          .array(Tier)
          .min(1)
          .max(10)
          .refine(
            (tiers) =>
              tiers.every(
                (one, index) =>
                  (index === tiers.length - 1) === (one.upToMinor === null) &&
                  (index === 0 ||
                    (tiers[index - 1].upToMinor ?? Infinity) < (one.upToMinor ?? Infinity)),
              ),
            "Tiers go up in value, and only the last is open-ended.",
          ),
        attributionDays: z.number().int().min(1).max(3650).nullable().default(null),
        referrerBasisPoints: z.number().int().min(0).max(10_000).default(0),
        note: z.string().trim().max(500).default(""),
      }),
    )
    .output(Rule)
    .handler(async ({ input, context }) => {
      requirePermission(context, "payrule.manage");
      const made = await asServer(context, async (tx) => {
        const [who] = await tx
          .select({ client: membership.client })
          .from(membership)
          .where(and(activeMember, eq(membership.id, input.memberId)));
        if (!who || who.client) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Pay rules are for members of this workspace who are not clients.",
          });
        }
        // One member's rules change one at a time.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.memberId}))`);
        const [later] = await tx
          .select({ id: payRule.id })
          .from(payRule)
          .where(and(eq(payRule.memberId, input.memberId), gte(payRule.startsOn, input.startsOn)));
        if (later) {
          throw new ORPCError("CONFLICT", {
            message: "They have a rule starting on or after that day. Start the new one later.",
          });
        }
        await tx
          .update(payRule)
          .set({ endsOn: sql`(${input.startsOn}::date - 1)` })
          .where(and(eq(payRule.memberId, input.memberId), isNull(payRule.endsOn)));
        const [row] = await tx
          .insert(payRule)
          .values({
            workspaceId: context.workspaceId,
            memberId: input.memberId,
            startsOn: input.startsOn,
            tiers: input.tiers,
            attributionDays: input.attributionDays,
            referrerBasisPoints: input.referrerBasisPoints,
            note: input.note,
            createdById: context.membership.id,
          })
          .returning({ id: payRule.id });
        const [rule] = await rulesOf(tx, context, eq(payRule.id, row.id));
        return rule;
      });
      await announce(context, {
        type: "sales.changed",
        workspaceId: context.workspaceId,
        what: "commission",
      });
      return made;
    }),

  setAttributionException: teamProcedure
    .route({
      method: "POST",
      path: "/commission/deals/{dealId}/attribution",
      summary: "Record or correct a commission attribution exception",
    })
    .input(
      AttributionTarget.extend({
        action: z.enum(["grant", "revoke"]),
        reason: z.string().trim().min(1).max(500),
        expectedId: z.uuid().nullable(),
      }),
    )
    .output(AttributionDecision)
    .handler(async ({ input, context }) => {
      await requireAttributionOwner(context);
      const decision = await asServer(context, async (tx) => {
        // Serialize decisions and deal owner changes to preserve their ordering and target.
        const [target] = await tx
          .select({ ownerId: deal.ownerId })
          .from(deal)
          .where(eq(deal.id, input.dealId))
          .for("update");
        if (!target) {
          throw new ORPCError("NOT_FOUND", { message: "No such deal in this workspace." });
        }
        const [current] = await tx
          .select()
          .from(commissionAttributionDecision)
          .where(decisionsFor(input))
          .orderBy(desc(commissionAttributionDecision.revision))
          .limit(1);
        if ((current?.id ?? null) !== input.expectedId) {
          throw new ORPCError("CONFLICT", {
            message: "The exception changed. Refresh its history before recording a decision.",
          });
        }
        if (input.action === "grant" && target.ownerId !== input.memberId) {
          throw new ORPCError("BAD_REQUEST", { message: "Choose the rep who owns the deal." });
        }
        if (input.action === "revoke" && current?.action !== "grant") {
          throw new ORPCError("BAD_REQUEST", {
            message: "There is no active exception to revoke.",
          });
        }
        const [row] = await tx
          .insert(commissionAttributionDecision)
          .values({
            workspaceId: context.workspaceId,
            dealId: input.dealId,
            memberId: input.memberId,
            ownerId: context.membership.id,
            action: input.action,
            reason: input.reason,
            revision: (current?.revision ?? 0) + 1,
            createdAt: sql`clock_timestamp()`,
          })
          .returning();
        return decisionOf(row, await namesOf(tx));
      });
      await announce(context, {
        type: "sales.changed",
        workspaceId: context.workspaceId,
        what: "commission",
      });
      return decision;
    }),

  attributionHistory: teamProcedure
    .route({
      method: "GET",
      path: "/commission/deals/{dealId}/attribution",
      summary: "Commission attribution decision history for a deal and rep",
    })
    .input(AttributionTarget)
    .output(z.object({ decisions: z.array(AttributionDecision) }))
    .handler(async ({ input, context }) => {
      await requireAttributionOwner(context);
      return asServer(context, async (tx) => {
        const [target] = await tx
          .select({ id: deal.id })
          .from(deal)
          .where(eq(deal.id, input.dealId));
        if (!target) {
          throw new ORPCError("NOT_FOUND", { message: "No such deal in this workspace." });
        }
        const rows = await tx
          .select()
          .from(commissionAttributionDecision)
          .where(decisionsFor(input))
          .orderBy(desc(commissionAttributionDecision.revision));
        const names = await namesOf(tx);
        return { decisions: rows.map((row) => decisionOf(row, names)) };
      });
    }),

  /**
   * Commission for a year: earned (from net receipts received that year) and expected (from the
   * open and part-paid deals), per member and line by line. The caller's own, or everyone's with
   * commission.view.all.
   */
  overview: teamProcedure
    .route({ method: "GET", path: "/commission", summary: "Commission, earned and expected" })
    .input(z.object({ year: z.number().int().min(2000).max(2200).optional() }).optional())
    .output(Overview)
    .handler(async ({ input, context }) => {
      requirePermission(context, "commission.view.own");
      return asServer(context, async (tx) => {
        const settings = await settingsOf(tx, context);
        const year = input?.year ?? Number((await today(tx)).slice(0, 4));
        const all = await commissionLines(
          tx,
          context,
          and(gte(payment.receivedOn, `${year}-01-01`), lte(payment.receivedOn, `${year}-12-31`)),
        );
        const lines = mineUnlessAll(context, all);
        const expected = mineUnlessAll(context, await expectedOf(tx, context));
        const members = new Map<string, z.infer<typeof Overview>["members"][number]>();
        const entry = (member: { id: string; name: string }) => {
          let found = members.get(member.id);
          if (!found) {
            found = { member, earnedMinor: 0, expectedMinor: 0, unattributedCount: 0 };
            members.set(member.id, found);
          }
          return found;
        };
        for (const line of lines) {
          const one = entry(line.member);
          one.earnedMinor += line.amountMinor;
          if (!line.attributed) {
            one.unattributedCount += 1;
          }
        }
        for (const one of expected) {
          entry(one.member).expectedMinor += one.expectedMinor;
        }
        return {
          year,
          currency: settings.baseCurrency,
          members: [...members.values()].sort((a, b) => a.member.name.localeCompare(b.member.name)),
          lines,
          expected,
          all: can(context, "commission.view.all"),
          canManage: can(context, "payrule.manage"),
          canOverrideAttribution: await canOverrideAttribution(context),
        };
      });
    }),

  /**
   * The commission statement for one payment: what it was, what landed, and each line it gives.
   * Only the caller's own lines, unless they see everyone's; NOT_FOUND when none are theirs.
   */
  statement: teamProcedure
    .route({
      method: "GET",
      path: "/commission/payments/{paymentId}",
      summary: "A payment's commission",
    })
    .input(z.object({ paymentId: z.uuid() }))
    .output(
      z.object({
        payment: z.object({
          id: z.uuid(),
          receivedOn: z.string(),
          currency: z.string(),
          amountMinor: z.number().int(),
          route: z.string(),
          netBaseMinor: z.number().int().nullable(),
        }),
        currency: z.string(),
        lines: z.array(Line),
        canOverrideAttribution: z.boolean(),
      }),
    )
    .handler(async ({ input, context }) => {
      requirePermission(context, "commission.view.own");
      return asServer(context, async (tx) => {
        const settings = await settingsOf(tx, context);
        const [paid] = await tx.select().from(payment).where(eq(payment.id, input.paymentId));
        const lines = paid
          ? mineUnlessAll(context, await commissionLines(tx, context, eq(payment.id, paid.id)))
          : [];
        if (!paid || (lines.length === 0 && !can(context, "commission.view.all"))) {
          throw new ORPCError("NOT_FOUND", { message: "No commission of yours on that payment." });
        }
        return {
          payment: {
            id: paid.id,
            receivedOn: paid.receivedOn,
            currency: paid.currency,
            amountMinor: paid.amountMinor,
            route: paid.route,
            netBaseMinor: paid.netBaseMinor,
          },
          currency: settings.baseCurrency,
          lines,
          canOverrideAttribution: await canOverrideAttribution(context),
        };
      });
    }),
};
