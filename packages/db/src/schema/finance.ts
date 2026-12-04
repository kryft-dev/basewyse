// Finance (CONTEXT.md: Base currency, Reporting currency, Exchange rate): the settings and data the
// books need beyond the ledger itself (money.ts). See docs/adr/0001, amended for base currency.
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { journalEntry } from "./money.ts";
import { inWorkspace, notForClients, forStaff, scopeOf } from "./rls.ts";

const id = () =>
  uuid("id")
    .default(sql`pg_catalog.gen_random_uuid()`)
    .primaryKey();
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

/** Ledger or every invoice: who may read rates and the books' settings. */
const seesBooks = sql`(${scopeOf("ledger")} = 'all' or ${scopeOf("money")} in ('project', 'all'))`;

/**
 * A workspace's books: the base currency every line is also valued in, the reporting currency
 * targets are set in, and how customer advances are booked. One row per workspace, made the first
 * time the books are set up or posted to. The base currency never changes once anything is posted
 * (migration 0019).
 */
export const financeSettings = pgTable(
  "finance_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    baseCurrency: text("base_currency").notNull(),
    reportingCurrency: text("reporting_currency").notNull(),
    /** Customer advances: a liability until the work is delivered, or income when invoiced. */
    advances: text("advances").default("income").notNull(),
    /** The tax pack it follows (packages/db/src/tax.ts), by country, such as `PK`. */
    taxCountry: text("tax_country"),
    /** Its own cash-payment limit, in base, below the pack's if it keeps a stricter one. */
    cashLimitMinor: bigint("cash_limit_minor", { mode: "number" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check("finance_settings_base_check", sql`${t.baseCurrency} ~ '^[A-Z]{3}$'`),
    check("finance_settings_reporting_check", sql`${t.reportingCurrency} ~ '^[A-Z]{3}$'`),
    check("finance_settings_advances_check", sql`${t.advances} in ('income', 'liability')`),
    inWorkspace("finance_settings_in_workspace", t.workspaceId),
    notForClients("finance_settings_client"),
    // Everyone on the team may read it: amounts are shown in base everywhere money is.
    forStaff("finance_settings_staff", sql`true`, seesBooks),
  ],
);

/**
 * An exchange rate (CONTEXT.md): what one unit of `currency` was worth in the base currency on a
 * day. Lines take the newest rate on or before their date unless they carry the exact amount
 * settled. Changing a rate never changes what was posted: each line keeps its own base amount.
 */
export const fxRate = pgTable(
  "fx_rate",
  {
    id: id(),
    workspaceId: workspaceId(),
    currency: text("currency").notNull(),
    on: date("on", { mode: "string" }).notNull(),
    /** Base units per one unit of `currency`, to ten places. */
    rate: numeric("rate", { precision: 22, scale: 10 }).notNull(),
    /** Where it came from: a bank's rate, a conversion recorded on a payment, typed by hand. */
    source: text("source").default("").notNull(),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("fx_rate_day_key").on(t.workspaceId, t.currency, t.on),
    check("fx_rate_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("fx_rate_positive_check", sql`${t.rate} > 0`),
    foreignKey({
      name: "fx_rate_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("fx_rate_in_workspace", t.workspaceId),
    notForClients("fx_rate_client"),
    forStaff("fx_rate_staff", seesBooks),
  ],
);

/** Who may read the whole ledger. */
const seesLedger = sql`${scopeOf("ledger")} = 'all'`;

/**
 * The last entry code given out in a month. Posting takes the next under this row's lock, in the
 * same transaction, so codes within a month have no gaps: `JE-2026-12-001`, `-002`, …
 */
export const entrySequence = pgTable(
  "entry_sequence",
  {
    workspaceId: workspaceId(),
    month: date("month", { mode: "string" }).notNull(),
    lastNumber: integer("last_number").notNull(),
  },
  (t) => [
    primaryKey({ name: "entry_sequence_pkey", columns: [t.workspaceId, t.month] }),
    inWorkspace("entry_sequence_in_workspace", t.workspaceId),
    notForClients("entry_sequence_client"),
    // Whoever posts (sending an invoice, recording a payment, approving an expense) takes a code.
    forStaff("entry_sequence_staff", sql`true`),
  ],
);

/**
 * A closed month (CONTEXT.md, Closed month): nothing may be posted dated in it, and its entries'
 * hash is kept, so anyone can check later that nothing in it changed. Reopening removes the row
 * and records why in `period_event`.
 */
export const periodLock = pgTable(
  "period_lock",
  {
    workspaceId: workspaceId(),
    /** The first day of the month. */
    month: date("month", { mode: "string" }).notNull(),
    /** SHA-256 of the month's entries and lines as `period_hash` writes them, in hex. */
    sha256: text("sha256").notNull(),
    closedById: uuid("closed_by_id").notNull(),
    closedAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "period_lock_pkey", columns: [t.workspaceId, t.month] }),
    check("period_lock_month_check", sql`extract(day from ${t.month}) = 1`),
    foreignKey({
      name: "period_lock_closed_by_fk",
      columns: [t.workspaceId, t.closedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("period_lock_in_workspace", t.workspaceId),
    notForClients("period_lock_client"),
    // Everyone who posts must know a month is closed; only the API decides who closes it.
    forStaff("period_lock_staff", sql`true`),
  ],
);

/** Every close and reopen of a month, with its hash and, for a reopen, why. Never changed. */
export const periodEvent = pgTable(
  "period_event",
  {
    id: id(),
    workspaceId: workspaceId(),
    month: date("month", { mode: "string" }).notNull(),
    action: text("action").notNull(),
    sha256: text("sha256").notNull(),
    reason: text("reason").default("").notNull(),
    byId: uuid("by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("period_event_month_idx").on(t.workspaceId, t.month),
    check("period_event_action_check", sql`${t.action} in ('close', 'reopen')`),
    check(
      "period_event_reason_check",
      sql`${t.action} = 'close' or char_length(btrim(${t.reason})) > 0`,
    ),
    foreignKey({
      name: "period_event_by_fk",
      columns: [t.workspaceId, t.byId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("period_event_in_workspace", t.workspaceId),
    notForClients("period_event_client"),
    forStaff("period_event_staff", seesLedger, sql`true`),
  ],
);

/**
 * A receipt (CONTEXT.md): the source document behind a journal entry, such as a vendor's invoice
 * or a bank's confirmation. Its bytes are in the file store under `storage_key` with their
 * SHA-256; an imported entry may name a receipt whose file was not brought in (`storage_key`
 * null), which shows as missing. Added and removed only while the entry's month is open.
 */
export const entryReceipt = pgTable(
  "entry_receipt",
  {
    id: id(),
    workspaceId: workspaceId(),
    entryId: uuid("entry_id").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").default("application/octet-stream").notNull(),
    size: bigint("size", { mode: "number" }).default(0).notNull(),
    sha256: text("sha256"),
    storageKey: text("storage_key"),
    uploadedById: uuid("uploaded_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("entry_receipt_entry_idx").on(t.workspaceId, t.entryId),
    check("entry_receipt_file_check", sql`(${t.storageKey} is null) = (${t.sha256} is null)`),
    foreignKey({
      name: "entry_receipt_entry_fk",
      columns: [t.workspaceId, t.entryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    foreignKey({
      name: "entry_receipt_uploaded_by_fk",
      columns: [t.workspaceId, t.uploadedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("entry_receipt_in_workspace", t.workspaceId),
    notForClients("entry_receipt_client"),
    forStaff(
      "entry_receipt_staff",
      sql`exists (select 1 from "journal_entry" e where e."id" = ${t.entryId})`,
    ),
  ],
);

/**
 * A yearly revenue target (CONTEXT.md, Target), in the workspace's reporting currency: what the
 * finance dashboard measures gross revenue against.
 */
export const revenueTarget = pgTable(
  "revenue_target",
  {
    workspaceId: workspaceId(),
    year: integer("year").notNull(),
    currency: text("currency").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    note: text("note").default("").notNull(),
    setById: uuid("set_by_id").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "revenue_target_pkey", columns: [t.workspaceId, t.year] }),
    check("revenue_target_amount_check", sql`${t.amountMinor} > 0`),
    check("revenue_target_year_check", sql`${t.year} between 2000 and 2200`),
    foreignKey({
      name: "revenue_target_set_by_fk",
      columns: [t.workspaceId, t.setById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("revenue_target_in_workspace", t.workspaceId),
    notForClients("revenue_target_client"),
    forStaff("revenue_target_staff", seesBooks),
  ],
);
