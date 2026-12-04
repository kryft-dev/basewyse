// Expenses, vendor bills and subscriptions (CONTEXT.md: Expense, Paid by, Vendor bill,
// Subscription). An expense is claimed with its receipt, approved by someone else, and posted to
// the ledger when approved; if a member paid it themselves, the workspace then owes them until it
// is reimbursed. A vendor bill is owed to a vendor until it is paid. A subscription is a cost that
// comes back, kept for the forecast.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { journalEntry, ledgerAccount } from "./money.ts";
import { company, project } from "./project.ts";
import { currentMembershipId, forStaff, inWorkspace, notForClients, scopeOf } from "./rls.ts";

const id = () =>
  uuid("id")
    .default(sql`pg_catalog.gen_random_uuid()`)
    .primaryKey();
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

/** Every expense, bill and subscription, or the whole ledger. */
const seesAllSpending = sql`(${scopeOf("expenses")} = 'all' or ${scopeOf("ledger")} = 'all')`;

/**
 * Where an expense is: claimed, approved (posted; owed to whoever paid it themselves), reimbursed,
 * paid by the workspace from the start, or rejected.
 */
export const EXPENSE_STATES = ["submitted", "approved", "reimbursed", "paid", "rejected"] as const;

/** A claim for money spent on the workspace's behalf (CONTEXT.md, Expense). */
export const expense = pgTable(
  "expense",
  {
    id: id(),
    workspaceId: workspaceId(),
    submittedById: uuid("submitted_by_id").notNull(),
    spentOn: date("spent_on", { mode: "string" }).notNull(),
    vendor: text("vendor").notNull(),
    description: text("description").default("").notNull(),
    currency: text("currency").notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    /** What it cost in base, exactly, when the card or bank says so (ledger-cli's `@@`). */
    baseMinor: bigint("base_minor", { mode: "number" }),
    projectId: uuid("project_id"),
    /** The account it is for, as the claimant or the approver chose it. */
    accountId: uuid("account_id"),
    /** Paid by (CONTEXT.md): a member's own money, owed back to them… */
    paidByMemberId: uuid("paid_by_member_id"),
    /** …or one of the workspace's own bank, cash or card accounts. */
    paidFromAccountId: uuid("paid_from_account_id"),
    status: text("status").default("submitted").notNull(),
    receiptName: text("receipt_name"),
    receiptType: text("receipt_type"),
    receiptSha256: text("receipt_sha256"),
    receiptKey: text("receipt_key"),
    approvedById: uuid("approved_by_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectedReason: text("rejected_reason"),
    entryId: uuid("entry_id"),
    reimbursedEntryId: uuid("reimbursed_entry_id"),
    reimbursedAt: timestamp("reimbursed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("expense_workspace_id_key").on(t.workspaceId, t.id),
    index("expense_status_idx").on(t.workspaceId, t.status, t.spentOn),
    check("expense_total_check", sql`${t.totalMinor} > 0`),
    check("expense_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      "expense_status_check",
      sql`${t.status} in ('submitted', 'approved', 'reimbursed', 'paid', 'rejected')`,
    ),
    check(
      "expense_paid_by_check",
      sql`(${t.paidByMemberId} is null) <> (${t.paidFromAccountId} is null)`,
    ),
    check(
      "expense_posted_check",
      sql`(${t.status} in ('approved', 'reimbursed', 'paid')) = (${t.entryId} is not null)`,
    ),
    foreignKey({
      name: "expense_submitted_by_fk",
      columns: [t.workspaceId, t.submittedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "expense_paid_by_fk",
      columns: [t.workspaceId, t.paidByMemberId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "expense_approved_by_fk",
      columns: [t.workspaceId, t.approvedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "expense_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }),
    foreignKey({
      name: "expense_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    foreignKey({
      name: "expense_paid_from_fk",
      columns: [t.workspaceId, t.paidFromAccountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    foreignKey({
      name: "expense_entry_fk",
      columns: [t.workspaceId, t.entryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    foreignKey({
      name: "expense_reimbursed_entry_fk",
      columns: [t.workspaceId, t.reimbursedEntryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    inWorkspace("expense_in_workspace", t.workspaceId),
    notForClients("expense_client"),
    // Every claim with expense.view.all; with .project those of their projects; always their own
    // (claimed, or paid by them).
    forStaff(
      "expense_staff",
      sql`${seesAllSpending}
        or (${scopeOf("expenses")} in ('own', 'project') and (${t.submittedById} = ${currentMembershipId} or ${t.paidByMemberId} = ${currentMembershipId}))
        or (${scopeOf("expenses")} = 'project' and ${t.projectId} is not null and staff_on_project(${t.projectId}))`,
    ),
  ],
);

/** How an approved expense was split across accounts, such as the cost and the tax on it. */
export const expenseLine = pgTable(
  "expense_line",
  {
    id: id(),
    workspaceId: workspaceId(),
    expenseId: uuid("expense_id").notNull(),
    position: integer("position").notNull(),
    accountId: uuid("account_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /** The country pack's tax this line is, such as `sales_tax` (packages/db/src/tax.ts). */
    taxCode: text("tax_code"),
  },
  (t) => [
    unique("expense_line_position_key").on(t.expenseId, t.position),
    check("expense_line_amount_check", sql`${t.amountMinor} > 0`),
    foreignKey({
      name: "expense_line_expense_fk",
      columns: [t.workspaceId, t.expenseId],
      foreignColumns: [expense.workspaceId, expense.id],
    }),
    foreignKey({
      name: "expense_line_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    inWorkspace("expense_line_in_workspace", t.workspaceId),
    notForClients("expense_line_client"),
    forStaff(
      "expense_line_staff",
      sql`exists (select 1 from "expense" x where x."id" = ${t.expenseId})`,
    ),
  ],
);

/** A bill a vendor sent: owed to them until it is paid (CONTEXT.md, Vendor bill). */
export const vendorBill = pgTable(
  "vendor_bill",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** The vendor as a party, when they are one; their name either way. */
    vendorCompanyId: uuid("vendor_company_id"),
    vendor: text("vendor").notNull(),
    /** The vendor's own number for it. */
    number: text("number").default("").notNull(),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    currency: text("currency").notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    accountId: uuid("account_id").notNull(),
    description: text("description").default("").notNull(),
    status: text("status").default("open").notNull(),
    receiptName: text("receipt_name"),
    receiptType: text("receipt_type"),
    receiptSha256: text("receipt_sha256"),
    receiptKey: text("receipt_key"),
    entryId: uuid("entry_id").notNull(),
    paidEntryId: uuid("paid_entry_id"),
    paidOn: date("paid_on", { mode: "string" }),
    /** Tax withheld from the vendor when it was paid, in the bill's currency. */
    withheldMinor: bigint("withheld_minor", { mode: "number" }).default(0).notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("vendor_bill_workspace_id_key").on(t.workspaceId, t.id),
    index("vendor_bill_status_idx").on(t.workspaceId, t.status, t.dueOn),
    check("vendor_bill_total_check", sql`${t.totalMinor} > 0`),
    check("vendor_bill_due_check", sql`${t.dueOn} >= ${t.issuedOn}`),
    check("vendor_bill_status_check", sql`${t.status} in ('open', 'paid')`),
    check("vendor_bill_paid_check", sql`(${t.status} = 'paid') = (${t.paidEntryId} is not null)`),
    foreignKey({
      name: "vendor_bill_vendor_fk",
      columns: [t.workspaceId, t.vendorCompanyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    foreignKey({
      name: "vendor_bill_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    foreignKey({
      name: "vendor_bill_entry_fk",
      columns: [t.workspaceId, t.entryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    foreignKey({
      name: "vendor_bill_paid_entry_fk",
      columns: [t.workspaceId, t.paidEntryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    foreignKey({
      name: "vendor_bill_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("vendor_bill_in_workspace", t.workspaceId),
    notForClients("vendor_bill_client"),
    forStaff("vendor_bill_staff", seesAllSpending),
  ],
);

/** A cost that comes back (CONTEXT.md, Subscription): for the forecast and reminders. */
export const subscription = pgTable(
  "subscription",
  {
    id: id(),
    workspaceId: workspaceId(),
    vendor: text("vendor").notNull(),
    description: text("description").default("").notNull(),
    accountId: uuid("account_id"),
    currency: text("currency").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /** monthly, quarterly or yearly. */
    cadence: text("cadence").default("monthly").notNull(),
    nextOn: date("next_on", { mode: "string" }).notNull(),
    paidByMemberId: uuid("paid_by_member_id"),
    paidFromAccountId: uuid("paid_from_account_id"),
    active: boolean("active").default(true).notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("subscription_amount_check", sql`${t.amountMinor} > 0`),
    check("subscription_cadence_check", sql`${t.cadence} in ('monthly', 'quarterly', 'yearly')`),
    foreignKey({
      name: "subscription_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    foreignKey({
      name: "subscription_paid_by_fk",
      columns: [t.workspaceId, t.paidByMemberId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "subscription_paid_from_fk",
      columns: [t.workspaceId, t.paidFromAccountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    foreignKey({
      name: "subscription_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("subscription_in_workspace", t.workspaceId),
    notForClients("subscription_client"),
    forStaff("subscription_staff", seesAllSpending),
  ],
);
