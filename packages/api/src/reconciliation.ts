import { enterWorkspace } from "@basewyse/db";
import type { Transaction } from "@basewyse/db";
import {
  bankStatementMatch,
  bankStatementRow,
  journalEntry,
  journalLine,
  ledgerAccount,
  periodLock,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { audit } from "./parties.ts";
import { monthOf } from "./periods.ts";
import { Currency, Day } from "./pipeline.ts";
import { requirePermission, scopeFor, teamProcedure } from "./procedures.ts";
import type { Member } from "./procedures.ts";
import {
  parseStatement,
  sameStatementRow,
  StatementCsv,
  StatementPreviewRow,
} from "./statement-csv.ts";
import type { Caller } from "./work.ts";

const Account = z.object({ id: z.uuid(), path: z.string(), currency: Currency.nullable() });
const ImportInput = z.object({
  accountId: z.uuid(),
  currency: Currency.optional(),
  csv: StatementCsv,
});
const StatementPreview = z.object({
  account: Account,
  rows: z.array(StatementPreviewRow),
  errors: z.array(z.string()),
});
const Match = z.object({
  lineId: z.uuid(),
  entryId: z.uuid(),
  code: z.string().nullable(),
  memo: z.string(),
  postedOn: Day,
  amountMinor: z.int(),
});
const StatementRow = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  postedOn: Day,
  currency: Currency,
  amountMinor: z.int(),
  description: z.string(),
  reference: z.string(),
  transactionId: z.string(),
  locked: z.boolean(),
  matches: z.array(Match),
});
const Candidate = Match.extend({
  reference: z.string(),
  availableMinor: z.int(),
  locked: z.boolean(),
});
const DateFilter = z.object({ from: Day.optional(), to: Day.optional() });
const Page = z.object({
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
});
const RowInput = z.object({ rowId: z.uuid() });
const Allocation = z.object({
  lineId: z.uuid(),
  amountMinor: z.int().refine((amount) => amount !== 0),
});

type ImportInput = z.infer<typeof ImportInput>;
type StatementRecord = typeof bankStatementRow.$inferSelect;
type Allocation = z.infer<typeof Allocation>;

async function loadAccount(tx: Transaction, id: string) {
  const [account] = await tx
    .select({ id: ledgerAccount.id, path: ledgerAccount.path, currency: ledgerAccount.currency })
    .from(ledgerAccount)
    .where(and(eq(ledgerAccount.id, id), eq(ledgerAccount.cash, true)));
  if (!account) {
    throw new ORPCError("NOT_FOUND", {
      message: "No cash, bank, card or wallet account with that ID.",
    });
  }
  return account;
}

async function previewImport(tx: Transaction, input: ImportInput) {
  const account = await loadAccount(tx, input.accountId);
  const preview = parseStatement(input.csv, account.currency, input.currency);
  const keys = preview.rows.filter((row) => !row.errors.length).map((row) => row.sourceKey);
  if (keys.length) {
    const existing = await tx
      .select()
      .from(bankStatementRow)
      .where(
        and(
          eq(bankStatementRow.accountId, input.accountId),
          inArray(bankStatementRow.sourceKey, keys),
        ),
      );
    const byKey = new Map(existing.map((row) => [`${row.currency}:${row.sourceKey}`, row]));
    for (const row of preview.rows) {
      const previous = byKey.get(`${row.currency}:${row.sourceKey}`);
      if (previous && sameStatementRow(previous, row)) {
        row.duplicate = true;
      } else if (previous) {
        row.errors.push(
          "This transaction ID was already imported with different statement details.",
        );
      }
    }
  }
  return { account, ...preview };
}

async function loadRow(tx: Transaction, id: string) {
  const [row] = await tx.select().from(bankStatementRow).where(eq(bankStatementRow.id, id));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such bank statement row." });
  }
  return row;
}

