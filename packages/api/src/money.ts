// Money (CONTEXT.md: Invoice, Void, Payment, Ledger, Account, Journal entry), on the double-entry
// ledger of ADR 0001.
//
// Who sees what (docs/adr/0014-roles-and-permissions.md):
// - Each step is its own permission, so the work can be split between people: invoice.create
//   writes drafts, invoice.send sends them, invoice.void voids them, payment.record records
//   payments. invoice.view.all sees every invoice and the Money figures; invoice.view.project only
//   the invoices of the projects the member is on, and drafts only for those projects.
// - Team members without any of these see none of it.
// - Client members see none of it here. The portal shows them their own company's invoices once
//   they are sent (portal.ts), and they hear `invoice.changed` for those.
//
// How it posts (every amount in the invoice's currency, each line also valued in base, ledger.ts):
// - Sending an invoice gives it the next number and posts: debit the company's receivable, credit
//   income, for its total, on its issue date.
// - A payment posts: debit bank (or cash), credit the company's receivable at the base value it
//   was booked at, and the difference to exchange gains and losses.
// - Voiding a sent invoice posts the exact reverse of its sending entry, pointing back at it.
// Paid, partly paid, what is owed and every figure on the Money screen are read from the ledger.
import { createHash, createHmac } from "node:crypto";

import type { Transaction } from "@basewyse/db";
import {
  company,
  deal,
  invoice,
  invoiceCheckout,
  invoiceDelivery,
  invoiceFirstView,
  invoiceLine,
  invoiceReminder,
  invoiceSequence,
  journalEntry,
  journalLine,
  ledgerAccount,
  ledgerBalance,
  membership,
  payment,
  paymentLeg,
  paymentMethod,
  programme,
  project,
  projectMember,
  user,
  workspace,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Permission } from "@basewyse/db/permissions";
import { z } from "zod";

import { clientResourceReaders } from "./client-resource.ts";
import { wonDealForProject } from "./commission.ts";
import type { ApiContext } from "./context.ts";
import {
  lockCheckoutInvoice,
  pendingCheckout,
  recoverExpiredCheckout,
} from "./invoice-checkout-reservation.ts";
import {
  deliveryOf,
  InvoiceDelivery,
  invoicePortalPath,
  invoiceRecipients,
} from "./invoice-delivery.ts";
import { Currency, Day, ValueMinor } from "./pipeline.ts";
import { programmeOf } from "./programmes.ts";
import { holds, membersHolding } from "./access.ts";
import { proportion } from "@basewyse/db/currencies";
import { accountFor, post, rateOn, settingsOf, today } from "./ledger.ts";
import type { RoleCode } from "./ledger.ts";
import { LEG_KINDS, LegInput, planRoute, valueRoute } from "./routes.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { announce, CompanyRef, displayName, Person } from "./work.ts";

/** A procedure for one money step: team members holding `permission` (or a wider one). */
const moneyStep = (permission: Permission) =>
  teamProcedure.use(({ context, next }) => {
    requirePermission(context, permission);
    return next();
  });

// ---------------------------------------------------------------------------------------------
// Shapes

/** Where an invoice is, as people see it. Paid and partly paid come from the ledger. */
export const INVOICE_STATES = ["draft", "sent", "partly_paid", "paid", "void"] as const;
export const InvoiceState = z.enum(INVOICE_STATES);
const Method = z.enum(paymentMethod.enumValues);

/** An amount in one currency. Totals across currencies are lists of these, never one sum. */
export const Amount = z.object({ currency: z.string(), minor: z.number().int() });
type Amount = z.infer<typeof Amount>;

export const InvoiceSummary = z.object({
  id: z.uuid(),
  /** Given when it is sent, 1, 2, 3 per workspace. Null on a draft, or a draft that was voided. */
  number: z.number().int().nullable(),
  state: InvoiceState,
  company: CompanyRef,
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** The effective programme, including where it is inherited from a project. */
  programme: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Direct attachment. Empty when the programme is inherited from the project. */
  programmeId: z.uuid().nullable(),
  currency: z.string(),
  totalMinor: z.number().int(),
  /** Paid so far, from the ledger. */
  paidMinor: z.number().int(),
  /** Still owed, from the ledger. Zero on drafts and void invoices. */
  dueMinor: z.number().int(),
  /** Calendar days, `YYYY-MM-DD`. */
  issuedOn: z.string().nullable(),
  dueOn: z.string().nullable(),
  /** Sent, not fully paid, and past its due date. */
  overdue: z.boolean(),
  sentAt: z.date().nullable(),
  createdAt: z.date(),
});
export type InvoiceSummary = z.infer<typeof InvoiceSummary>;

const LineInput = z.object({
  description: z.string().trim().min(1).max(500),
  /** Up to two decimals, such as 1.5 hours. */
  quantity: z
    .number()
    .positive()
    .max(1_000_000)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, {
      message: "Use at most two decimals for a quantity.",
    }),
  unitPriceMinor: ValueMinor,
});

const Line = LineInput.extend({ id: z.uuid(), amountMinor: z.number().int() });

export const Leg = z.object({
  kind: z.enum(LEG_KINDS),
  currency: z.string(),
  amountMinor: z.number().int(),
  toCurrency: z.string().nullable(),
  toMinor: z.number().int().nullable(),
  /** A conversion's rate: what came out per one unit of what went in. */
  rate: z.string().nullable(),
  account: z.string().nullable(),
  baseMinor: z.number().int(),
  note: z.string(),
});

const Payment = z.object({
  id: z.uuid(),
  /** The gross the client paid against the invoice, in its currency. */
  amountMinor: z.number().int(),
  customerCreditMinor: z.number().int(),
  receivedOn: z.string(),
  method: Method,
  reference: z.string(),
  /** The way the money came, such as `Upwork → Payoneer → Bank`. */
  route: z.string(),
  /** Fees, withholding and conversions on the way, in order. */
  legs: z.array(Leg),
  /** What landed, and where. Null on payments recorded before routes. */
  net: z.object({ currency: z.string(), amountMinor: z.number().int() }).nullable(),
  account: z.string().nullable(),
  /** The realised exchange gain (positive) or loss, in base. */
  fxBaseMinor: z.number().int().nullable(),
  recordedBy: Person,
  createdAt: z.date(),
});

const Entry = z.object({
  id: z.uuid(),
  postedOn: z.string(),
  memo: z.string(),
  reversesId: z.uuid().nullable(),
  lines: z.array(
    z.object({ account: z.string(), currency: z.string(), amountMinor: z.number().int() }),
  ),
});

const InvoiceDeal = z.object({ id: z.uuid(), title: z.string(), number: z.number().int() });
const invoiceDealColumns = { id: deal.id, title: deal.title, number: deal.number };

const InvoiceDetails = InvoiceSummary.extend({
  /** The explicitly billed deal, when visible to the caller. */
  deal: InvoiceDeal.nullable(),
  notes: z.string(),
  /** Paid ahead of the work (CONTEXT.md, Customer advance). */
  advance: z.boolean(),
  /** When an advance booked as a liability was recognised as income. */
  recognisedAt: z.date().nullable(),
  lines: z.array(Line),
  payments: z.array(Payment),
  /** What it posted to the ledger, oldest first. */
  entries: z.array(Entry),
  createdBy: Person,
  voidedAt: z.date().nullable(),
  voidReason: z.string().nullable(),
  /** The workspace sending it, for the printed invoice. */
  from: z.string(),
  /** Reminders emailed to the client, oldest first (staff only; none for a client). */
  reminders: z.array(z.object({ sentAt: z.date(), sentTo: z.array(z.string()), by: Person })),
  /** Initial portal link delivery. Null for drafts and invoices issued before delivery tracking. */
  delivery: InvoiceDelivery.nullable(),
  /** The first time an authorized client member opened the invoice in the portal. */
  firstViewedAt: z.date().nullable(),
});
const InvoicePage = InvoiceDetails.extend({
  /** An opaque value for checking that the billed deal stayed the same during send review. */
  dealRevision: z.string(),
});
export type InvoicePage = z.infer<typeof InvoicePage>;

const Notes = z.string().trim().max(5000);

