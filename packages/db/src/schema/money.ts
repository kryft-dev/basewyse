// Money (CONTEXT.md: Invoice, Payment, Ledger, Account, Journal entry), on the double-entry ledger
// of ADR 0001. Invoices and payments are what people see; every one that counts posts one balanced
// journal entry, and every figure on the Money screen is read back from the ledger.
//
// The database guarantees the ledger itself (migration 0009): an entry balances in every currency
// it touches, has at least two lines, and is never changed or deleted. A mistake is reversed by a
// new entry. Amounts are integer minor units with their currency beside them, and every line also
// carries its value in the workspace's base currency, so an entry balances in base (migration 0019).
import { sql } from "drizzle-orm";
import {
  boolean,
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { deal } from "./deal.ts";
import { company, programme, project } from "./project.ts";
import {
  appRole,
  clientCompanyId,
  clientResourceAllows,
  currentMembershipId,
  forClients,
  forStaff,
  inWorkspace,
  notForClients,
  scopeOf,
} from "./rls.ts";

/** Some of the money: invoice.view.project or invoice.view.all. */
const seesMoney = sql`${scopeOf("money")} in ('project', 'all')`;

const id = () =>
  uuid("id")
    .default(sql`pg_catalog.gen_random_uuid()`)
    .primaryKey();
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const currency = () => text("currency").notNull();
const currencyCheck = (name: string, column: AnyPgColumn) =>
  check(name, sql`${column} ~ '^[A-Z]{3}$'`);

// ---------------------------------------------------------------------------------------------
// The ledger

/** What an account is in the chart of accounts (CONTEXT.md, Account). */
export const accountKind = pgEnum("account_kind", [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
]);
export type AccountKind = (typeof accountKind.enumValues)[number];

/**
 * An account (CONTEXT.md): a line in the workspace's chart of accounts. The table is
 * `ledger_account` because Better Auth already has an `account` table, for sign-in. The app opens the ones it posts to as it first
 * needs them: `receivable` (one per company, so what each owes falls out of the ledger), `income`,
 * `bank` and `cash`.
 */
export const ledgerAccount = pgTable(
  "ledger_account",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** Which account this is to the app, such as `receivable` or `income`. */
    code: text("code").notNull(),
    name: text("name").notNull(),
    kind: accountKind("kind").notNull(),
    /** The company a receivable account is for. */
    companyId: uuid("company_id"),
    /**
     * Its place in the chart, as a colon path such as `Assets:Bank:Main`: what ledger-cli calls the
     * account, and how the chart is shown as a tree. Unique in the workspace.
     */
    path: text("path").notNull(),
    /** The member it is for: what the workspace owes someone who paid for it themselves. */
    memberId: uuid("member_id"),
    /** A bank, cash, card or wallet account: what cash per account and cash flow read. */
    cash: boolean("cash").default(false).notNull(),
    /** The currency a bank or wallet account holds, when it holds one. */
    currency: text("currency"),
    /** Posting to it needs a receipt attached (CONTEXT.md, Receipt). */
    receiptRequired: boolean("receipt_required").default(false).notNull(),
    /** An expense the tax rules let the agency deduct. Donations, for one, are not. */
    deductible: boolean("deductible").default(true).notNull(),
    description: text("description").default("").notNull(),
    /** Closed to new postings. Accounts are never deleted: their lines stay. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * Partner capital, draws and pay: shown only to members with ledger.view.equity, so a
     * bookkeeper can keep the books without reading them (docs/database-roles.md).
     */
    sensitive: boolean("sensitive").default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ledger_account_workspace_id_key").on(t.workspaceId, t.id),
    unique("ledger_account_code_key").on(t.workspaceId, t.code, t.companyId).nullsNotDistinct(),
    unique("ledger_account_path_key").on(t.workspaceId, t.path),
    check(
      "ledger_account_path_check",
      sql`${t.path} ~ '^[^:]+(:[^:]+)*$' and char_length(${t.path}) <= 300`,
    ),
    check(
      "ledger_account_currency_check",
      sql`${t.currency} is null or ${t.currency} ~ '^[A-Z]{3}$'`,
    ),
    foreignKey({
      name: "ledger_account_member_fk",
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "ledger_account_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    inWorkspace("ledger_account_in_workspace", t.workspaceId),
    // A client's invoices read paid and owed from the ledger: their own receivable, no other.
    // Never a sensitive account: partner capital, draws and pay are not the client's business.
    forClients(
      "ledger_account_client",
      sql`(${t.companyId} is null or ${t.companyId} = ${clientCompanyId}) and not ${t.sensitive}`,
    ),
    // The ledger with ledger.view, or the accounts behind the invoices someone sees; sensitive
    // accounts only with ledger.view.equity.
    forStaff(
      "ledger_account_staff",
      sql`(${scopeOf("ledger")} = 'all' or ${seesMoney}) and (not ${t.sensitive} or ${scopeOf("equity")} = 'all')`,
    ),
  ],
);

/**
 * One balanced posting to the ledger (CONTEXT.md, Journal entry). Never edited: a wrong one is
 * reversed by a new entry that points back at it with `reverses_id`.
 */
export const journalEntry = pgTable(
  "journal_entry",
  {
    id: id(),
    workspaceId: workspaceId(),
    /**
     * Its reference, numbered per month with no gaps, such as `JE-2026-12-001`; an imported entry
     * keeps the code it had. Null only on entries posted before codes existed.
     */
    code: text("code"),
    /** The day it counts on, such as the invoice's issue date or the day a payment came in. */
    postedOn: date("posted_on", { mode: "string" }).notNull(),
    memo: text("memo").notNull(),
    /** Who was paid or paid: a vendor, a client, a person. */
    payee: text("payee").default("").notNull(),
    notes: text("notes").default("").notNull(),
    /** The bank's or platform's own reference, such as a transfer id. */
    reference: text("reference").default("").notNull(),
    /** What posted it: an invoice, a payment, a manual entry, an expense, an import. */
    source: text("source").default("manual").notNull(),
    /** An imported entry's key in its source, so importing it again changes nothing. */
    importKey: text("import_key"),
    /** The invoice it posts for: its issue, a payment against it, or its void. */
    invoiceId: uuid("invoice_id"),
    /** The payment it posts for. */
    paymentId: uuid("payment_id"),
    /** The entry this one reverses. An entry is reversed at most once. */
    reversesId: uuid("reverses_id").unique("journal_entry_reverses_key"),
    /** Who posted it. Actors are memberships (ADR 0002). */
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("journal_entry_workspace_id_key").on(t.workspaceId, t.id),
    unique("journal_entry_code_key").on(t.workspaceId, t.code),
    unique("journal_entry_import_key").on(t.workspaceId, t.importKey),
    index("journal_entry_invoice_idx").on(t.workspaceId, t.invoiceId),
    index("journal_entry_posted_idx").on(t.workspaceId, t.postedOn),
    foreignKey({
      name: "journal_entry_invoice_fk",
      columns: [t.workspaceId, t.invoiceId],
      foreignColumns: [invoice.workspaceId, invoice.id],
    }),
    foreignKey({
      name: "journal_entry_payment_fk",
      columns: [t.workspaceId, t.paymentId],
      foreignColumns: [payment.workspaceId, payment.id],
    }),
    foreignKey({
      name: "journal_entry_reverses_fk",
      columns: [t.workspaceId, t.reversesId],
      foreignColumns: [t.workspaceId, t.id],
    }),
    foreignKey({
      name: "journal_entry_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("journal_entry_in_workspace", t.workspaceId),
    forClients(
      "journal_entry_client",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
    // The whole journal with ledger.view; otherwise only the entries of the invoices they see.
    forStaff(
      "journal_entry_staff",
      sql`${scopeOf("ledger")} = 'all' or (${seesMoney} and exists (select 1 from "invoice" i where i."id" = ${t.invoiceId}))`,
    ),
  ],
);

/**
 * One line of a journal entry: an amount on an account, in one currency. Debits are positive and
 * credits negative, so an entry balances when its lines sum to zero in each currency.
 */
export const journalLine = pgTable(
  "journal_line",
  {
    id: id(),
    workspaceId: workspaceId(),
    entryId: uuid("entry_id").notNull(),
    accountId: uuid("account_id").notNull(),
    currency: currency(),
    /** Minor units: positive is a debit, negative a credit. Never zero. */
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /**
     * The same amount in the workspace's base currency, in its minor units: the exact amount
     * settled when there was one (ledger-cli's `@@`), otherwise at the rate of the day. Equal to
     * `amount_minor` on a line in the base currency; the database fills it in for those.
     */
    baseMinor: bigint("base_minor", { mode: "number" }).notNull(),
  },
  (t) => [
    unique("journal_line_workspace_id_key").on(t.workspaceId, t.id),
    check(
      "journal_line_base_sign_check",
      sql`${t.baseMinor} = 0 or sign(${t.baseMinor}) = sign(${t.amountMinor})`,
    ),
    index("journal_line_entry_idx").on(t.entryId),
    index("journal_line_account_idx").on(t.workspaceId, t.accountId, t.currency),
    currencyCheck("journal_line_currency_check", t.currency),
    check("journal_line_amount_check", sql`${t.amountMinor} <> 0`),
    foreignKey({
      name: "journal_line_entry_fk",
      columns: [t.workspaceId, t.entryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "journal_line_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    inWorkspace("journal_line_in_workspace", t.workspaceId),
    forClients(
      "journal_line_client",
      sql`exists (select 1 from "journal_entry" e where e."id" = ${t.entryId})`,
    ),
    // Lines of the entries they see, on accounts they see: none on a sensitive account without
    // ledger.view.equity.
    forStaff(
      "journal_line_staff",
      sql`exists (select 1 from "journal_entry" e where e."id" = ${t.entryId}) and exists (select 1 from "ledger_account" a where a."id" = ${t.accountId})`,
    ),
  ],
);

/**
 * Each account's balance per currency per month, kept by the database as lines are posted
 * (migration 0013's trigger on `journal_line`), so the Money figures read a few rows instead of
 * adding up the whole ledger on every call. The ledger stays the source of truth: these rows are
 * only ever its sums, and the app may read them but never write them.
 */
export const ledgerBalance = pgTable(
  "ledger_balance",
  {
    workspaceId: workspaceId(),
    accountId: uuid("account_id").notNull(),
    currency: currency(),
    /** The first day of the month the lines were posted in (`journal_entry.posted_on`). */
    month: date("month", { mode: "string" }).notNull(),
    /** The sum of the account's lines in that currency and month: debits positive. */
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /** The same lines' base amounts. */
    baseMinor: bigint("base_minor", { mode: "number" }).default(0).notNull(),
  },
  (t) => [
    primaryKey({ name: "ledger_balance_pkey", columns: [t.accountId, t.currency, t.month] }),
    index("ledger_balance_month_idx").on(t.workspaceId, t.month),
    foreignKey({
      name: "ledger_balance_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }).onDelete("cascade"),
    inWorkspace("ledger_balance_in_workspace", t.workspaceId),
    notForClients("ledger_balance_client"),
    // The money figures: the ledger, or every invoice. Sensitive accounts' balances follow them.
    forStaff(
      "ledger_balance_staff",
      sql`(${scopeOf("ledger")} = 'all' or ${scopeOf("money")} = 'all') and exists (select 1 from "ledger_account" a where a."id" = ${t.accountId})`,
    ),
  ],
);

// ---------------------------------------------------------------------------------------------
// Invoices and payments

/**
 * Where an invoice is in its life (CONTEXT.md, Invoice): a draft, sent (numbered, and posted to
 * the ledger), or void. Paid and partly paid are not stored: they are read from the ledger, as
 * is overdue, from the due date.
 */
export const invoiceStatus = pgEnum("invoice_status", ["draft", "sent", "void"]);
export type InvoiceStatus = (typeof invoiceStatus.enumValues)[number];

/** A request for payment sent to a company (CONTEXT.md). */
export const invoice = pgTable(
  "invoice",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** Numbered per workspace when it is sent: 1, 2, 3, with no gaps. Drafts have none. */
    number: integer("number"),
    companyId: uuid("company_id").notNull(),
    projectId: uuid("project_id"),
    programmeId: uuid("programme_id"),
    /** The deal it bills, whose owner earns commission on what is paid against it. */
    dealId: uuid("deal_id"),
    currency: currency(),
    status: invoiceStatus("status").default("draft").notNull(),
    issuedOn: date("issued_on", { mode: "string" }),
    dueOn: date("due_on", { mode: "string" }),
    notes: text("notes").default("").notNull(),
    /**
     * Paid ahead of the work (CONTEXT.md, Customer advance): with the workspace's advances set to
     * liability, sending it credits customer advances instead of income, until it is recognised.
     */
    advance: boolean("advance").default(false).notNull(),
    /** When an advance was recognised as income. */
    recognisedAt: timestamp("recognised_at", { withTimezone: true }),
    /** The sum of its lines, kept as they change and frozen once it is sent. */
    totalMinor: bigint("total_minor", { mode: "number" }).default(0).notNull(),
    createdById: uuid("created_by_id").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    sentById: uuid("sent_by_id"),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedById: uuid("voided_by_id"),
    voidReason: text("void_reason"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    unique("invoice_workspace_id_key").on(t.workspaceId, t.id),
    // Payments name the invoice and its currency together, so they can only be in it.
    unique("invoice_workspace_id_currency_key").on(t.workspaceId, t.id, t.currency),
    unique("invoice_number_key").on(t.workspaceId, t.number),
    index("invoice_workspace_status_idx").on(t.workspaceId, t.status, t.dueOn),
    index("invoice_workspace_company_idx").on(t.workspaceId, t.companyId),
    currencyCheck("invoice_currency_check", t.currency),
    check("invoice_total_check", sql`${t.totalMinor} >= 0`),
    check(
      "invoice_sent_check",
      sql`${t.status} = 'draft' or (${t.status} = 'void' and ${t.number} is null) or (${t.number} is not null and ${t.issuedOn} is not null and ${t.dueOn} is not null and ${t.sentAt} is not null)`,
    ),
    check(
      "invoice_due_check",
      sql`${t.dueOn} is null or ${t.issuedOn} is null or ${t.dueOn} >= ${t.issuedOn}`,
    ),
    check("invoice_void_check", sql`(${t.status} = 'void') = (${t.voidedAt} is not null)`),
    foreignKey({
      name: "invoice_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    foreignKey({
      name: "invoice_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deal.workspaceId, deal.id],
    }),
    foreignKey({
      name: "invoice_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }),
    foreignKey({
      name: "invoice_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "invoice_sent_by_fk",
      columns: [t.workspaceId, t.sentById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "invoice_voided_by_fk",
      columns: [t.workspaceId, t.voidedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    check(
      "invoice_programme_owner_check",
      sql`${t.programmeId} is null or (${t.companyId} is not null and ${t.projectId} is null)`,
    ),
    foreignKey({
      name: "invoice_programme_fk",
      columns: [t.workspaceId, t.companyId, t.programmeId],
      foreignColumns: [programme.workspaceId, programme.companyId, programme.id],
    }),
    // Installed NOT VALID in 0049 so a mismatched historical reference cannot block upgrade.
    foreignKey({
      name: "invoice_project_company_fk",
      columns: [t.workspaceId, t.companyId, t.projectId],
      foreignColumns: [project.workspaceId, project.companyId, project.id],
    }),
    inWorkspace("invoice_in_workspace", t.workspaceId),
    // A client sees their own company's invoices once sent: a number is given when it is sent.
    forClients(
      "invoice_client",
      sql`${t.companyId} = ${clientCompanyId} and ${clientResourceAllows(t.companyId, t.projectId, t.programmeId)} and ${t.number} is not null`,
    ),
    // Every invoice with invoice.view.all; with invoice.view.project those of the projects they are on.
    forStaff(
      "invoice_staff",
      sql`${scopeOf("money")} = 'all' or (${scopeOf("money")} = 'project' and ${t.projectId} is not null and staff_on_project(${t.projectId}))`,
    ),
  ],
);

/** One line of an invoice: what, how many, at what price. Changes only while it is a draft. */
export const invoiceLine = pgTable(
  "invoice_line",
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: uuid("invoice_id").notNull(),
    position: integer("position").notNull(),
    description: text("description").notNull(),
    /** Up to two decimals, such as 1.5 hours. */
    quantity: numeric("quantity", { precision: 12, scale: 2, mode: "number" }).notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "number" }).notNull(),
    /** quantity × unit price, rounded to a whole minor unit. */
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
  },
  (t) => [
    unique("invoice_line_position_key").on(t.invoiceId, t.position),
    check("invoice_line_quantity_check", sql`${t.quantity} > 0`),
    check("invoice_line_price_check", sql`${t.unitPriceMinor} >= 0`),
    check(
      "invoice_line_amount_check",
      sql`${t.amountMinor} = round(${t.quantity} * ${t.unitPriceMinor})`,
    ),
    foreignKey({
      name: "invoice_line_invoice_fk",
      columns: [t.workspaceId, t.invoiceId],
      foreignColumns: [invoice.workspaceId, invoice.id],
    }).onDelete("cascade"),
    inWorkspace("invoice_line_in_workspace", t.workspaceId),
    forClients(
      "invoice_line_client",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
    forStaff(
      "invoice_line_staff",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
  ],
);

/**
 * The last invoice number a workspace gave out. Sending takes the next one under this row's lock,
 * in the same transaction, so numbers go out in order and a send that fails gives its number back.
 */
export const invoiceSequence = pgTable(
  "invoice_sequence",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    lastNumber: integer("last_number").notNull(),
  },
  (t) => [
    inWorkspace("invoice_sequence_in_workspace", t.workspaceId),
    notForClients("invoice_sequence_client"),
    // Sending an invoice takes the next number from it.
    forStaff("invoice_sequence_staff", seesMoney),
  ],
);

/** How a payment came in (CONTEXT.md, Payment). */
export const paymentMethod = pgEnum("payment_method", ["bank_transfer", "stripe", "cash", "other"]);
export type PaymentMethod = (typeof paymentMethod.enumValues)[number];

/** Money in against an invoice (CONTEXT.md). Partial payments are fine. Never changed. */
export const payment = pgTable(
  "payment",
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: uuid("invoice_id").notNull(),
    currency: currency(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    receivedOn: date("received_on", { mode: "string" }).notNull(),
    method: paymentMethod("method").notNull(),
    /** The bank's or Stripe's reference, or a note. */
    reference: text("reference").default("").notNull(),
    /**
     * The way the money came, such as `Upwork → Payoneer → Bank`: what fees and FX are added up
     * by. Empty on payments recorded before routes.
     */
    route: text("route").default("").notNull(),
    /** The bank, cash or wallet account the net landed in. */
    accountId: uuid("account_id"),
    /** What arrived after every leg, in the currency it arrived in. */
    netCurrency: text("net_currency"),
    netMinor: bigint("net_minor", { mode: "number" }),
    /** The gross, the net and the realised exchange gain (positive) or loss, in base. */
    grossBaseMinor: bigint("gross_base_minor", { mode: "number" }),
    netBaseMinor: bigint("net_base_minor", { mode: "number" }),
    fxBaseMinor: bigint("fx_base_minor", { mode: "number" }),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("payment_workspace_id_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "payment_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    index("payment_invoice_idx").on(t.workspaceId, t.invoiceId),
    check("payment_amount_check", sql`${t.amountMinor} > 0`),
    foreignKey({
      name: "payment_invoice_fk",
      columns: [t.workspaceId, t.invoiceId, t.currency],
      foreignColumns: [invoice.workspaceId, invoice.id, invoice.currency],
    }),
    foreignKey({
      name: "payment_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("payment_in_workspace", t.workspaceId),
    forClients(
      "payment_client",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
    forStaff(
      "payment_staff",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
  ],
);

/**
 * A reminder emailed to a client about an invoice still owed (spec: Receivables, `R`). Kept so
 * Receivables can say when a client was last chased and how often. Staff only; never changed.
 */
export const invoiceReminder = pgTable(
  "invoice_reminder",
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: uuid("invoice_id").notNull(),
    /** The addresses it went to. */
    sentTo: text("sent_to").array().notNull(),
    sentById: uuid("sent_by_id").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("invoice_reminder_invoice_idx").on(t.workspaceId, t.invoiceId, t.sentAt),
    foreignKey({
      name: "invoice_reminder_invoice_fk",
      columns: [t.workspaceId, t.invoiceId],
      foreignColumns: [invoice.workspaceId, invoice.id],
    }),
    foreignKey({
      name: "invoice_reminder_sent_by_fk",
      columns: [t.workspaceId, t.sentById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("invoice_reminder_in_workspace", t.workspaceId),
    notForClients("invoice_reminder_client"),
    forStaff(
      "invoice_reminder_staff",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
  ],
);

/** A delivery job per approved address, or one no-address record when an invoice is issued. */
export const invoiceDelivery = pgTable(
  "invoice_delivery",
  {
    id: id(),
    workspaceId: workspaceId(),
    invoiceId: uuid("invoice_id").notNull(),
    recipient: text("recipient"),
    status: text("status", {
      enum: ["queued", "sending", "sent", "failed", "unconfirmed", "skipped", "no_recipients"],
    }).notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    unique("invoice_delivery_recipient_key")
      .on(t.workspaceId, t.invoiceId, t.recipient)
      .nullsNotDistinct(),
    index("invoice_delivery_runnable_idx")
      .on(t.nextAttemptAt, t.workspaceId)
      .where(sql`${t.status} in ('queued', 'sending')`),
    check(
      "invoice_delivery_status_check",
      sql`${t.status} in ('queued', 'sending', 'sent', 'failed', 'unconfirmed', 'skipped', 'no_recipients')`,
    ),
    check(
      "invoice_delivery_recipient_check",
      sql`(${t.recipient} is null) = (${t.status} = 'no_recipients')`,
    ),
    check("invoice_delivery_sent_check", sql`(${t.sentAt} is not null) = (${t.status} = 'sent')`),
    foreignKey({
      name: "invoice_delivery_invoice_fk",
      columns: [t.workspaceId, t.invoiceId],
      foreignColumns: [invoice.workspaceId, invoice.id],
    }),
    inWorkspace("invoice_delivery_in_workspace", t.workspaceId),
    notForClients("invoice_delivery_client"),
    forStaff(
      "invoice_delivery_staff",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
  ],
);

/** The first authorized detail view by a client member. Delivery alone creates no view. */
export const invoiceFirstView = pgTable(
  "invoice_first_view",
  {
    workspaceId: workspaceId(),
    invoiceId: uuid("invoice_id").notNull(),
    viewedById: uuid("viewed_by_id").notNull(),
    viewedAt: timestamp("viewed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "invoice_first_view_pkey", columns: [t.workspaceId, t.invoiceId] }),
    foreignKey({
      name: "invoice_first_view_invoice_fk",
      columns: [t.workspaceId, t.invoiceId],
      foreignColumns: [invoice.workspaceId, invoice.id],
    }),
    foreignKey({
      name: "invoice_first_view_viewed_by_fk",
      columns: [t.workspaceId, t.viewedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("invoice_first_view_in_workspace", t.workspaceId),
    forClients(
      "invoice_first_view_client",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    ),
    forStaff(
      "invoice_first_view_staff",
      sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
      sql`false`,
    ),
    pgPolicy("invoice_first_view_actor", {
      as: "restrictive",
      for: "insert",
      to: appRole,
      withCheck: sql`${t.viewedById} = ${currentMembershipId}
        and member_holds(${t.viewedById}, array['portal.invoices.view']::text[])
        and exists (
          select 1 from "membership" m
          where m."id" = ${t.viewedById} and m."client" and m."removed_at" is null
            and m."company_id" = ${clientCompanyId}
        )`,
    }),
  ],
);

/** What happened to a payment on its way in (CONTEXT.md, Payment route). */
export const legKind = pgEnum("payment_leg_kind", [
  "platform_fee",
  "withdrawal_fee",
  "conversion",
  "transfer_fee",
  "withholding",
  "other_fee",
]);
export type LegKind = (typeof legKind.enumValues)[number];

/**
 * One leg of a payment's route, in order: a fee taken, tax withheld, or a conversion into another
 * currency. Each fee or withholding posts to its own account in the payment's entry; a conversion
 * posts nothing itself but sets what everything before it is worth in base. Never changed.
 */
export const paymentLeg = pgTable(
  "payment_leg",
  {
    id: id(),
    workspaceId: workspaceId(),
    paymentId: uuid("payment_id").notNull(),
    position: integer("position").notNull(),
    kind: legKind("kind").notNull(),
    /** What the leg took, or for a conversion what went in. */
    currency: currency(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /** A conversion: what came out, and the rate the two amounts imply (to per one from). */
    toCurrency: text("to_currency"),
    toMinor: bigint("to_minor", { mode: "number" }),
    rate: text("rate"),
    /** The account a fee or withholding posted to. */
    accountId: uuid("account_id"),
    /** What the leg was worth in base. */
    baseMinor: bigint("base_minor", { mode: "number" }).notNull(),
    note: text("note").default("").notNull(),
  },
  (t) => [
    unique("payment_leg_position_key").on(t.paymentId, t.position),
    currencyCheck("payment_leg_currency_check", t.currency),
    check("payment_leg_amount_check", sql`${t.amountMinor} > 0`),
    check(
      "payment_leg_conversion_check",
      sql`(${t.kind} = 'conversion') = (${t.toCurrency} is not null and ${t.toMinor} is not null and ${t.toMinor} > 0)`,
    ),
    check("payment_leg_account_check", sql`(${t.kind} = 'conversion') = (${t.accountId} is null)`),
    foreignKey({
      name: "payment_leg_payment_fk",
      columns: [t.workspaceId, t.paymentId],
      foreignColumns: [payment.workspaceId, payment.id],
    }),
    foreignKey({
      name: "payment_leg_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    inWorkspace("payment_leg_in_workspace", t.workspaceId),
    notForClients("payment_leg_client"),
    forStaff(
      "payment_leg_staff",
      sql`exists (select 1 from "payment" p where p."id" = ${t.paymentId})`,
    ),
  ],
);
