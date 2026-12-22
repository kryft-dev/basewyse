import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { createdAt, id, workspaceId } from "./columns.ts";
import { journalLine, ledgerAccount } from "./money.ts";
import { forStaff, inWorkspace, notForClients, scopeOf } from "./rls.ts";

/** Imported bank evidence, kept separately from posted journal lines. */
export const bankStatementRow = pgTable(
  "bank_statement_row",
  {
    id: id(),
    workspaceId: workspaceId(),
    accountId: uuid("account_id").notNull(),
    postedOn: date("posted_on", { mode: "string" }).notNull(),
    currency: text("currency").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    description: text("description").notNull(),
    reference: text("reference").notNull(),
    transactionId: text("transaction_id").notNull(),
    sourceKey: text("source_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("bank_statement_row_workspace_id_key").on(t.workspaceId, t.id),
    unique("bank_statement_row_source_key").on(t.workspaceId, t.accountId, t.currency, t.sourceKey),
    index("bank_statement_row_account_date_idx").on(t.workspaceId, t.accountId, t.postedOn),
    check("bank_statement_row_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("bank_statement_row_amount_check", sql`${t.amountMinor} <> 0`),
    foreignKey({
      name: "bank_statement_row_account_fk",
      columns: [t.workspaceId, t.accountId],
      foreignColumns: [ledgerAccount.workspaceId, ledgerAccount.id],
    }),
    inWorkspace("bank_statement_row_in_workspace", t.workspaceId),
    notForClients("bank_statement_row_client"),
    forStaff(
      "bank_statement_row_staff",
      sql`${scopeOf("ledger")} = 'all' and exists (select 1 from "ledger_account" a where a."id" = ${t.accountId})`,
    ),
  ],
);

/** A signed allocation of an existing journal line to a specific bank statement row. */
export const bankStatementMatch = pgTable(
  "bank_statement_match",
  {
    workspaceId: workspaceId(),
    rowId: uuid("row_id").notNull(),
    lineId: uuid("line_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
  },
  (t) => [
    unique("bank_statement_match_row_line_key").on(t.workspaceId, t.rowId, t.lineId),
    index("bank_statement_match_line_idx").on(t.workspaceId, t.lineId),
    check("bank_statement_match_amount_check", sql`${t.amountMinor} <> 0`),
    foreignKey({
      name: "bank_statement_match_row_fk",
      columns: [t.workspaceId, t.rowId],
      foreignColumns: [bankStatementRow.workspaceId, bankStatementRow.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "bank_statement_match_line_fk",
      columns: [t.workspaceId, t.lineId],
      foreignColumns: [journalLine.workspaceId, journalLine.id],
    }),
    inWorkspace("bank_statement_match_in_workspace", t.workspaceId),
    notForClients("bank_statement_match_client"),
    forStaff(
      "bank_statement_match_staff",
      sql`${scopeOf("ledger")} = 'all' and exists (select 1 from "bank_statement_row" s where s."id" = ${t.rowId})
        and exists (select 1 from "journal_line" l where l."id" = ${t.lineId})`,
    ),
  ],
);