const CreateInvoice = z.object({
  /** A retry identifier scoped to the current workspace and member. */
  requestId: z.uuid().optional(),
  companyId: z.uuid(),
  projectId: z.uuid().nullable().optional(),
  programmeId: z.uuid().nullable().optional(),
  /** The deal it bills: its owner earns commission on what is paid against it. */
  dealId: z.uuid().nullable().optional(),
  currency: Currency.default("USD"),
  issuedOn: Day.nullable().optional(),
  dueOn: Day.nullable().optional(),
  notes: Notes.optional(),
  /** Paid ahead of the work: booked as a liability if the workspace says so. */
  advance: z.boolean().optional(),
  lines: z.array(LineInput).max(200).default([]),
});

// ---------------------------------------------------------------------------------------------
// Posting (ledger.ts values every line in base and balances it there)

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const invoiceLabel = (number: number) => `INV-${String(number).padStart(4, "0")}`;

// ---------------------------------------------------------------------------------------------
// Reading invoices

const bigintSum = (expression: SQL) =>
  sql<number>`coalesce(${expression}, 0)::bigint`.mapWith(Number);

/**
 * What the ledger says about each invoice, added up per invoice in one grouped pass over the
 * receivable lines and joined on `invoice_id`: what is still owed, and what has been paid.
 *
 * A lateral join per invoice looked cheaper but let the planner start from the receivable
 * accounts and probe every receivable line once per invoice (seconds on a few thousand lines,
 * because row-level security checks each probe). Grouping is one scan; with a single invoice in
 * `where`, Postgres pushes its id into the group and reads only its entries by
 * `journal_entry_invoice_idx`.
 */
function ledgerOfInvoice(tx: Transaction) {
  return tx
    .select({
      invoiceId: sql<string>`${journalEntry.invoiceId}`.as("ledger_invoice_id"),
      dueMinor: bigintSum(sql`sum(${journalLine.amountMinor})`).as("due_minor"),
      paidMinor: bigintSum(
        sql`-sum(${journalLine.amountMinor}) filter (where ${journalEntry.paymentId} is not null)`,
      ).as("paid_minor"),
    })
    .from(journalLine)
    .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
    .where(and(eq(ledgerAccount.code, "receivable"), isNotNull(journalEntry.invoiceId)))
    .groupBy(journalEntry.invoiceId)
    .as("ledger");
}

/** Which invoices `invoice.list` filters to, by state (docs/api.md). */
export type InvoiceFilter = (typeof INVOICE_STATES)[number] | "open" | "overdue";

/** `filter` as a condition on an invoice and its ledger, so it can page in the database. */
function stateIs(filter: InvoiceFilter, ledger: ReturnType<typeof ledgerOfInvoice>): SQL {
  const due = sql`coalesce(${ledger.dueMinor}, 0)`;
  const paid = sql`coalesce(${ledger.paidMinor}, 0)`;
  switch (filter) {
    case "draft":
    case "void":
      return eq(invoice.status, filter);
    case "sent":
      return sql`(${invoice.status} = 'sent' and ${due} > 0 and ${paid} <= 0)`;
    case "partly_paid":
      return sql`(${invoice.status} = 'sent' and ${due} > 0 and ${paid} > 0)`;
    case "paid":
      return sql`(${invoice.status} = 'sent' and ${due} <= 0)`;
    case "open":
      return sql`(${invoice.status} = 'sent' and ${due} > 0)`;
    case "overdue":
      return sql`(${invoice.status} = 'sent' and ${due} > 0 and ${invoice.dueOn} < current_date)`;
  }
}

/**
 * The invoices after `afterId` in the list's order (drafts first, newest first, then the newest
 * number first), compared in the database so timestamps keep their full precision.
 */
function after(afterId: string): SQL {
  const at = (column: SQL) =>
    sql`(select ${column} from ${invoice} where ${invoice.id} = ${afterId})`;
  const number = at(sql`${invoice.number}`);
  const created = at(sql`${invoice.createdAt}`);
  const olderTie = sql`(${invoice.createdAt}, ${invoice.id}) < (${created}, ${afterId}::uuid)`;
  return sql`(case when ${number} is null
    then (${invoice.number} is not null or (${invoice.number} is null and ${olderTie}))
    else (${invoice.number} < ${number} or (${invoice.number} = ${number} and ${olderTie})) end)`;
}

function stateOf(row: { status: string; paidMinor: number; dueMinor: number }) {
  if (row.status === "draft" || row.status === "void") {
    return row.status;
  }
  if (row.dueMinor <= 0) {
    return "paid";
  }
  return row.paidMinor > 0 ? "partly_paid" : "sent";
}

/**
 * Invoices matching `where`, with their company, project, and what the ledger says about them.
 * `state` filters by where they are, `afterId` and `limit` take one page.
 */
export async function loadInvoices(
  tx: Transaction,
  where?: SQL,
  page: { state?: InvoiceFilter; afterId?: string; limit?: number } = {},
): Promise<Array<InvoiceSummary>> {
  const ledger = ledgerOfInvoice(tx);
  const rows = await tx
    .select({
      id: invoice.id,
      number: invoice.number,
      status: invoice.status,
      currency: invoice.currency,
      totalMinor: invoice.totalMinor,
      issuedOn: invoice.issuedOn,
      dueOn: invoice.dueOn,
      sentAt: invoice.sentAt,
      createdAt: invoice.createdAt,
      companyId: company.id,
      companyName: company.name,
      projectId: project.id,
      projectName: project.name,
      programmeId: invoice.programmeId,
      effectiveProgrammeId: programme.id,
      programmeName: programme.name,
      paidMinor: sql<number>`coalesce(${ledger.paidMinor}, 0)`.mapWith(Number),
      dueMinor: sql<number>`coalesce(${ledger.dueMinor}, 0)`.mapWith(Number),
      overdue: sql<boolean>`(${invoice.status} = 'sent' and ${invoice.dueOn} < current_date and coalesce(${ledger.dueMinor}, 0) > 0)`,
    })
    .from(invoice)
    .innerJoin(company, eq(company.id, invoice.companyId))
    .leftJoin(project, eq(project.id, invoice.projectId))
    .leftJoin(
      programme,
      eq(programme.id, sql`coalesce(${invoice.programmeId}, ${project.programmeId})`),
    )
    .leftJoin(ledger, eq(ledger.invoiceId, invoice.id))
    .where(
      and(
        where,
        page.state ? stateIs(page.state, ledger) : undefined,
        page.afterId ? after(page.afterId) : undefined,
      ),
    )
    // Drafts first, then the newest number first.
    .orderBy(sql`${invoice.number} desc nulls first`, desc(invoice.createdAt), desc(invoice.id))
    .limit(page.limit ?? Number.MAX_SAFE_INTEGER);
  return rows.map(
    ({
      companyId,
      companyName,
      projectId,
      projectName,
      effectiveProgrammeId,
      programmeName,
      status,
      ...row
    }) => ({
      ...row,
      state: stateOf({ status, paidMinor: row.paidMinor, dueMinor: row.dueMinor }),
      company: { id: companyId, name: companyName },
      project: projectId && projectName ? { id: projectId, name: projectName } : null,
      programme:
        effectiveProgrammeId && programmeName
          ? { id: effectiveProgrammeId, name: programmeName }
          : null,
    }),
  );
}

/** Sent invoices, not fully paid, past their due date: invoice items in owners' and admins' Needs you. */
export async function overdueInvoices(tx: Transaction) {
  const rows = await loadInvoices(tx, undefined, { state: "overdue" });
  // Oldest due first: the longest waiting needs you most.
  return rows.sort((a, b) => (a.dueOn ?? "").localeCompare(b.dueOn ?? ""));
}