async function withMatches(tx: Transaction, rows: Array<StatementRecord>) {
  if (!rows.length) {
    return [];
  }
  const matches = await tx
    .select({
      rowId: bankStatementMatch.rowId,
      lineId: journalLine.id,
      entryId: journalEntry.id,
      code: journalEntry.code,
      memo: journalEntry.memo,
      postedOn: journalEntry.postedOn,
      amountMinor: bankStatementMatch.amountMinor,
    })
    .from(bankStatementMatch)
    .innerJoin(journalLine, eq(journalLine.id, bankStatementMatch.lineId))
    .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
    .where(
      inArray(
        bankStatementMatch.rowId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(journalEntry.postedOn), asc(journalLine.id));
  const matchesByRow = new Map<string, typeof matches>();
  for (const match of matches) {
    const group = matchesByRow.get(match.rowId);
    if (group) {
      group.push(match);
    } else {
      matchesByRow.set(match.rowId, [match]);
    }
  }
  const months = [...new Set([...rows, ...matches].map((record) => monthOf(record.postedOn)))];
  const closed = await tx
    .select({ month: periodLock.month })
    .from(periodLock)
    .where(inArray(periodLock.month, months));
  const closedMonths = new Set(closed.map((record) => record.month));
  return rows.map(
    ({ workspaceId: _workspaceId, sourceKey: _sourceKey, createdAt: _createdAt, ...row }) => {
      const matches = (matchesByRow.get(row.id) ?? []).map(({ rowId: _rowId, ...match }) => match);
      return {
        ...row,
        matches,
        locked: [row, ...matches].some((record) => closedMonths.has(monthOf(record.postedOn))),
      };
    },
  );
}

/** Serialize reconciliation with other edits and with closing a month. */
const lockReconciliation = (tx: Transaction, workspaceId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`period:${workspaceId}`}))`);

function availableMinor(rowId: string) {
  return sql<number>`${journalLine.amountMinor} - coalesce((
    select sum(m.amount_minor) from ${bankStatementMatch} m
    where m.workspace_id = ${journalLine.workspaceId} and m.line_id = ${journalLine.id} and m.row_id <> ${rowId}
  ), 0)`.mapWith(Number);
}

async function setMatches(
  tx: Transaction,
  caller: Caller & Pick<ApiContext, "clientAddress">,
  rowId: string,
  allocations: Array<Allocation>,
) {
  await lockReconciliation(tx, caller.workspaceId);
  const [row] = await withMatches(tx, [await loadRow(tx, rowId)]);
  if (row.locked) {
    throw new ORPCError("CONFLICT", {
      message: "Reopen the closed statement or posting month to change this match.",
    });
  }

  if (allocations.length) {
    const ids = allocations.map((allocation) => allocation.lineId);
    const total = allocations.reduce((sum, allocation) => sum + BigInt(allocation.amountMinor), 0n);
    if (new Set(ids).size !== ids.length || total !== BigInt(row.amountMinor)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose each posting once and allocate the exact statement amount.",
      });
    }

    const available = await tx
      .select({
        lineId: journalLine.id,
        availableMinor: availableMinor(rowId),
        postedOn: journalEntry.postedOn,
      })
      .from(journalLine)
      .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
      .where(
        and(
          inArray(journalLine.id, ids),
          eq(journalLine.accountId, row.accountId),
          eq(journalLine.currency, row.currency),
        ),
      );
    if (available.length !== allocations.length) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose postings on this account and in this currency.",
      });
    }

    const closed = await tx
      .select({ month: periodLock.month })
      .from(periodLock)
      .where(
        inArray(periodLock.month, [...new Set(available.map((line) => monthOf(line.postedOn)))]),
      );
    if (closed.length) {
      throw new ORPCError("CONFLICT", {
        message: "Reopen the closed posting month to match those postings.",
      });
    }

    const byId = new Map(available.map((line) => [line.lineId, line.availableMinor]));
    for (const { lineId, amountMinor } of allocations) {
      const remainder = byId.get(lineId) ?? 0;
      if (
        Math.sign(remainder) !== Math.sign(amountMinor) ||
        Math.abs(amountMinor) > Math.abs(remainder)
      ) {
        throw new ORPCError("CONFLICT", {
          message: "A posting has insufficient unmatched amount for that allocation.",
        });
      }
    }
  }

  if (row.matches.length || allocations.length) {
    await tx.delete(bankStatementMatch).where(eq(bankStatementMatch.rowId, rowId));
    if (allocations.length) {
      await tx.insert(bankStatementMatch).values(
        allocations.map((allocation) => ({
          rowId,
          workspaceId: caller.workspaceId,
          ...allocation,
        })),
      );
    }
    await audit(
      tx,
      caller,
      allocations.length ? "ledger.statement.matched" : "ledger.statement.unmatched",
      { type: "bank_statement_row", id: rowId },
      {
        previous: row.matches.map(({ lineId, amountMinor }) => ({ lineId, amountMinor })),
        allocations,
      },
    );
  }
  const [result] = await withMatches(tx, [await loadRow(tx, rowId)]);
  return result;
}

const view = teamProcedure.use(({ context, next }) => {
  requirePermission(context, "ledger.view");
  return next();
});

const write = view.use(({ context, next }) => {
  requirePermission(context, "ledger.post");
  return next();
});

// Pages, counts and match details must see the same snapshot during concurrent reconciliation.
function readReconciliation<T>(
  context: Pick<Caller, "workspaceId" | "access"> &
    Pick<ApiContext, "database"> & { membership: Member },
  read: (tx: Transaction) => Promise<T>,
) {
  return context.database.db.transaction(
    async (tx) => {
      await enterWorkspace(tx, context.workspaceId, scopeFor(context.membership, context.access));
      return read(tx);
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export const reconciliationProcedures = {
  preview: view
    .route({
      method: "POST",
      path: "/ledger/reconciliation/preview",
      summary: "Preview a bank statement",
    })
    .input(ImportInput)
    .output(StatementPreview)
    .handler(({ context, input }) => context.inWorkspace((tx) => previewImport(tx, input))),

  import: write
    .route({
      method: "POST",
      path: "/ledger/reconciliation/import",
      summary: "Import a bank statement",
    })
    .input(ImportInput)
    .output(z.object({ imported: z.int(), duplicates: z.int() }))
    .handler(({ context, input }) =>
      context.inWorkspace(async (tx) => {
        await lockReconciliation(tx, context.workspaceId);
        const { rows, errors } = await previewImport(tx, input);
        if (errors.length || rows.some((row) => row.errors.length)) {
          throw new ORPCError("BAD_REQUEST", {
            message:
              errors[0] ??
              "Correct the validation errors in the statement preview before importing.",
          });
        }
        const records = rows.flatMap((row) =>
          row.duplicate || !row.postedOn || !row.currency || row.amountMinor === null
            ? []
            : [
                {
                  workspaceId: context.workspaceId,
                  accountId: input.accountId,
                  postedOn: row.postedOn,
                  currency: row.currency,
                  amountMinor: row.amountMinor,
                  description: row.description,
                  reference: row.reference,
                  transactionId: row.transactionId,
                  sourceKey: row.sourceKey,
                },
              ],
        );
        const inserted = records.length
          ? await tx
              .insert(bankStatementRow)
              .values(records)
              .onConflictDoNothing()
              .returning({ id: bankStatementRow.id })
          : [];
        const result = { imported: inserted.length, duplicates: rows.length - inserted.length };
        if (inserted.length) {
          await audit(
            tx,
            context,
            "ledger.statement.imported",
            { type: "ledger_account", id: input.accountId },
            result,
          );
        }
        return result;
      }),
    ),

  list: view
    .route({
      method: "GET",
      path: "/ledger/reconciliation/rows",
      summary: "Bank statement rows and unmatched totals",
    })
    .input(
      DateFilter.extend(Page.shape).extend({
        accountId: z.uuid(),
        currency: Currency.optional(),
        status: z.enum(["all", "unmatched", "matched"]).default("all"),
      }),
    )
    .output(
      z.object({
        rows: z.array(StatementRow),
        total: z.int(),
        unmatchedTotals: z.array(
          z.object({
            currency: Currency,
            count: z.int(),
            inflowMinor: z.string(),
            outflowMinor: z.string(),
            netMinor: z.string(),
          }),
        ),
      }),
    )
    .handler(({ context, input }) =>
      readReconciliation(context, async (tx) => {
        await loadAccount(tx, input.accountId);
        const scope = and(
          eq(bankStatementRow.accountId, input.accountId),
          input.currency ? eq(bankStatementRow.currency, input.currency) : undefined,
          input.from ? gte(bankStatementRow.postedOn, input.from) : undefined,
          input.to ? lte(bankStatementRow.postedOn, input.to) : undefined,
        );
        const unmatched = sql`not exists (select 1 from ${bankStatementMatch} m
        where m.workspace_id = ${bankStatementRow.workspaceId} and m.row_id = ${bankStatementRow.id})`;
        const filter = and(
          scope,
          input.status === "unmatched"
            ? unmatched
            : input.status === "matched"
              ? sql`not (${unmatched})`
              : undefined,
        );
        const rows = await tx
          .select()
          .from(bankStatementRow)
          .where(filter)
          .orderBy(
            desc(bankStatementRow.postedOn),
            desc(bankStatementRow.createdAt),
            asc(bankStatementRow.id),
          )
          .limit(input.limit)
          .offset(input.offset);
        const [{ total }] = await tx
          .select({ total: count() })
          .from(bankStatementRow)
          .where(filter);
        const unmatchedTotals = await tx
          .select({
            currency: bankStatementRow.currency,
            count: count(),
            inflowMinor: sql<string>`coalesce(sum(${bankStatementRow.amountMinor}) filter (where ${bankStatementRow.amountMinor} > 0), 0)::text`,
            outflowMinor: sql<string>`coalesce(-sum(${bankStatementRow.amountMinor}) filter (where ${bankStatementRow.amountMinor} < 0), 0)::text`,
            netMinor: sql<string>`sum(${bankStatementRow.amountMinor})::text`,
          })
          .from(bankStatementRow)
          .where(and(scope, unmatched))
          .groupBy(bankStatementRow.currency)
          .orderBy(asc(bankStatementRow.currency));
        return { rows: await withMatches(tx, rows), total, unmatchedTotals };
      }),
    ),

  candidates: view
    .route({
      method: "GET",
      path: "/ledger/reconciliation/rows/{rowId}/candidates",
      summary: "Journal postings available for a bank statement row",
    })
    .input(
      RowInput.extend(DateFilter.shape)
        .extend(Page.shape)
        .extend({ search: z.string().trim().max(100).optional() }),
    )
    .output(z.object({ rows: z.array(Candidate), total: z.int() }))
    .handler(({ context, input }) =>
      readReconciliation(context, async (tx) => {
        const row = await loadRow(tx, input.rowId);
        const search = input.search
          ? `%${input.search.replaceAll(/[%_\\]/g, String.raw`\$&`)}%`
          : undefined;
        const candidates = tx.$with("candidate").as(
          tx
            .select({
              lineId: sql<string>`${journalLine.id}`.as("line_id"),
              entryId: sql<string>`${journalEntry.id}`.as("entry_id"),
              postedOn: journalEntry.postedOn,
              code: journalEntry.code,
              memo: journalEntry.memo,
              reference: journalEntry.reference,
              amountMinor: journalLine.amountMinor,
              availableMinor: availableMinor(row.id).as("available_minor"),
              locked:
                sql<boolean>`exists (select 1 from ${periodLock} p where p.month = date_trunc('month', ${journalEntry.postedOn})::date)`.as(
                  "locked",
                ),
            })
            .from(journalLine)
            .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
            .where(
              and(
                eq(journalLine.accountId, row.accountId),
                eq(journalLine.currency, row.currency),
                input.from ? gte(journalEntry.postedOn, input.from) : undefined,
                input.to ? lte(journalEntry.postedOn, input.to) : undefined,
                search
                  ? or(
                      ilike(journalEntry.code, search),
                      ilike(journalEntry.memo, search),
                      ilike(journalEntry.payee, search),
                      ilike(journalEntry.reference, search),
                    )
                  : undefined,
              ),
            ),
        );
        const filter = sql`${candidates.availableMinor} <> 0`;
        const rows = await tx
          .with(candidates)
          .select()
          .from(candidates)
          .where(filter)
          .orderBy(
            asc(candidates.locked),
            desc(sql`${candidates.availableMinor} = ${row.amountMinor}`),
            asc(sql`abs(${candidates.postedOn} - ${row.postedOn}::date)`),
            desc(candidates.postedOn),
            asc(candidates.lineId),
          )
          .limit(input.limit)
          .offset(input.offset);
        const [{ total }] = await tx
          .with(candidates)
          .select({ total: count() })
          .from(candidates)
          .where(filter);
        return { rows, total };
      }),
    ),

  match: write
    .route({
      method: "POST",
      path: "/ledger/reconciliation/rows/{rowId}/match",
      summary: "Match or split a bank statement row",
    })
    .input(RowInput.extend({ allocations: z.array(Allocation).min(1).max(100) }))
    .output(StatementRow)
    .handler(({ context, input }) =>
      context.inWorkspace((tx) => setMatches(tx, context, input.rowId, input.allocations)),
    ),

  unmatch: write
    .route({
      method: "POST",
      path: "/ledger/reconciliation/rows/{rowId}/unmatch",
      summary: "Unmatch a bank statement row",
    })
    .input(RowInput)
    .output(StatementRow)
    .handler(({ context, input }) =>
      context.inWorkspace((tx) => setMatches(tx, context, input.rowId, [])),
    ),
};
