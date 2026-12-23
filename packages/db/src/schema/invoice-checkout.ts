import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { invoice, journalEntry, ledgerAccount, payment } from "./money.ts";
import {
  appRole,
  clientCompanyId,
  currentMembershipId,
  inWorkspace,
  notForClients,
} from "./rls.ts";

/** The payment reserved for Stripe Checkout and its eventual settlement. */
export const invoiceCheckout = pgTable(
  "invoice_checkout",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id").notNull(),
    startedById: uuid("started_by_id").notNull(),
    clearingAccountId: uuid("clearing_account_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    status: text("status", { enum: ["pending", "failed", "paid"] })
      .default("pending")
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    returnUrl: text("return_url").notNull(),
    sessionId: text("session_id"),
    sessionUrl: text("session_url"),
    chargeId: text("charge_id"),
    paymentId: uuid("payment_id"),
    receivableBaseMinor: bigint("receivable_base_minor", { mode: "number" }),
    refundedMinor: bigint("refunded_minor", { mode: "number" }).default(0).notNull(),
    customerCreditMinor: bigint("customer_credit_minor", { mode: "number" }).default(0).notNull(),
    customerCreditBaseMinor: bigint("customer_credit_base_minor", { mode: "number" })
      .default(0)
      .notNull(),
    receiptUrl: text("receipt_url"),
  },
  (t) => [
    unique("invoice_checkout_workspace_id_key").on(t.workspaceId, t.id),
    unique("invoice_checkout_session_key").on(t.sessionId),
    unique("invoice_checkout_charge_key").on(t.chargeId),
    unique("invoice_checkout_payment_key").on(t.workspaceId, t.paymentId),
    uniqueIndex("invoice_checkout_pending_idx")
      .on(t.workspaceId, t.invoiceId)
      .where(sql`${t.status} = 'pending'`),
    foreignKey({
      name: "invoice_checkout_invoice_fk",
      columns: [t.workspaceId, t.invoiceId, t.currency],
      foreignColumns: [invoice.workspaceId, invoice.id, invoice.currency],
    }),
    foreignKey({
      name: "invoice_checkout_member_fk",
      columns: [t.workspaceId, t.startedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "invoice_checkout_clearing_fk",
      columns: [t.workspaceId, t.clearingAccountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    foreignKey({
      name: "invoice_checkout_payment_fk",
      columns: [t.workspaceId, t.paymentId],
      foreignColumns: [payment.workspaceId, payment.id],
    }),
    check("invoice_checkout_amount_check", sql`${t.amountMinor} > 0`),
    check("invoice_checkout_status_check", sql`${t.status} in ('pending', 'failed', 'paid')`),
    check(
      "invoice_checkout_settlement_check",
      sql`(${t.status} = 'paid') = (${t.paymentId} is not null and ${t.chargeId} is not null and ${t.receivableBaseMinor} is not null)
        and ${t.refundedMinor} between 0 and ${t.amountMinor}
        and (${t.status} = 'paid' or ${t.refundedMinor} = 0)`,
    ),
    check(
      "invoice_checkout_credit_check",
      sql`${t.customerCreditMinor} between 0 and ${t.amountMinor} - ${t.refundedMinor}
        and ${t.customerCreditBaseMinor} >= 0
        and (${t.customerCreditMinor} > 0 or ${t.customerCreditBaseMinor} = 0)`,
    ),
    inWorkspace("invoice_checkout_in_workspace", t.workspaceId),
    pgPolicy("invoice_checkout_visible", {
      as: "restrictive",
      for: "select",
      to: appRole,
      using: sql`exists (select 1 from "invoice" i where i."id" = ${t.invoiceId})`,
    }),
    pgPolicy("invoice_checkout_start", {
      as: "restrictive",
      for: "insert",
      to: appRole,
      withCheck: sql`${clientCompanyId} is not null and ${t.startedById} = ${currentMembershipId}
        and ${t.status} = 'pending' and ${t.sessionId} is null
        and exists (select 1 from "invoice" i where i."id" = ${t.invoiceId} and i."status" = 'sent')`,
    }),
    pgPolicy("invoice_checkout_reconcile", {
      as: "restrictive",
      for: "update",
      to: appRole,
      using: sql`${clientCompanyId} is null`,
    }),
  ],
);

/** Stripe refunds are independent, immutable postings and may arrive in any order. */
export const invoiceCheckoutRefund = pgTable(
  "invoice_checkout_refund",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    checkoutId: uuid("checkout_id").notNull(),
    refundId: text("refund_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    entryId: uuid("entry_id").notNull(),
    failureEntryId: uuid("failure_entry_id"),
  },
  (t) => [
    unique("invoice_checkout_refund_key").on(t.workspaceId, t.refundId),
    foreignKey({
      name: "invoice_checkout_refund_checkout_fk",
      columns: [t.workspaceId, t.checkoutId],
      foreignColumns: [invoiceCheckout.workspaceId, invoiceCheckout.id],
    }),
    foreignKey({
      name: "invoice_checkout_refund_entry_fk",
      columns: [t.workspaceId, t.entryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    foreignKey({
      name: "invoice_checkout_refund_failure_entry_fk",
      columns: [t.workspaceId, t.failureEntryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    check("invoice_checkout_refund_amount_check", sql`${t.amountMinor} > 0`),
    inWorkspace("invoice_checkout_refund_in_workspace", t.workspaceId),
    notForClients("invoice_checkout_refund_client"),
  ],
);