async function readInvoicePage(tx: Transaction, invoiceId: string) {
  const [summary] = await loadInvoices(tx, eq(invoice.id, invoiceId));
  if (!summary) {
    throw new ORPCError("NOT_FOUND", { message: "No such invoice in this workspace." });
  }
  const [row] = await tx
    .select({
      notes: invoice.notes,
      advance: invoice.advance,
      recognisedAt: invoice.recognisedAt,
      voidedAt: invoice.voidedAt,
      voidReason: invoice.voidReason,
      createdById: invoice.createdById,
      creatorName: user.name,
      creatorEmail: user.email,
      from: workspace.name,
      deal: invoiceDealColumns,
      dealId: invoice.dealId,
      projectId: invoice.projectId,
    })
    .from(invoice)
    .innerJoin(membership, eq(membership.id, invoice.createdById))
    .innerJoin(user, eq(user.id, membership.userId))
    .innerJoin(workspace, eq(workspace.id, invoice.workspaceId))
    .leftJoin(deal, and(eq(deal.id, invoice.dealId), eq(deal.companyId, invoice.companyId)))
    .where(eq(invoice.id, invoiceId));
  const lines = await tx
    .select({
      id: invoiceLine.id,
      description: invoiceLine.description,
      quantity: invoiceLine.quantity,
      unitPriceMinor: invoiceLine.unitPriceMinor,
      amountMinor: invoiceLine.amountMinor,
    })
    .from(invoiceLine)
    .where(eq(invoiceLine.invoiceId, invoiceId))
    .orderBy(asc(invoiceLine.position));
  const payments = await tx
    .select({
      id: payment.id,
      amountMinor: payment.amountMinor,
      customerCreditMinor: invoiceCheckout.customerCreditMinor,
      receivedOn: payment.receivedOn,
      method: payment.method,
      reference: payment.reference,
      route: payment.route,
      netCurrency: payment.netCurrency,
      netMinor: payment.netMinor,
      fxBaseMinor: payment.fxBaseMinor,
      account: ledgerAccount.name,
      createdAt: payment.createdAt,
      byId: payment.createdById,
      byName: user.name,
      byEmail: user.email,
    })
    .from(payment)
    .innerJoin(membership, eq(membership.id, payment.createdById))
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(ledgerAccount, eq(ledgerAccount.id, payment.accountId))
    .leftJoin(
      invoiceCheckout,
      and(
        eq(invoiceCheckout.workspaceId, payment.workspaceId),
        eq(invoiceCheckout.paymentId, payment.id),
      ),
    )
    .where(eq(payment.invoiceId, invoiceId))
    .orderBy(asc(payment.receivedOn), asc(payment.createdAt));
  const legs =
    payments.length === 0
      ? []
      : await tx
          .select({
            paymentId: paymentLeg.paymentId,
            kind: paymentLeg.kind,
            currency: paymentLeg.currency,
            amountMinor: paymentLeg.amountMinor,
            toCurrency: paymentLeg.toCurrency,
            toMinor: paymentLeg.toMinor,
            rate: paymentLeg.rate,
            account: ledgerAccount.name,
            baseMinor: paymentLeg.baseMinor,
            note: paymentLeg.note,
          })
          .from(paymentLeg)
          .leftJoin(ledgerAccount, eq(ledgerAccount.id, paymentLeg.accountId))
          .where(
            inArray(
              paymentLeg.paymentId,
              payments.map((one) => one.id),
            ),
          )
          .orderBy(asc(paymentLeg.position));
  const entries = await tx
    .select({
      id: journalEntry.id,
      postedOn: journalEntry.postedOn,
      memo: journalEntry.memo,
      reversesId: journalEntry.reversesId,
    })
    .from(journalEntry)
    .where(eq(journalEntry.invoiceId, invoiceId))
    .orderBy(asc(journalEntry.createdAt));
  const entryLines =
    entries.length === 0
      ? []
      : await tx
          .select({
            entryId: journalLine.entryId,
            account: ledgerAccount.name,
            currency: journalLine.currency,
            amountMinor: journalLine.amountMinor,
          })
          .from(journalLine)
          .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
          .where(
            inArray(
              journalLine.entryId,
              entries.map((one) => one.id),
            ),
          )
          // Debits first, as a ledger is read.
          .orderBy(desc(journalLine.amountMinor));
  const reminders = await tx
    .select({
      sentAt: invoiceReminder.sentAt,
      sentTo: invoiceReminder.sentTo,
      byId: invoiceReminder.sentById,
      byName: user.name,
      byEmail: user.email,
    })
    .from(invoiceReminder)
    .innerJoin(membership, eq(membership.id, invoiceReminder.sentById))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(invoiceReminder.invoiceId, invoiceId))
    .orderBy(asc(invoiceReminder.sentAt));
  const [firstView] = await tx
    .select({ viewedAt: invoiceFirstView.viewedAt })
    .from(invoiceFirstView)
    .where(eq(invoiceFirstView.invoiceId, invoiceId));
  const page: z.infer<typeof InvoiceDetails> = {
    ...summary,
    deal: row.deal,
    notes: row.notes,
    advance: row.advance,
    recognisedAt: row.recognisedAt,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
    from: row.from,
    createdBy: { id: row.createdById, name: displayName(row.creatorName, row.creatorEmail) },
    lines,
    payments: payments.map(({ byId, byName, byEmail, netCurrency, netMinor, ...one }) => ({
      ...one,
      customerCreditMinor: one.customerCreditMinor ?? 0,
      net:
        netCurrency && netMinor !== null ? { currency: netCurrency, amountMinor: netMinor } : null,
      legs: legs
        .filter((leg) => leg.paymentId === one.id)
        .map(({ paymentId: _payment, ...leg }) => leg),
      recordedBy: { id: byId, name: displayName(byName, byEmail) },
    })),
    entries: entries.map((entry) => ({
      ...entry,
      lines: entryLines
        .filter((line) => line.entryId === entry.id)
        .map(({ entryId: _entry, ...line }) => line),
    })),
    reminders: reminders.map(({ byId, byName, byEmail, ...one }) => ({
      ...one,
      by: { id: byId, name: displayName(byName, byEmail) },
    })),
    delivery: await deliveryOf(tx, invoiceId),
    firstViewedAt: firstView?.viewedAt ?? null,
  };
  return { page, dealId: row.dealId, projectId: row.projectId };
}

export async function loadPage(tx: Transaction, invoiceId: string) {
  return (await readInvoicePage(tx, invoiceId)).page;
}

async function invoiceDealRevision(
  tx: Transaction,
  auth: ApiContext["auth"],
  row: { id: string; dealId: string | null; projectId: string | null },
) {
  const { dealId, projectId } = row;
  const fallback = !dealId && projectId ? await fallbackDeal(tx, projectId) : null;
  const { secret } = await auth.$context;
  return createHmac("sha256", secret)
    .update(`invoice.deal:${row.id}:${dealId ?? ""}:${fallback ?? ""}`)
    .digest("base64url");
}

/** Resolve the commission fallback as the server without returning the deal to the caller. */
function fallbackDeal(tx: Transaction, projectId: string) {
  // Keep the lookup on the invoice's connection and restore its deal scope at the savepoint.
  return tx.transaction(async (readTx) => {
    const [{ scope }] = await readTx.execute<{ scope: string }>(
      sql`select current_setting('app.scope.deals') as scope`,
    );
    await readTx.execute(sql`select set_config('app.scope.deals', 'all', true)`);
    const [{ id }] = await readTx.execute<{ id: string | null }>(
      sql`select ${wonDealForProject(projectId)} as id`,
    );
    await readTx.execute(sql`select set_config('app.scope.deals', ${scope}, true)`);
    return id;
  });
}

async function loadStaffPage(tx: Transaction, auth: ApiContext["auth"], invoiceId: string) {
  const { page, dealId, projectId } = await readInvoicePage(tx, invoiceId);
  return {
    ...page,
    dealRevision: await invoiceDealRevision(tx, auth, { id: invoiceId, dealId, projectId }),
  };
}

/** How many reminders each invoice has had and when the last went, for Receivables. */
export async function remindersOf(tx: Transaction, invoiceIds: ReadonlyArray<string>) {
  if (invoiceIds.length === 0) {
    return new Map<string, { count: number; lastAt: Date }>();
  }
  const rows = await tx
    .select({
      invoiceId: invoiceReminder.invoiceId,
      count: sql<number>`count(*)::int`.mapWith(Number),
      lastAt: sql<Date>`max(${invoiceReminder.sentAt})`.mapWith(
        (value: string | Date) => new Date(value),
      ),
    })
    .from(invoiceReminder)
    .where(inArray(invoiceReminder.invoiceId, [...invoiceIds]))
    .groupBy(invoiceReminder.invoiceId);
  return new Map(rows.map((one) => [one.invoiceId, { count: one.count, lastAt: one.lastAt }]));
}

/** Reminders one invoice may have in a day, so a held-down key cannot flood a client's inbox. */
const REMINDERS_PER_INVOICE_PER_DAY = 3;

/** Locks one invoice for a change, so two sends, payments or voids happen one after the other. */
export async function lockInvoice(tx: Transaction, invoiceId: string) {
  await lockCheckoutInvoice(tx, invoiceId);
  const [row] = await tx.select().from(invoice).where(eq(invoice.id, invoiceId)).for("update");
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such invoice in this workspace." });
  }
  return row;
}

/**
 * What is still owed on an invoice, from the ledger, and what that is carried at in base: the
 * value it was booked at, less what payments have settled. A payment settles its share of it, so
 * the difference from what the money is worth on the day is the realised exchange gain or loss.
 */
