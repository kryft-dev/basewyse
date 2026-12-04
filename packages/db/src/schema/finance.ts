// Finance (CONTEXT.md: Base currency, Reporting currency, Exchange rate): the settings and data the
// books need beyond the ledger itself (money.ts). See docs/adr/0001, amended for base currency.
import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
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