export async function owedOn(tx: Transaction, invoiceId: string) {
  const [row] = await tx
    .select({
      due: bigintSum(sql`sum(${journalLine.amountMinor})`),
      base: bigintSum(sql`sum(${journalLine.baseMinor})`),
    })
    .from(journalLine)
    .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
    .where(and(eq(journalEntry.invoiceId, invoiceId), eq(ledgerAccount.code, "receivable")));
  return { due: row?.due ?? 0, base: row?.base ?? 0 };
}

/** The part of what is owed a payment of `amountMinor` settles, valued as the invoice carries it. */
export const settledBase = (owed: { due: number; base: number }, amountMinor: number) =>
  amountMinor === owed.due ? owed.base : proportion(owed.base, amountMinor, owed.due);

/** Refuses dates the database would: an invoice is never due before it is issued. */
function checkDates(issuedOn: string | null, due: string | null) {
  if (issuedOn && due && due < issuedOn) {
    throw new ORPCError("BAD_REQUEST", { message: "It cannot be due before it is issued." });
  }
}

/** Checks the company exists and the project, if any, is one of its projects. */
async function checkCompanyAndProject(
  tx: Transaction,
  caller: Caller,
  companyId: string,
  projectId: string | null,
  programmeId: string | null,
) {
  // Without invoice.view.all, an invoice is for one of the caller's own projects.
  if (!can(caller, "invoice.view.all")) {
    const [onIt] = projectId
      ? await tx
          .select({ id: projectMember.projectId })
          .from(projectMember)
          .where(
            and(
              eq(projectMember.projectId, projectId),
              eq(projectMember.membershipId, caller.membership.id),
            ),
          )
      : [];
    if (!onIt) {
      throw new ORPCError("FORBIDDEN", {
        message: "You can invoice only for a project you are on.",
        data: { permission: "invoice.view.all" },
      });
    }
  }
  const [found] = await tx
    .select({ id: company.id, name: company.name })
    .from(company)
    .where(eq(company.id, companyId));
  if (!found) {
    throw new ORPCError("BAD_REQUEST", { message: "No such company in this workspace." });
  }
  await programmeOf(tx, companyId, projectId, programmeId);
}

/**
 * The most a line or an invoice may come to, in minor units: ten trillion in major units. Below
 * Number.MAX_SAFE_INTEGER, so every amount and total is added up exactly, never rounded.
 */
export const MAX_AMOUNT_MINOR = 1_000_000_000_000_000;

/** Replaces a draft's lines and keeps its total. */
async function setLines(
  tx: Transaction,
  caller: Caller,
  invoiceId: string,
  lines: ReadonlyArray<z.infer<typeof LineInput>>,
) {
  await tx.delete(invoiceLine).where(eq(invoiceLine.invoiceId, invoiceId));
  const priced = lines.map((line, position) => ({
    workspaceId: caller.workspaceId,
    invoiceId,
    position,
    description: line.description,
    quantity: line.quantity,
    unitPriceMinor: line.unitPriceMinor,
    // Two decimals at most, so in hundredths the product is exact before rounding.
    amountMinor: Math.round((Math.round(line.quantity * 100) * line.unitPriceMinor) / 100),
  }));
  const total = priced.reduce((sum, line) => sum + line.amountMinor, 0);
  if (total > MAX_AMOUNT_MINOR || priced.some((line) => line.amountMinor > MAX_AMOUNT_MINOR)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "That invoice comes to more than ten trillion. Split it into smaller invoices.",
    });
  }
  if (priced.length > 0) {
    await tx.insert(invoiceLine).values(priced);
  }
  await tx.update(invoice).set({ totalMinor: total }).where(eq(invoice.id, invoiceId));
}

/** A UUIDv8 in the caller's scope, distinct from the randomly generated invoice UUIDs. */
function invoiceIdForRequest(caller: Caller, requestId: string) {
  const digest = createHash("sha256")
    .update(
      `invoice.create:${caller.workspaceId}:${caller.membership.id}:${requestId.toLowerCase()}`,
    )
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x80;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A replay can recover only the caller's own invoice with the same details. */
async function matchesDraft(
  tx: Transaction,
  caller: Caller,
  id: string,
  input: z.infer<typeof CreateInvoice>,
) {
  const [row] = await tx
    .select()
    .from(invoice)
    .where(
      and(
        eq(invoice.id, id),
        eq(invoice.workspaceId, caller.workspaceId),
        eq(invoice.createdById, caller.membership.id),
      ),
    )
    .for("update");
  if (
    !row ||
    row.companyId !== input.companyId ||
    row.projectId !== (input.projectId ?? null) ||
    row.programmeId !== (input.programmeId ?? null) ||
    row.dealId !== (input.dealId ?? null) ||
    row.currency !== input.currency ||
    row.issuedOn !== (input.issuedOn ?? null) ||
    row.dueOn !== (input.dueOn ?? null) ||
    row.notes !== (input.notes ?? "") ||
    row.advance !== (input.advance ?? false)
  ) {
    return false;
  }
  const existing = await tx
    .select({
      description: invoiceLine.description,
      quantity: invoiceLine.quantity,
      unitPriceMinor: invoiceLine.unitPriceMinor,
    })
    .from(invoiceLine)
    .where(eq(invoiceLine.invoiceId, id))
    .orderBy(asc(invoiceLine.position));
  return (
    existing.length === input.lines.length &&
    existing.every(
      (line, index) =>
        line.description === input.lines[index].description &&
        line.quantity === Math.round(input.lines[index].quantity * 100) / 100 &&
        line.unitPriceMinor === input.lines[index].unitPriceMinor,
    )
  );
}

/** Checks that the billed deal belongs to the company and is in the author's deal scope. */
async function checkDeal(tx: Transaction, companyId: string, dealId: string) {
  const [found] = await tx
    .select({ id: deal.id })
    .from(deal)
    .where(and(eq(deal.id, dealId), eq(deal.companyId, companyId)));
  if (!found) {
    throw new ORPCError("BAD_REQUEST", { message: "Choose an available deal for this company." });
  }
}

/**
 * The team members who hear about an invoice (docs/api.md): everyone with invoice.view.all, and the
 * members of its project with invoice.view.project.
 */
export async function moneyReaders(tx: Transaction, projectId: string | null) {
  const everyone = await membersHolding(tx, "invoice.view.all");
  const onProject = projectId
    ? await tx
        .select({ id: projectMember.membershipId })
        .from(projectMember)
        .where(
          and(
            eq(projectMember.projectId, projectId),
            holds(projectMember.membershipId, "invoice.view.project"),
          ),
        )
    : [];
  return [...new Set([...everyone, ...onProject.map((one) => one.id)])];
}

export async function announceInvoice(
  context: Pick<ApiContext, "realtime"> & { workspaceId: string },
  invoiceId: string,
  to: Array<string>,
) {
  await announce(context, {
    type: "invoice.changed",
    workspaceId: context.workspaceId,
    invoiceId,
    to,
  });
}

/** Runs a change to one invoice, then tells the owners and admins it changed. */
async function changeInvoice(
  context: ApiContext &
    Caller & { inWorkspace: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T> },
  change: (tx: Transaction) => Promise<string>,
) {
  const { page, to } = await context.inWorkspace(async (tx) => {
    const invoiceId = await change(tx);
    const page = await loadStaffPage(tx, context.auth, invoiceId);
    // Once sent, it is in its company's portal too, so their client members hear of it.
    const [scope] =
      page.number === null
        ? []
        : await tx
            .select({
              companyId: invoice.companyId,
              projectId: invoice.projectId,
              programmeId: invoice.programmeId,
            })
            .from(invoice)
            .where(eq(invoice.id, invoiceId));
    const clients = scope ? await clientResourceReaders(tx, scope, "portal.invoices.view") : [];
    return { page, to: [...(await moneyReaders(tx, page.project?.id ?? null)), ...clients] };
  });
  await announceInvoice(context, page.id, to);
  return page;
}

// ---------------------------------------------------------------------------------------------
// Figures

const amounts = (rows: Array<{ currency: string; minor: number }>): Array<Amount> =>
  rows.filter((row) => row.minor !== 0).sort((a, b) => a.currency.localeCompare(b.currency));

/**
 * The Money screen's figures, one amount per currency, read from the ledger's monthly balances
 * (`ledger_balance`, which the database keeps as lines are posted): a few rows per account, not
 * every line the workspace ever posted.
 */
async function figures(tx: Transaction) {
  const byCurrency = (code: Array<string>, where: SQL | undefined, sign: 1 | -1) =>
    tx
      .select({
        currency: ledgerBalance.currency,
        minor: bigintSum(sql`${sign} * sum(${ledgerBalance.amountMinor})`),
      })
      .from(ledgerBalance)
      .innerJoin(ledgerAccount, eq(ledgerAccount.id, ledgerBalance.accountId))
      .where(and(inArray(ledgerAccount.code, code), where))
      .groupBy(ledgerBalance.currency);
  const thisMonth = sql`${ledgerBalance.month} = date_trunc('month', current_date)::date`;
  const overdue = await overdueInvoices(tx);
  const overdueSums = new Map<string, number>();
  for (const one of overdue) {
    overdueSums.set(one.currency, (overdueSums.get(one.currency) ?? 0) + one.dueMinor);
  }
  return {
    /** Income credited this month: invoices sent, less those voided, this month. */
    invoicedThisMonth: amounts(await byCurrency(["income"], thisMonth, -1)),
    /** Money that came in this month. */
    paidThisMonth: amounts(await byCurrency(["bank", "cash"], thisMonth, 1)),
    /** Every receivable's balance: what clients owe, overdue or not. */
    owed: amounts(await byCurrency(["receivable"], undefined, 1)),
    /** The part of what is owed that is past due. */
    overdue: amounts([...overdueSums].map(([currency, minor]) => ({ currency, minor }))),
    overdueCount: overdue.length,
  };
}

// ---------------------------------------------------------------------------------------------
// Procedures

const ListFilter = z.object({
  state: z.enum([...INVOICE_STATES, "overdue", "open"]).optional(),
  companyId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  /** How many to give: 50 unless asked, at most 100. */
  limit: z.number().int().min(1).max(100).default(50),
  /** The `nextCursor` of the page before: the last invoice on it. */
  after: z.uuid().optional(),
});

export const moneyProcedures = {
  /** Invoiced this month, paid this month, and owed to you with the overdue part. */
  summary: moneyStep("invoice.view.all")
    .route({ method: "GET", path: "/money", summary: "The Money figures" })
    .output(
      z.object({
        invoicedThisMonth: z.array(Amount),
        paidThisMonth: z.array(Amount),
        owed: z.array(Amount),
        overdue: z.array(Amount),
        overdueCount: z.number().int(),
      }),
    )
    .handler(({ context }) => context.inWorkspace((tx) => figures(tx))),
};

export const invoiceProcedures = {
  /**
   * Invoices, drafts first then newest first. `state` filters by where they are (`open`: sent and
   * not fully paid; `overdue`: open and past due), `companyId` and `projectId` by whose they are.
   */
  list: moneyStep("invoice.view.project")
    .route({ method: "GET", path: "/invoices", summary: "List invoices" })
    .input(ListFilter.optional())
    .output(z.object({ invoices: z.array(InvoiceSummary), nextCursor: z.uuid().nullable() }))
    .handler(async ({ input, context }) => {
      const limit = input?.limit ?? 50;
      const afterId = input?.after;
      const rows = await context.inWorkspace(async (tx) => {
        if (afterId) {
          const [known] = await tx
            .select({ id: invoice.id })
            .from(invoice)
            .where(eq(invoice.id, afterId));
          if (!known) {
            throw new ORPCError("BAD_REQUEST", {
              message: "That cursor is not one of the list's.",
            });
          }
        }
        return loadInvoices(
          tx,
          and(
            // invoice.view.project: the invoices of the caller's projects (row-level security too).
            can(context, "invoice.view.all")
              ? undefined
              : inArray(
                  invoice.projectId,
                  tx
                    .select({ id: projectMember.projectId })
                    .from(projectMember)
                    .where(eq(projectMember.membershipId, context.membership.id)),
                ),
            input?.companyId ? eq(invoice.companyId, input.companyId) : undefined,
            input?.projectId ? eq(invoice.projectId, input.projectId) : undefined,
          ),
          { state: input?.state, afterId, limit: limit + 1 },
        );
      });
      const more = rows.length > limit;
      const invoices = more ? rows.slice(0, limit) : rows;
      return { invoices, nextCursor: more ? (invoices.at(-1)?.id ?? null) : null };
    }),

  /** One invoice: its lines, payments and what it posted to the ledger. */
  get: moneyStep("invoice.view.project")
    .route({ method: "GET", path: "/invoices/{id}", summary: "An invoice" })
    .input(z.object({ id: z.uuid() }))
    .output(InvoicePage)
    .handler(({ input, context }) =>
      context.inWorkspace((tx) => loadStaffPage(tx, context.auth, input.id)),
    ),

  /** The deals an invoice author can choose for a company, within their pipeline visibility. */
  dealOptions: moneyStep("invoice.create")
    .route({
      method: "GET",
      path: "/invoice-deal-options",
      summary: "List deals for a draft invoice",
    })
    .input(z.object({ companyId: z.uuid() }))
    .output(z.object({ deals: z.array(InvoiceDeal) }))
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => ({
        deals: await tx
          .select(invoiceDealColumns)
          .from(deal)
          .where(eq(deal.companyId, input.companyId))
          .orderBy(sql`lower(${deal.title})`, asc(deal.number)),
      })),
    ),

  /** Starts a draft invoice for a company, optionally on one of its projects. */
  create: moneyStep("invoice.create")
    .route({ method: "POST", path: "/invoices", summary: "Start a draft invoice" })
    .input(CreateInvoice)
    .output(InvoicePage)
    .handler(({ input, context }) =>
      changeInvoice(context, async (tx) => {
        checkDates(input.issuedOn ?? null, input.dueOn ?? null);
        await checkCompanyAndProject(
          tx,
          context,
          input.companyId,
          input.projectId ?? null,
          input.programmeId ?? null,
        );
        if (input.dealId) {
          await checkDeal(tx, input.companyId, input.dealId);
        }
        const id = input.requestId ? invoiceIdForRequest(context, input.requestId) : undefined;
        const [row] = await tx
          .insert(invoice)
          .values({
            id,
            workspaceId: context.workspaceId,
            companyId: input.companyId,
            projectId: input.projectId ?? null,
            programmeId: input.programmeId ?? null,
            dealId: input.dealId ?? null,
            currency: input.currency,
            issuedOn: input.issuedOn ?? null,
            dueOn: input.dueOn ?? null,
            notes: input.notes ?? "",
            advance: input.advance ?? false,
            createdById: context.membership.id,
          })
          .onConflictDoNothing({ target: invoice.id })
          .returning({ id: invoice.id });
        if (!row) {
          if (id && (await matchesDraft(tx, context, id, input))) {
            return id;
          }
          throw new ORPCError("CONFLICT", {
            message: "This draft could not be reused. Open Money to check the invoice list.",
          });
        }
        await setLines(tx, context, row.id, input.lines);
        return row.id;
      }),
    ),

  /** Changes a draft. A sent invoice is never edited: it is voided and cloned (CONTEXT.md, Void). */
  update: moneyStep("invoice.create")
    .route({ method: "POST", path: "/invoices/{id}", summary: "Change a draft invoice" })
    .input(
      z.object({
        id: z.uuid(),
        companyId: z.uuid().optional(),
        projectId: z.uuid().nullable().optional(),
        programmeId: z.uuid().nullable().optional(),
        dealId: z.uuid().nullable().optional(),
        currency: Currency.optional(),
        issuedOn: Day.nullable().optional(),
        dueOn: Day.nullable().optional(),
        notes: Notes.optional(),
        advance: z.boolean().optional(),
        lines: z.array(LineInput).max(200).optional(),
      }),
    )
    .output(InvoicePage)
    .handler(({ input, context }) =>
      changeInvoice(context, async (tx) => {
        const row = await lockInvoice(tx, input.id);
        if (row.status !== "draft") {
          throw new ORPCError("CONFLICT", {
            message: "Only a draft changes. Void a sent invoice and send a new one.",
          });
        }
        const { id, lines, dealId: chosenDeal, ...changes } = input;
        const companyId = changes.companyId ?? row.companyId;
        const projectId = changes.projectId === undefined ? row.projectId : changes.projectId;
        const programmeId =
          changes.programmeId === undefined ? row.programmeId : changes.programmeId;
        checkDates(
          changes.issuedOn === undefined ? row.issuedOn : changes.issuedOn,
          changes.dueOn === undefined ? row.dueOn : changes.dueOn,
        );
        await checkCompanyAndProject(tx, context, companyId, projectId, programmeId);
        if (
          companyId === row.companyId &&
          row.dealId &&
          chosenDeal !== undefined &&
          chosenDeal !== row.dealId
        ) {
          await checkDeal(tx, companyId, row.dealId);
        }
        if (chosenDeal) {
          await checkDeal(tx, companyId, chosenDeal);
        }
        const dealId =
          chosenDeal === undefined && companyId === row.companyId
            ? row.dealId
            : (chosenDeal ?? null);
        await tx
          .update(invoice)
          .set({ ...changes, companyId, projectId, programmeId, dealId, updatedAt: new Date() })
          .where(eq(invoice.id, id));
        if (lines) {
          await setLines(tx, context, id, lines);
        }
        return id;
      }),
    ),

  /** The recipients to review before issuing an invoice. */
  deliveryPreview: moneyStep("invoice.send")
    .route({
      method: "GET",
      path: "/invoice-delivery/preview",
      summary: "Preview invoice email recipients",
    })
    .input(
      z.union([
        z.object({ id: z.uuid() }),
        z.object({
          companyId: z.uuid(),
          projectId: z.uuid().nullable().optional(),
          programmeId: z.uuid().nullable().optional(),
        }),
      ]),
    )
    .output(z.object({ recipients: z.array(z.email()), portalPath: z.string().nullable() }))
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        if ("companyId" in input) {
          await checkCompanyAndProject(
            tx,
            context,
            input.companyId,
            input.projectId ?? null,
            input.programmeId ?? null,
          );
          return {
            recipients: await invoiceRecipients(tx, {
              companyId: input.companyId,
              projectId: input.projectId ?? null,
              programmeId: input.programmeId ?? null,
            }),
            portalPath: null,
          };
        }
        const [row] = await tx
          .select({
            companyId: invoice.companyId,
            projectId: invoice.projectId,
            programmeId: invoice.programmeId,
          })
          .from(invoice)
          .where(eq(invoice.id, input.id));
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such invoice in this workspace." });
        }
        return {
          recipients: await invoiceRecipients(tx, row),
          portalPath: invoicePortalPath(input.id, context.workspaceId),
        };
      }),
    ),

  /**
   * Numbers and posts a draft and queues initial portal link delivery with the same commit.
   * `issuedOn` defaults to the draft's or today, `dueOn` to the draft's or fourteen days after issue.
   */
  send: moneyStep("invoice.send")
    .route({
      method: "POST",
      path: "/invoices/{id}/send",
      summary: "Issue an invoice and queue its portal link",
    })
    .input(
      z.object({
        id: z.uuid(),
        issuedOn: Day.optional(),
        dueOn: Day.optional(),
        /** The details that the caller reviewed before confirming the send. */
        reviewed: z
          .object({
            companyId: z.uuid(),
            currency: Currency,
            totalMinor: z.number().int().min(0),
            dealRevision: z.string().length(43).optional(),
            recipients: z.array(z.email()).optional(),
          })
          .optional(),
      }),
    )
    .output(InvoicePage)
    .handler(({ input, context }) =>
      changeInvoice(context, async (tx) => {
        const row = await lockInvoice(tx, input.id);
        if (row.status !== "draft") {
          throw new ORPCError("CONFLICT", { message: "This invoice was already sent or voided." });
        }
        const { reviewed } = input;
        if (
          reviewed &&
          (row.companyId !== reviewed.companyId ||
            row.currency !== reviewed.currency ||
            row.totalMinor !== reviewed.totalMinor ||
            (reviewed.dealRevision !== undefined &&
              reviewed.dealRevision !== (await invoiceDealRevision(tx, context.auth, row))))
        ) {
          throw new ORPCError("CONFLICT", {
            message: "The invoice changed. Review the current details before sending it.",
          });
        }
        if (row.totalMinor <= 0) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Add a line with an amount before sending it.",
          });
        }
        const recipients = await invoiceRecipients(tx, row);
        if (reviewed?.recipients) {
          const reviewedRecipients = [...reviewed.recipients].sort();
          if (
            reviewedRecipients.length !== recipients.length ||
            reviewedRecipients.some((address, index) => address !== recipients[index])
          ) {
            throw new ORPCError("CONFLICT", {
              message: "The invoice email recipients changed. Review the new list before sending.",
            });
          }
        }
        const issuedOn = input.issuedOn ?? row.issuedOn ?? (await today(tx));
        const due = input.dueOn ?? row.dueOn ?? addDays(issuedOn, 14);
        checkDates(issuedOn, due);
        // The next number, under the sequence row's lock: concurrent sends wait their turn, and
        // a send that fails after this gives the number back with its transaction.
        const [next] = await tx
          .insert(invoiceSequence)
          .values({ workspaceId: context.workspaceId, lastNumber: 1 })
          .onConflictDoUpdate({
            target: invoiceSequence.workspaceId,
            set: { lastNumber: sql`${invoiceSequence.lastNumber} + 1` },
          })
          .returning({ number: invoiceSequence.lastNumber });
        const [who] = await tx
          .select({ id: company.id, name: company.name })
          .from(company)
          .where(eq(company.id, row.companyId));
        await tx
          .update(invoice)
          .set({
            status: "sent",
            number: next.number,
            issuedOn,
            dueOn: due,
            sentAt: new Date(),
            sentById: context.membership.id,
          })
          .where(eq(invoice.id, row.id));
        await post(tx, context, {
          postedOn: issuedOn,
          memo: `${invoiceLabel(next.number)} sent to ${who.name}`,
          payee: who.name,
          source: "invoice",
          invoiceId: row.id,
          lines: [
            {
              accountId: await accountFor(tx, context, "receivable", { company: who }),
              currency: row.currency,
              amountMinor: row.totalMinor,
            },
            {
              // An advance is owed back as work until it is delivered, if the workspace books
              // advances as a liability (CONTEXT.md, Customer advance).
              accountId: await accountFor(
                tx,
                context,
                row.advance &&
                  (await settingsOf(tx, context, row.currency)).advances === "liability"
                  ? "advances"
                  : "income",
              ),
              currency: row.currency,
              amountMinor: -row.totalMinor,
            },
          ],
        });
        await tx.insert(invoiceDelivery).values(
          recipients.length
            ? recipients.map((recipient) => ({
                workspaceId: context.workspaceId,
                invoiceId: row.id,
                recipient,
                status: "queued" as const,
              }))
            : [{ workspaceId: context.workspaceId, invoiceId: row.id, status: "no_recipients" }],
        );
        return row.id;
      }),
    ),

  /** Attempts only failed initial deliveries, leaving the invoice and its ledger entry as issued. */
  retryDelivery: moneyStep("invoice.send")
    .route({
      method: "POST",
      path: "/invoices/{id}/retry-delivery",
      summary: "Retry failed invoice email delivery",
    })
    .input(z.object({ id: z.uuid() }))
    .output(InvoicePage)
    .handler(({ input, context }) =>
      changeInvoice(context, async (tx) => {
        const row = await lockInvoice(tx, input.id);
        if (row.status !== "sent") {
          throw new ORPCError("CONFLICT", { message: "Only an issued invoice can be emailed." });
        }
        const [queued] = await tx
          .update(invoiceDelivery)
          .set({ status: "queued", nextAttemptAt: new Date() })
          .where(and(eq(invoiceDelivery.invoiceId, row.id), eq(invoiceDelivery.status, "failed")))
          .returning({ id: invoiceDelivery.id });
        if (!queued) {
          throw new ORPCError("CONFLICT", {
            message: "There is no failed invoice email to retry.",
          });
        }
        return row.id;
      }),
    ),

  /**
   * Recognises an advance as income once its work is delivered: moves what it credited to
   * customer advances over to income, at the value it was booked at. Only for an advance booked
   * as a liability, once.
   */
  recognise: moneyStep("ledger.post")
    .route({
      method: "POST",
      path: "/invoices/{id}/recognise",
      summary: "Recognise an advance as income",
    })
    .input(z.object({ id: z.uuid(), on: Day.optional() }))
    .output(InvoicePage)
    .handler(({ input, context }) =>
      changeInvoice(context, async (tx) => {
        const row = await lockInvoice(tx, input.id);
        if (row.status !== "sent" || !row.advance || row.recognisedAt) {
          throw new ORPCError("CONFLICT", {
            message: "Only a sent advance not yet recognised can be recognised.",
          });
        }
        const held = await tx
          .select({
            accountId: journalLine.accountId,
            currency: journalLine.currency,
            amountMinor: journalLine.amountMinor,
            baseMinor: journalLine.baseMinor,
          })
          .from(journalLine)
          .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
          .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
          .where(and(eq(journalEntry.invoiceId, row.id), eq(ledgerAccount.code, "advances")));
        const amount = held.reduce((sum, one) => sum + one.amountMinor, 0);
        const base = held.reduce((sum, one) => sum + one.baseMinor, 0);
        if (held.length === 0 || amount === 0) {
          throw new ORPCError("CONFLICT", {
            message: "This advance was booked as income when it was sent.",
          });
        }
        await post(tx, context, {
          postedOn: input.on ?? (await today(tx)),
          memo: `${invoiceLabel(row.number ?? 0)} delivered: advance recognised as income`,
          source: "invoice",
          invoiceId: row.id,
          lines: [
            {
              accountId: held[0].accountId,
              currency: row.currency,
              amountMinor: -amount,
              baseMinor: -base,
            },
            {
              accountId: await accountFor(tx, context, "income"),
              currency: row.currency,
              amountMinor: amount,
              baseMinor: base,
            },
          ],
        });
        await tx.update(invoice).set({ recognisedAt: new Date() }).where(eq(invoice.id, row.id));
        return row.id;
      }),
    ),

  /**
   * Writes off what is still owed on a sent invoice, with a reason: a short payment the agency
   * will not chase. Debits bad debts at the value it is carried at; the invoice then reads paid.
   */
  writeOff: moneyStep("receivable.writeoff")
    .route({ method: "POST", path: "/invoices/{id}/write-off", summary: "Write off what is owed" })
    .input(
      z.object({ id: z.uuid(), reason: z.string().trim().min(1).max(500), on: Day.optional() }),
    )
    .output(InvoicePage)
    .handler(async ({ input, context }) => {
      await recoverExpiredCheckout(context, input.id);
      return changeInvoice(context, async (tx) => {
        const row = await lockInvoice(tx, input.id);
        if (await pendingCheckout(tx, row.id)) {
          throw new ORPCError("CONFLICT", { message: "An online payment is pending." });
        }
        const owed = await owedOn(tx, row.id);
        if (row.status !== "sent" || owed.due <= 0) {
          throw new ORPCError("CONFLICT", { message: "Nothing is owed on this invoice." });
        }
        const [who] = await tx
          .select({ id: company.id, name: company.name })
          .from(company)
          .where(eq(company.id, row.companyId));
        await post(tx, context, {
          postedOn: input.on ?? (await today(tx)),
          memo: `${invoiceLabel(row.number ?? 0)} written off: ${input.reason}`,
          payee: who.name,
          source: "invoice",
          invoiceId: row.id,
          lines: [
            {
              accountId: await accountFor(tx, context, "bad_debts"),
              currency: row.currency,
              amountMinor: owed.due,
              baseMinor: owed.base,
            },
            {
              accountId: await accountFor(tx, context, "receivable", { company: who }),
              currency: row.currency,
              amountMinor: -owed.due,
              baseMinor: -owed.base,
            },
          ],
        });
        return row.id;
      });
    }),

  /**
   * Voids a draft or a sent invoice that has no payments, with a reason. A sent one's entry is
   * reversed by a new entry; its number stays used, so the numbers keep no gaps.
   */
  /**
   * Emails an invoice reminder to eligible billing addresses and portal members, and keeps it for
   * Receivables' "last reminded".
   */
  remind: moneyStep("invoice.send")
    .route({ method: "POST", path: "/invoices/{id}/remind", summary: "Remind a client" })
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ sentTo: z.array(z.string()), sentAt: z.date(), count: z.number().int() }))
    .handler(async ({ input, context }) => {
      const result = await context.inWorkspace(async (tx) => {
        const issued = await lockInvoice(tx, input.id);
        const [summary] = await loadInvoices(tx, eq(invoice.id, input.id));
        if (!summary || summary.number === null) {
          throw new ORPCError("NOT_FOUND", { message: "No such invoice in this workspace." });
        }
        if (summary.state !== "sent" && summary.state !== "partly_paid") {
          throw new ORPCError("CONFLICT", { message: "Only an invoice still owed can be chased." });
        }
        const to = await invoiceRecipients(tx, issued);
        if (to.length === 0) {
          throw new ORPCError("BAD_REQUEST", {
            message: "No eligible billing address or portal member can receive this reminder.",
          });
        }
        if (
          !(await context.limiter.allow(
            `remind:${input.id}`,
            REMINDERS_PER_INVOICE_PER_DAY,
            86_400,
          ))
        ) {
          throw new ORPCError("TOO_MANY_REQUESTS", {
            message: "This invoice was reminded enough today. Try again tomorrow.",
          });
        }
        const [row] = await tx
          .insert(invoiceReminder)
          .values({
            workspaceId: context.workspaceId,
            invoiceId: input.id,
            sentTo: to,
            sentById: context.membership.id,
          })
          .returning({ sentAt: invoiceReminder.sentAt });
        const [named] = await tx
          .select({ name: workspace.name })
          .from(workspace)
          .where(eq(workspace.id, context.workspaceId));
        // In the transaction: if the email cannot go, the reminder is not kept as sent.
        await context.mail.sendInvoiceReminder({
          workspaceId: context.workspaceId,
          to,
          invoiceId: input.id,
          label: invoiceLabel(summary.number),
          workspaceName: named?.name ?? "",
          companyName: summary.company.name,
          currency: summary.currency,
          dueMinor: summary.dueMinor,
          dueOn: summary.dueOn,
          sentByName: displayName(context.membership.name, context.user.email),
        });
        const counted = await remindersOf(tx, [input.id]);
        return {
          sentTo: to,
          sentAt: row.sentAt,
          count: counted.get(input.id)?.count ?? 1,
          readers: await moneyReaders(tx, summary.project?.id ?? null),
        };
      });
      await announceInvoice(context, input.id, result.readers);
      return { sentTo: result.sentTo, sentAt: result.sentAt, count: result.count };
    }),

  void: moneyStep("invoice.void")
    .route({ method: "POST", path: "/invoices/{id}/void", summary: "Void an invoice" })
    .input(z.object({ id: z.uuid(), reason: z.string().trim().min(1).max(500) }))
    .output(InvoicePage)
    .handler(async ({ input, context }) => {
      await recoverExpiredCheckout(context, input.id);
      return changeInvoice(context, async (tx) => {
        const row = await lockInvoice(tx, input.id);
        if (row.status === "void") {
          throw new ORPCError("CONFLICT", { message: "This invoice is already void." });
        }
        if (row.status === "sent") {
          if (await pendingCheckout(tx, row.id)) {
            throw new ORPCError("CONFLICT", { message: "An online payment is pending." });
          }
          const [paid] = await tx
            .select({ id: payment.id })
            .from(payment)
            .where(eq(payment.invoiceId, row.id))
            .limit(1);
          if (paid) {
            throw new ORPCError("CONFLICT", {
              message: "Payments were recorded against this invoice, so it cannot be voided.",
            });
          }
          const [sent] = await tx
            .select({ id: journalEntry.id })
            .from(journalEntry)
            .where(
              and(
                eq(journalEntry.invoiceId, row.id),
                isNull(journalEntry.paymentId),
                isNull(journalEntry.reversesId),
              ),
            );
          const lines = await tx
            .select({
              accountId: journalLine.accountId,
              currency: journalLine.currency,
              amountMinor: journalLine.amountMinor,
              baseMinor: journalLine.baseMinor,
            })
            .from(journalLine)
            .where(eq(journalLine.entryId, sent.id));
          await post(tx, context, {
            postedOn: await today(tx),
            memo: `${invoiceLabel(row.number ?? 0)} voided: ${input.reason}`,
            source: "reversal",
            invoiceId: row.id,
            reversesId: sent.id,
            lines: lines.map((line) => ({
              ...line,
              amountMinor: -line.amountMinor,
              baseMinor: -line.baseMinor,
            })),
          });
        }
        await tx
          .update(invoice)
          .set({
            status: "void",
            voidedAt: new Date(),
            voidedById: context.membership.id,
            voidReason: input.reason,
          })
          .where(eq(invoice.id, row.id));
        return row.id;
      });
    }),
};

/** The account each kind of leg posts to unless the payment names another. */
const LEG_ACCOUNTS = {
  platform_fee: "fees_platform",
  withdrawal_fee: "fees_transaction",
  transfer_fee: "fees_transaction",
  other_fee: "fees_transaction",
  withholding: "withholding_receivable",
} as const satisfies Record<Exclude<LegInput["kind"], "conversion">, RoleCode>;

/** An account the caller named for a payment: one of the workspace's, open, and of the right kind. */
async function namedAccount(tx: Transaction, accountId: string, kinds: Array<string>) {
  const [found] = await tx
    .select({
      id: ledgerAccount.id,
      kind: ledgerAccount.kind,
      archivedAt: ledgerAccount.archivedAt,
    })
    .from(ledgerAccount)
    .where(eq(ledgerAccount.id, accountId));
  if (!found || found.archivedAt || !kinds.includes(found.kind)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `That account cannot take this: use an open ${kinds.join(" or ")} account.`,
    });
  }
  return found.id;
}

const PaymentInput = z.object({
  invoiceId: z.uuid(),
  amountMinor: ValueMinor.refine((value) => value > 0, "A payment is more than zero."),
  receivedOn: Day.optional(),
  method: Method.default("bank_transfer"),
  reference: z.string().trim().max(200).optional(),
  route: z.string().trim().max(120).optional(),
  accountId: z.uuid().optional(),
  legs: z.array(LegInput).max(20).default([]),
  /** What the caller expects landed: refused if the legs say otherwise. */
  net: z.object({ currency: Currency, amountMinor: ValueMinor }).optional(),
});

export async function recordInvoicePayment(
  tx: Transaction,
  context: Pick<Caller, "workspaceId"> & { membership: Pick<Caller["membership"], "id"> },
  row: typeof invoice.$inferSelect,
  input: z.infer<typeof PaymentInput>,
  owed: Awaited<ReturnType<typeof owedOn>>,
  keepExcessAsCredit = false,
) {
  if (row.status !== "sent") {
    throw new ORPCError("CONFLICT", {
      message:
        row.status === "draft"
          ? "Send the invoice before recording a payment against it."
          : "This invoice is void.",
    });
  }
  if (input.amountMinor > owed.due && !keepExcessAsCredit) {
    throw new ORPCError("BAD_REQUEST", {
      message: owed.due <= 0 ? "This invoice is already paid." : "That is more than is owed on it.",
    });
  }
  const plan = planRoute({ currency: row.currency, amountMinor: input.amountMinor }, input.legs);
  if (
    input.net &&
    (input.net.currency !== plan.net.currency || input.net.amountMinor !== plan.net.amountMinor)
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: `The legs leave ${plan.net.amountMinor} ${plan.net.currency} in minor units, not what you said landed.`,
    });
  }
  const receivedOn = input.receivedOn ?? (await today(tx));
  const settings = await settingsOf(tx, context, row.currency);
  const netRate =
    plan.net.currency === settings.baseCurrency
      ? null
      : ((await rateOn(tx, plan.net.currency, receivedOn))?.rate ?? null);
  if (plan.net.currency !== settings.baseCurrency && netRate === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Set an exchange rate for ${plan.net.currency} in ${settings.baseCurrency} on or before ${receivedOn} first.`,
      data: { currency: plan.net.currency, base: settings.baseCurrency, on: receivedOn },
    });
  }
  const valued = valueRoute(plan, settings.baseCurrency, netRate);
  const [who] = await tx
    .select({ id: company.id, name: company.name })
    .from(company)
    .where(eq(company.id, row.companyId));
  const landing = input.accountId
    ? await namedAccount(tx, input.accountId, ["asset"])
    : await accountFor(tx, context, input.method === "cash" ? "cash" : "bank");
  const legAccounts: Array<string | null> = [];
  for (const leg of plan.legs) {
    legAccounts.push(
      leg.kind === "conversion"
        ? null
        : leg.accountId
          ? await namedAccount(tx, leg.accountId, ["expense", "asset", "liability"])
          : await accountFor(tx, context, LEG_ACCOUNTS[leg.kind]),
    );
  }
  const allocatedMinor = Math.min(input.amountMinor, Math.max(0, owed.due));
  const customerCreditMinor = input.amountMinor - allocatedMinor;
  const customerCreditBaseMinor = proportion(
    valued.grossBase,
    customerCreditMinor,
    input.amountMinor,
  );
  const settled = settledBase(owed, allocatedMinor);
  const debits =
    valued.netBase +
    valued.legBases.reduce(
      (sum, base, index) => (plan.legs[index].kind === "conversion" ? sum : sum + base),
      0,
    );
  // Positive: the money was worth more than the invoice was booked at, a gain.
  const fx = debits - settled - customerCreditBaseMinor;
  const [made] = await tx
    .insert(payment)
    .values({
      workspaceId: context.workspaceId,
      invoiceId: row.id,
      currency: row.currency,
      amountMinor: input.amountMinor,
      receivedOn,
      method: input.method,
      reference: input.reference ?? "",
      route: input.route ?? "",
      accountId: landing,
      netCurrency: plan.net.currency,
      netMinor: plan.net.amountMinor,
      grossBaseMinor: valued.grossBase,
      netBaseMinor: valued.netBase,
      fxBaseMinor: fx,
      createdById: context.membership.id,
    })
    .returning({ id: payment.id });
  if (plan.legs.length > 0) {
    await tx.insert(paymentLeg).values(
      plan.legs.map((leg, position) => ({
        workspaceId: context.workspaceId,
        paymentId: made.id,
        position,
        kind: leg.kind,
        currency: leg.currency,
        amountMinor: leg.amountMinor,
        toCurrency: leg.toCurrency,
        toMinor: leg.toMinor,
        rate: valued.rates[position],
        accountId: legAccounts[position],
        baseMinor: valued.legBases[position],
        note: leg.note,
      })),
    );
  }
  await post(tx, context, {
    postedOn: receivedOn,
    memo: `Payment for ${invoiceLabel(row.number ?? 0)} from ${who.name}`,
    payee: who.name,
    reference: input.reference ?? "",
    notes: input.route ?? "",
    source: "payment",
    invoiceId: row.id,
    paymentId: made.id,
    settle: true,
    lines: [
      {
        accountId: landing,
        currency: plan.net.currency,
        amountMinor: plan.net.amountMinor,
        baseMinor: valued.netBase,
      },
      ...plan.legs.flatMap((leg, index) =>
        leg.kind === "conversion"
          ? []
          : [
              {
                accountId: legAccounts[index] ?? landing,
                currency: leg.currency,
                amountMinor: leg.amountMinor,
                baseMinor: valued.legBases[index],
              },
            ],
      ),
      {
        accountId: await accountFor(tx, context, "receivable", { company: who }),
        currency: row.currency,
        amountMinor: -allocatedMinor,
        baseMinor: -settled,
      },
      ...(customerCreditMinor
        ? [
            {
              accountId: await accountFor(tx, context, "customer_credit", { company: who }),
              currency: row.currency,
              amountMinor: -customerCreditMinor,
              baseMinor: -customerCreditBaseMinor,
            },
          ]
        : []),
    ],
  });
  return {
    id: made.id,
    receivableBaseMinor: settled,
    customerCreditMinor,
    customerCreditBaseMinor,
  };
}

export const paymentProcedures = {
  /**
   * Records money in against a sent invoice: all of what is owed, or part of it, never more.
   * `amountMinor` is the gross the client paid. `legs` are what happened on the way in order
   * (fees, withholding, conversions; payment.fees.record), and the net lands in `accountId` (a
   * bank, cash or wallet account; by default bank, or cash for cash). `receivedOn` defaults to
   * today. The receivable is settled at what the invoice was booked at; the difference to what
   * the money was worth is the realised exchange gain or loss.
   */
  record: moneyStep("payment.record")
    .route({
      method: "POST",
      path: "/invoices/{invoiceId}/payments",
      summary: "Record a payment against an invoice",
    })
    .input(PaymentInput)
    .output(InvoicePage)
    .handler(async ({ input, context }) => {
      if (input.legs.length > 0) {
        requirePermission(context, "payment.fees.record");
      }
      await recoverExpiredCheckout(context, input.invoiceId);
      return changeInvoice(context, async (tx) => {
        const row = await lockInvoice(tx, input.invoiceId);
        const owed = await owedOn(tx, row.id);
        const pending = await pendingCheckout(tx, row.id);
        if (pending && input.amountMinor > owed.due - pending.amountMinor) {
          throw new ORPCError("CONFLICT", {
            message: "That balance is reserved by a pending online payment.",
          });
        }
        await recordInvoicePayment(tx, context, row, input, owed);
        return row.id;
      });
    }),
};
