// The ledger itself (CONTEXT.md: Ledger, Account, Journal entry, Receipt, Closed month): the
// chart of accounts, manual entries and reversals, receipts, and closing months.
//
// Who may do what (docs/adr/0014-roles-and-permissions.md):
// - ledger.view reads the chart, its balances and every entry; sensitive accounts (partner
//   capital, draws) and their lines only with ledger.view.equity, which row-level security
//   enforces whatever the query.
// - ledger.accounts.manage changes the chart. ledger.post posts and reverses manual entries and
//   attaches receipts. period.close closes a month; period.reopen (owners only) reopens one, with
//   a reason, and the audit log keeps it.
// - An account may require a receipt: an entry posting to it is refused without one.
import type { Transaction } from "@basewyse/db";
import { CHART_TEMPLATES, kindOfPath } from "@basewyse/db/charts";
import type { ChartTemplate } from "@basewyse/db/charts";
import {
  bankStatementMatch,
  entryReceipt,
  journalEntry,
  journalLine,
  ledgerAccount,
  ledgerBalance,
  membership,
  periodEvent,
  periodLock,
  user,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { post, settingsOf, today } from "./ledger.ts";
import {
  assertActiveTeamMember,
  auditMemberMapping,
  memberLiabilityProcedures,
} from "./member-liabilities.ts";
import { audit } from "./parties.ts";
import { monthOf, periodHash } from "./periods.ts";
import { Currency, Day } from "./pipeline.ts";
import { requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import { displayName } from "./work.ts";

const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** File types a receipt may be: what Kryft's ledger accepted, images and PDFs. */
const RECEIPT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
]);
export const ReceiptFile = z
  .file()
  .max(15_000_000, "Receipts are up to 15 MB.")
  .refine((file) => RECEIPT_TYPES.has(file.type), "A receipt is a PDF, JPEG, PNG, WebP or HEIC.");

// ---------------------------------------------------------------------------------------------
// Shapes

const Kind = z.enum(["asset", "liability", "equity", "income", "expense"]);

export const AccountShape = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  path: z.string(),
  kind: Kind,
  sensitive: z.boolean(),
  cash: z.boolean(),
  currency: z.string().nullable(),
  receiptRequired: z.boolean(),
  deductible: z.boolean(),
  description: z.string(),
  archived: z.boolean(),
  company: z.object({ id: z.uuid() }).nullable(),
  memberId: z.uuid().nullable(),
  /** The balance in base, debits positive, as of the day asked for. */
  baseMinor: z.number().int(),
  /** The same balance in each currency it holds. */
  amounts: z.array(z.object({ currency: z.string(), minor: z.number().int() })),
});
export type AccountShape = z.infer<typeof AccountShape>;

export const EntryLine = z.object({
  id: z.uuid(),
  reconciledMinor: z.int().nullable(),
  accountId: z.uuid(),
  account: z.string(),
  path: z.string(),
  currency: z.string(),
  amountMinor: z.number().int(),
  baseMinor: z.number().int(),
});

export const Receipt = z.object({
  id: z.uuid(),
  fileName: z.string(),
  contentType: z.string(),
  size: z.number().int(),
  /** The file is in the store; false for a receipt an import named but did not bring. */
  stored: z.boolean(),
});

export const EntryShape = z.object({
  id: z.uuid(),
  code: z.string().nullable(),
  postedOn: z.string(),
  memo: z.string(),
  payee: z.string(),
  notes: z.string(),
  reference: z.string(),
  source: z.string(),
  invoiceId: z.uuid().nullable(),
  reversesId: z.uuid().nullable(),
  reversedById: z.uuid().nullable(),
  lines: z.array(EntryLine),
  reconciliation: z.enum(["not_applicable", "unmatched", "partial", "matched"]),
  receipts: z.array(Receipt),
  /** It posts to an account that requires a receipt, and has no stored one. */
  missingReceipt: z.boolean(),
  /** Its month is closed. */
  locked: z.boolean(),
  createdBy: z.string(),
  createdAt: z.date(),
});
export type EntryShape = z.infer<typeof EntryShape>;

const PathText = z
  .string()
  .trim()
  .min(3)
  .max(300)
  .transform((value) =>
    value
      .split(":")
      .map((part) => part.replaceAll(/\s+/g, " ").trim())
      .join(":"),
  )
  .refine((value) => /^[^:]+(:[^:]+)+$/.test(value), {
    message: "Write the account as a colon path under its kind, such as Expenses:Hosting.",
  })
  .refine((value) => kindOfPath(value) !== null, {
    message: "Start the path with Assets, Liabilities, Equity, Income or Expenses.",
  });

// ---------------------------------------------------------------------------------------------
// Accounts

/** The chart with each account's balance on `asOf` (month by month, from `ledger_balance`). */
export async function loadAccounts(
  tx: Transaction,
  options: { asOf?: string; includeArchived?: boolean; ids?: Array<string> } = {},
): Promise<Array<AccountShape>> {
  const rows = await tx
    .select()
    .from(ledgerAccount)
    .where(
      and(
        options.includeArchived ? undefined : isNull(ledgerAccount.archivedAt),
        options.ids ? inArray(ledgerAccount.id, options.ids) : undefined,
      ),
    )
    .orderBy(asc(ledgerAccount.path));
  const sums = await tx
    .select({
      accountId: ledgerBalance.accountId,
      currency: ledgerBalance.currency,
      minor: sql<number>`sum(${ledgerBalance.amountMinor})::bigint`.mapWith(Number),
      base: sql<number>`sum(${ledgerBalance.baseMinor})::bigint`.mapWith(Number),
    })
    .from(ledgerBalance)
    .where(options.asOf ? lte(ledgerBalance.month, monthOf(options.asOf)) : undefined)
    .groupBy(ledgerBalance.accountId, ledgerBalance.currency);
  return rows.map((row) => {
    const mine = sums.filter(
      (one) => one.accountId === row.id && (one.minor !== 0 || one.base !== 0),
    );
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      path: row.path,
      kind: row.kind,
      sensitive: row.sensitive,
      cash: row.cash,
      currency: row.currency,
      receiptRequired: row.receiptRequired,
      deductible: row.deductible,
      description: row.description,
      archived: row.archivedAt !== null,
      company: row.companyId ? { id: row.companyId } : null,
      memberId: row.memberId,
      baseMinor: mine.reduce((sum, one) => sum + one.base, 0),
      amounts: mine
        .filter((one) => one.minor !== 0)
        .map((one) => ({ currency: one.currency, minor: one.minor }))
        .sort((a, b) => a.currency.localeCompare(b.currency)),
    };
  });
}

/** Adds a template's accounts the workspace does not have yet, by code or by path. */
export async function seedChart(
  tx: Transaction,
  caller: { workspaceId: string },
  template: ChartTemplate,
) {
  const existing = await tx
    .select({ code: ledgerAccount.code, path: ledgerAccount.path })
    .from(ledgerAccount);
  const codes = new Set(existing.map((one) => one.code));
  const paths = new Set(existing.map((one) => one.path.toLowerCase()));
  const missing = CHART_TEMPLATES[template].accounts.filter(
    (one) => !codes.has(one.code) && !paths.has(one.path.toLowerCase()),
  );
  if (missing.length > 0) {
    await tx
      .insert(ledgerAccount)
      .values(
        missing.map((one) => ({
          workspaceId: caller.workspaceId,
          code: one.code,
          path: one.path,
          name: one.name,
          kind: one.kind,
          cash: one.cash ?? false,
          sensitive: one.sensitive ?? false,
          receiptRequired: one.receiptRequired ?? false,
          deductible: one.deductible ?? true,
          description: one.description ?? "",
        })),
      )
      .onConflictDoNothing();
  }
  return missing.length;
}

// ---------------------------------------------------------------------------------------------
// Entries

/** Entries matching `where`, newest first, with their lines and receipts. */
export async function loadEntries(
  tx: Transaction,
  where: SQL | undefined,
  page: { limit?: number; offset?: number } = {},
): Promise<Array<EntryShape>> {
  const rows = await tx
    .select({
      id: journalEntry.id,
      code: journalEntry.code,
      postedOn: journalEntry.postedOn,
      memo: journalEntry.memo,
      payee: journalEntry.payee,
      notes: journalEntry.notes,
      reference: journalEntry.reference,
      source: journalEntry.source,
      invoiceId: journalEntry.invoiceId,
      reversesId: journalEntry.reversesId,
      createdAt: journalEntry.createdAt,
      byName: user.name,
      byEmail: user.email,
      locked: sql<boolean>`exists (select 1 from ${periodLock} p where p.month = date_trunc('month', ${journalEntry.postedOn})::date)`,
      reversedById: sql<
        string | null
      >`(select r.id from ${journalEntry} r where r.reverses_id = ${journalEntry.id} limit 1)`,
    })
    .from(journalEntry)
    .innerJoin(membership, eq(membership.id, journalEntry.createdById))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(where)
    .orderBy(desc(journalEntry.postedOn), desc(journalEntry.createdAt), desc(journalEntry.id))
    .limit(page.limit ?? 100)
    .offset(page.offset ?? 0);
  if (rows.length === 0) {
    return [];
  }
  const ids = rows.map((one) => one.id);
  const lines = await tx
    .select({
      entryId: journalLine.entryId,
      id: journalLine.id,
      reconciledMinor: sql<number | null>`(
        select case when count(*) > 0 then sum(m.amount_minor)
                    when ${ledgerAccount.cash} then 0 end
        from ${bankStatementMatch} m
        where m.workspace_id = ${journalLine.workspaceId} and m.line_id = ${journalLine.id}
      )`.mapWith(Number),
      accountId: journalLine.accountId,
      account: ledgerAccount.name,
      path: ledgerAccount.path,
      receiptRequired: ledgerAccount.receiptRequired,
      currency: journalLine.currency,
      amountMinor: journalLine.amountMinor,
      baseMinor: journalLine.baseMinor,
    })
    .from(journalLine)
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
    .where(inArray(journalLine.entryId, ids))
    .orderBy(desc(journalLine.amountMinor));
  const receipts = await tx
    .select({
      entryId: entryReceipt.entryId,
      id: entryReceipt.id,
      fileName: entryReceipt.fileName,
      contentType: entryReceipt.contentType,
      size: entryReceipt.size,
      storageKey: entryReceipt.storageKey,
    })
    .from(entryReceipt)
    .where(inArray(entryReceipt.entryId, ids))
    .orderBy(asc(entryReceipt.createdAt));
  return rows.map(({ byName, byEmail, ...row }) => {
    const mine = lines.filter((one) => one.entryId === row.id);
    const files = receipts.filter((one) => one.entryId === row.id);
    const reconcilable = mine.filter((line) => line.reconciledMinor !== null);
    const reconciliation = !reconcilable.length
      ? "not_applicable"
      : reconcilable.every((line) => line.reconciledMinor === line.amountMinor)
        ? "matched"
        : reconcilable.some((line) => line.reconciledMinor !== 0)
          ? "partial"
          : "unmatched";
    return {
      ...row,
      reconciliation,
      locked: Boolean(row.locked),
      createdBy: displayName(byName, byEmail),
      lines: mine.map(({ entryId: _e, receiptRequired: _r, ...line }) => line),
      receipts: files.map(({ entryId: _e, storageKey, ...one }) => ({
        ...one,
        stored: storageKey !== null,
      })),
      missingReceipt:
        mine.some((one) => one.receiptRequired) && !files.some((one) => one.storageKey !== null),
    };
  });
}

/** Stores receipt files for an entry. */
export async function storeReceipts(
  tx: Transaction,
  context: Pick<ApiContext, "files"> & { workspaceId: string; membership: { id: string } },
  entryId: string,
  files: ReadonlyArray<File>,
) {
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const key = newKey(context.workspaceId, "receipts");
    await fileStore(context).put(key, bytes);
    await tx.insert(entryReceipt).values({
      workspaceId: context.workspaceId,
      entryId,
      fileName: file.name || "receipt",
      contentType: file.type || "application/octet-stream",
      size: bytes.length,
      sha256: sha256(bytes),
      storageKey: key,
      uploadedById: context.membership.id,
    });
  }
}

/** An account's own name, the last part of its path, for messages people read. */
export const nameOf = (path: string) => path.split(":").at(-1) ?? path;

/** Accounts a manual entry names: the workspace's, open, and visible to the caller. */
async function postableAccounts(tx: Transaction, ids: Array<string>) {
  const found = await tx
    .select({
      id: ledgerAccount.id,
      receiptRequired: ledgerAccount.receiptRequired,
      archivedAt: ledgerAccount.archivedAt,
      path: ledgerAccount.path,
    })
    .from(ledgerAccount)
    .where(inArray(ledgerAccount.id, ids));
  for (const id of ids) {
    const one = found.find((row) => row.id === id);
    if (!one) {
      throw new ORPCError("BAD_REQUEST", { message: "One of those accounts is not in the chart." });
    }
    if (one.archivedAt) {
      throw new ORPCError("BAD_REQUEST", { message: `${nameOf(one.path)} is archived.` });
    }
  }
  return found;
}

/** Refuses an entry that posts to an account requiring a receipt when it has none. */
export function requireReceipt(
  accounts: Array<{ receiptRequired: boolean; path: string }>,
  receipts: number,
) {
  const needing = accounts.find((one) => one.receiptRequired);
  if (needing && receipts === 0) {
    throw new ORPCError("BAD_REQUEST", {
      message: `${nameOf(needing.path)} needs a receipt: attach the invoice or the bank's confirmation.`,
      data: { receiptRequired: needing.path },
    });
  }
}

const PostLineInput = z.object({
  accountId: z.uuid(),
  currency: Currency,
  /** Minor units: a debit is positive, a credit negative. */
  amountMinor: z
    .number()
    .int()
    .min(-10_000_000_000_000)
    .max(10_000_000_000_000)
    .refine((value) => value !== 0, "A line is never zero."),
  /** The exact amount settled in base, when known (ledger-cli's `@@`). */
  baseMinor: z.number().int().min(-10_000_000_000_000).max(10_000_000_000_000).optional(),
});

const EntryFilter = z.object({
  accountId: z.uuid().optional(),
  from: Day.optional(),
  to: Day.optional(),
  source: z.string().max(20).optional(),
  missingReceipt: z.boolean().optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).max(100_000).default(0),
});

function entryWhere(input: z.infer<typeof EntryFilter>): SQL | undefined {
  const pattern = input.search
    ? `%${input.search.replaceAll(/[%_\\]/g, String.raw`\$&`)}%`
    : undefined;
  return and(
    input.accountId
      ? inArray(
          journalEntry.id,
          sql`(select l.entry_id from ${journalLine} l where l.account_id = ${input.accountId})`,
        )
      : undefined,
    input.from ? gte(journalEntry.postedOn, input.from) : undefined,
    input.to ? lte(journalEntry.postedOn, input.to) : undefined,
    input.source ? eq(journalEntry.source, input.source) : undefined,
    pattern
      ? or(
          ilike(journalEntry.memo, pattern),
          ilike(journalEntry.payee, pattern),
          ilike(journalEntry.code, pattern),
          ilike(journalEntry.reference, pattern),
        )
      : undefined,
    input.missingReceipt
      ? sql`exists (select 1 from ${journalLine} l join ${ledgerAccount} a on a.id = l.account_id
            where l.entry_id = ${journalEntry.id} and a.receipt_required)
          and not exists (select 1 from ${entryReceipt} r where r.entry_id = ${journalEntry.id} and r.storage_key is not null)`
      : undefined,
  );
}

async function entryById(tx: Transaction, id: string) {
  const [entry] = await loadEntries(tx, eq(journalEntry.id, id), { limit: 1 });
  if (!entry) {
    throw new ORPCError("NOT_FOUND", { message: "No such entry in this ledger." });
  }
  return entry;
}

// ---------------------------------------------------------------------------------------------
// Months

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Write the month as YYYY-MM.");

const PeriodShape = z.object({
  month: z.string(),
  closed: z.boolean(),
  sha256: z.string().nullable(),
  /** Closed, and its entries no longer hash to what was kept. Should never happen. */
  changed: z.boolean(),
  closedAt: z.date().nullable(),
  closedBy: z.string().nullable(),
  entries: z.number().int(),
  /** What to settle before closing it. */
  checks: z.object({
    missingReceipts: z.number().int(),
  }),
  history: z.array(
    z.object({
      action: z.string(),
      reason: z.string(),
      by: z.string(),
      at: z.date(),
      sha256: z.string(),
    }),
  ),
});

async function loadPeriods(
  tx: Transaction,
  caller: { workspaceId: string },
  months: Array<string>,
) {
  const locks = await tx
    .select({
      month: periodLock.month,
      sha256: periodLock.sha256,
      closedAt: periodLock.closedAt,
      name: user.name,
      email: user.email,
    })
    .from(periodLock)
    .innerJoin(membership, eq(membership.id, periodLock.closedById))
    .innerJoin(user, eq(user.id, membership.userId));
  const events = await tx
    .select({
      month: periodEvent.month,
      action: periodEvent.action,
      reason: periodEvent.reason,
      sha256: periodEvent.sha256,
      at: periodEvent.createdAt,
      name: user.name,
      email: user.email,
    })
    .from(periodEvent)
    .innerJoin(membership, eq(membership.id, periodEvent.byId))
    .innerJoin(user, eq(user.id, membership.userId))
    .orderBy(asc(periodEvent.createdAt));
  const counts = await tx
    .select({
      month: sql<string>`date_trunc('month', ${journalEntry.postedOn})::date::text`,
      entries: sql<number>`count(*)::int`.mapWith(Number),
      missing:
        sql<number>`count(*) filter (where exists (select 1 from ${journalLine} l join ${ledgerAccount} a on a.id = l.account_id where l.entry_id = journal_entry.id and a.receipt_required) and not exists (select 1 from ${entryReceipt} r where r.entry_id = journal_entry.id and r.storage_key is not null))::int`.mapWith(
          Number,
        ),
    })
    .from(journalEntry)
    .groupBy(sql`1`);
  const result = [];
  for (const month of months) {
    const lock = locks.find((one) => one.month === month);
    const count = counts.find((one) => one.month === month);
    result.push({
      month: month.slice(0, 7),
      closed: Boolean(lock),
      sha256: lock?.sha256 ?? null,
      changed: lock ? (await periodHash(tx, caller, month)) !== lock.sha256 : false,
      closedAt: lock?.closedAt ?? null,
      closedBy: lock ? displayName(lock.name, lock.email) : null,
      entries: count?.entries ?? 0,
      checks: { missingReceipts: count?.missing ?? 0 },
      history: events
        .filter((one) => one.month === month)
        .map((one) => ({
          action: one.action,
          reason: one.reason,
          sha256: one.sha256,
          at: one.at,
          by: displayName(one.name, one.email),
        })),
    });
  }
  return result;
}

/** The months from the first entry (or this one) to this one, newest first. */
async function monthsSoFar(tx: Transaction) {
  const [row] = await tx
    .select({ first: sql<string | null>`min(${journalEntry.postedOn})::text` })
    .from(journalEntry);
  const now = monthOf(await today(tx));
  const start = monthOf(row?.first && row.first < now ? row.first : now);
  const months: Array<string> = [];
  for (const at = new Date(`${now}T00:00:00Z`); at.toISOString().slice(0, 10) >= start;) {
    months.push(at.toISOString().slice(0, 10));
    at.setUTCMonth(at.getUTCMonth() - 1);
  }
  return months.slice(0, 120);
}

// ---------------------------------------------------------------------------------------------
// Procedures

const AccountInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  path: PathText.optional(),
  sensitive: z.boolean().optional(),
  cash: z.boolean().optional(),
  currency: Currency.nullable().optional(),
  receiptRequired: z.boolean().optional(),
  deductible: z.boolean().optional(),
  description: z.string().trim().max(500).optional(),
});

export const ledgerProcedures = {
  accounts: {
    ...memberLiabilityProcedures,
    /** The chart of accounts with balances on `asOf` (today unless given), in base and each currency. */
    list: teamProcedure
      .route({ method: "GET", path: "/ledger/accounts", summary: "The chart of accounts" })
      .input(
        z.object({ asOf: Day.optional(), includeArchived: z.boolean().default(false) }).optional(),
      )
      .output(z.array(AccountShape))
      .handler(({ input, context }) => {
        requireAny(context, ["ledger.view", "ledger.accounts.manage", "ledger.post"]);
        return context.inWorkspace((tx) =>
          loadAccounts(tx, { asOf: input?.asOf, includeArchived: input?.includeArchived }),
        );
      }),

    /** Adds the accounts a chart template has that the workspace does not yet. */
    seed: teamProcedure
      .route({ method: "POST", path: "/ledger/accounts/seed", summary: "Seed the chart" })
      .input(z.object({ template: z.enum(["agency", "agency_pk"]).default("agency") }))
      .output(z.object({ added: z.number().int() }))
      .handler(({ input, context }) => {
        requirePermission(context, "ledger.accounts.manage");
        return context.inWorkspace(async (tx) => {
          await settingsOf(tx, context);
          const added = await seedChart(tx, context, input.template);
          await audit(
            tx,
            context,
            "ledger.chart.seeded",
            { type: "workspace", id: context.workspaceId },
            {
              template: input.template,
              added,
            },
          );
          return { added };
        });
      }),

    /** Adds an account. Its kind is its path's first part; equity is sensitive unless said. */
    create: teamProcedure
      .route({ method: "POST", path: "/ledger/accounts", summary: "Add an account" })
      .input(AccountInput.extend({ path: PathText, memberId: z.uuid().nullable().optional() }))
      .output(AccountShape)
      .handler(({ input, context }) => {
        requirePermission(context, "ledger.accounts.manage");
        return context.inWorkspace(async (tx) => {
          const kind = kindOfPath(input.path) ?? "expense";
          if (input.memberId) {
            if (kind !== "liability" || input.sensitive) {
              throw new ORPCError("BAD_REQUEST", {
                message: "Only a nonsensitive liability account can be mapped to a member.",
              });
            }
            await assertActiveTeamMember(tx, input.memberId);
          }
          const name = input.name ?? input.path.split(":").at(-1) ?? input.path;
          const [taken] = await tx
            .select({ id: ledgerAccount.id })
            .from(ledgerAccount)
            .where(sql`lower(${ledgerAccount.path}) = lower(${input.path})`);
          if (taken) {
            throw new ORPCError("CONFLICT", {
              message: `${nameOf(input.path)} is already in the chart.`,
            });
          }
          const [row] = await tx
            .insert(ledgerAccount)
            .values({
              workspaceId: context.workspaceId,
              code: `custom:${crypto.randomUUID()}`,
              path: input.path,
              name,
              kind,
              memberId: input.memberId ?? null,
              sensitive: input.sensitive ?? kind === "equity",
              cash: input.cash ?? false,
              currency: input.currency ?? null,
              receiptRequired: input.receiptRequired ?? false,
              deductible: input.deductible ?? true,
              description: input.description ?? "",
            })
            .returning({ id: ledgerAccount.id });
          await audit(
            tx,
            context,
            "ledger.account.created",
            { type: "ledger_account", id: row.id },
            {
              path: input.path,
            },
          );
          if (input.memberId) {
            await auditMemberMapping(tx, context, row.id, {
              previousMemberId: null,
              memberId: input.memberId,
              reason: "Mapped when the account was created.",
            });
          }
          const [made] = await loadAccounts(tx, { ids: [row.id], includeArchived: true });
          return made;
        });
      }),

    /**
     * Renames, moves or changes an account's settings, or archives it (closed to new postings).
     * Its kind never changes: its lines were posted as that kind.
     */
    update: teamProcedure
      .route({ method: "POST", path: "/ledger/accounts/{id}", summary: "Change an account" })
      .input(AccountInput.extend({ id: z.uuid(), archived: z.boolean().optional() }))
      .output(AccountShape)
      .handler(({ input, context }) => {
        requirePermission(context, "ledger.accounts.manage");
        return context.inWorkspace(async (tx) => {
          const [row] = await tx.select().from(ledgerAccount).where(eq(ledgerAccount.id, input.id));
          if (!row) {
            throw new ORPCError("NOT_FOUND", { message: "No such account." });
          }
          if (input.path && kindOfPath(input.path) !== row.kind) {
            throw new ORPCError("BAD_REQUEST", {
              message: `It is ${row.kind === "asset" || row.kind === "income" ? "an" : "a"} ${row.kind} account: keep it under the same kind.`,
            });
          }
          const { id, archived, ...changes } = input;
          const archivedAt =
            archived === undefined
              ? row.archivedAt
              : archived
                ? (row.archivedAt ?? new Date())
                : null;
          await tx
            .update(ledgerAccount)
            .set({ ...changes, archivedAt })
            .where(eq(ledgerAccount.id, id));
          await audit(
            tx,
            context,
            "ledger.account.changed",
            { type: "ledger_account", id },
            {
              ...Object.fromEntries(
                Object.entries(changes).map(([key, value]) => [
                  key,
                  value === undefined ? null : value,
                ]),
              ),
              archived: archived ?? null,
            },
          );
          const [made] = await loadAccounts(tx, { ids: [id], includeArchived: true });
          return made;
        });
      }),
  },

  entries: {
    /**
     * Journal entries, newest first: by account, period, source, text, or those missing a
     * receipt. Fifty a page unless asked, at most 200; `offset` takes the next page.
     */
    list: teamProcedure
      .route({ method: "GET", path: "/ledger/entries", summary: "Journal entries" })
      .input(EntryFilter.optional())
      .output(z.array(EntryShape))
      .handler(({ input, context }) => {
        requirePermission(context, "ledger.view");
        const filter = EntryFilter.parse(input ?? {});
        return context.inWorkspace((tx) =>
          loadEntries(tx, entryWhere(filter), { limit: filter.limit, offset: filter.offset }),
        );
      }),

    get: teamProcedure
      .route({ method: "GET", path: "/ledger/entries/{id}", summary: "A journal entry" })
      .input(z.object({ id: z.uuid() }))
      .output(EntryShape)
      .handler(({ input, context }) => {
        requirePermission(context, "ledger.view");
        return context.inWorkspace((tx) => entryById(tx, input.id));
      }),
  },

  /**
   * Posts a manual entry: lines with debits positive and credits negative, each in its own
   * currency, optionally with its exact value in base. It must balance in base (one line in a
   * foreign currency without a value takes what the others leave). Receipts go with it, and an
   * account that requires one refuses the entry without.
   */
  post: teamProcedure
    .route({ method: "POST", path: "/ledger/entries", summary: "Post a journal entry" })
    .input(
      z.object({
        postedOn: Day,
        memo: z.string().trim().min(1).max(300),
        payee: z.string().trim().max(200).default(""),
        notes: z.string().trim().max(5000).default(""),
        reference: z.string().trim().max(200).default(""),
        lines: z.array(PostLineInput).min(2).max(100),
        receipts: z.array(ReceiptFile).max(10).default([]),
      }),
    )
    .output(EntryShape)
    .handler(({ input, context }) => {
      requirePermission(context, "ledger.post");
      return context.inWorkspace(async (tx) => {
        const accounts = await postableAccounts(tx, [
          ...new Set(input.lines.map((one) => one.accountId)),
        ]);
        requireReceipt(accounts, input.receipts.length);
        const id = await post(tx, context, {
          postedOn: input.postedOn,
          memo: input.memo,
          payee: input.payee,
          notes: input.notes,
          reference: input.reference,
          source: "manual",
          lines: input.lines,
        });
        await storeReceipts(tx, context, id, input.receipts);
        return entryById(tx, id);
      });
    }),

  /**
   * Reverses an entry with a new one that undoes every line exactly, pointing back at it. An
   * entry is reversed at most once. An invoice's or payment's own entries are changed by voiding
   * the invoice instead.
   */
  reverse: teamProcedure
    .route({ method: "POST", path: "/ledger/entries/{id}/reverse", summary: "Reverse an entry" })
    .input(
      z.object({
        id: z.uuid(),
        reason: z.string().trim().min(1).max(300),
        postedOn: Day.optional(),
      }),
    )
    .output(EntryShape)
    .handler(({ input, context }) => {
      requirePermission(context, "ledger.post");
      return context.inWorkspace(async (tx) => {
        const entry = await entryById(tx, input.id);
        if (entry.reversedById) {
          throw new ORPCError("CONFLICT", { message: "This entry was already reversed." });
        }
        if (entry.reversesId) {
          throw new ORPCError("CONFLICT", {
            message: "This entry is itself a reversal. Post the original again instead.",
          });
        }
        if (entry.invoiceId) {
          throw new ORPCError("CONFLICT", {
            message: "This entry belongs to an invoice: void the invoice instead.",
          });
        }
        const id = await post(tx, context, {
          postedOn: input.postedOn ?? (await today(tx)),
          memo: `Reversal of ${entry.code ?? "an entry"}: ${input.reason}`,
          payee: entry.payee,
          source: "reversal",
          reversesId: entry.id,
          lines: entry.lines.map((line) => ({
            accountId: line.accountId,
            currency: line.currency,
            amountMinor: -line.amountMinor,
            baseMinor: -line.baseMinor,
          })),
        });
        return entryById(tx, id);
      });
    }),

  receipts: {
    /** Attaches receipts to an entry while its month is open. */
    add: teamProcedure
      .route({ method: "POST", path: "/ledger/entries/{id}/receipts", summary: "Attach receipts" })
      .input(z.object({ id: z.uuid(), files: z.array(ReceiptFile).min(1).max(10) }))
      .output(EntryShape)
      .handler(({ input, context }) => {
        requireAny(context, ["ledger.post", "expense.pay", "vendor_bill.manage"]);
        return context.inWorkspace(async (tx) => {
          const entry = await entryById(tx, input.id);
          if (entry.locked) {
            throw new ORPCError("CONFLICT", { message: "Its month is closed: reopen it first." });
          }
          await storeReceipts(tx, context, entry.id, input.files);
          return entryById(tx, entry.id);
        });
      }),

    /** A receipt's file, checked against its hash. */
    get: teamProcedure
      .route({ method: "GET", path: "/ledger/receipts/{id}", summary: "A receipt's file" })
      .input(z.object({ id: z.uuid() }))
      .output(z.file())
      .handler(async ({ input, context }) => {
        requireAny(context, ["ledger.view", "expense.view.all"]);
        const row = await context.inWorkspace(async (tx) => {
          const [found] = await tx.select().from(entryReceipt).where(eq(entryReceipt.id, input.id));
          return found;
        });
        if (!row?.storageKey || !row.sha256) {
          throw new ORPCError("NOT_FOUND", { message: "That receipt's file is not here." });
        }
        const bytes = await fileStore(context).get(row.storageKey);
        if (!bytes || sha256(bytes) !== row.sha256) {
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "The stored file does not match its hash, so it is not handed out.",
          });
        }
        return new File([new Uint8Array(bytes)], row.fileName, { type: row.contentType });
      }),

    /** Removes a receipt while the entry's month is open. */
    remove: teamProcedure
      .route({ method: "POST", path: "/ledger/receipts/{id}/remove", summary: "Remove a receipt" })
      .input(z.object({ id: z.uuid() }))
      .output(z.object({ id: z.uuid() }))
      .handler(({ input, context }) => {
        requirePermission(context, "ledger.post");
        return context.inWorkspace(async (tx) => {
          const [gone] = await tx
            .delete(entryReceipt)
            .where(eq(entryReceipt.id, input.id))
            .returning({ id: entryReceipt.id, entryId: entryReceipt.entryId });
          if (!gone) {
            throw new ORPCError("NOT_FOUND", { message: "No such receipt." });
          }
          await audit(tx, context, "ledger.receipt.removed", {
            type: "journal_entry",
            id: gone.entryId,
          });
          return { id: gone.id };
        });
      }),
  },
};

export const periodProcedures = {
  /**
   * The months from the first entry to this one, newest first: closed or open, the hash kept
   * when closed and whether the entries still match it, what to settle before closing, and
   * every close and reopen.
   */
  list: teamProcedure
    .route({ method: "GET", path: "/periods", summary: "Months of the ledger" })
    .output(z.array(PeriodShape))
    .handler(({ context }) => {
      requireAny(context, ["ledger.view", "period.close"]);
      return context.inWorkspace(async (tx) => loadPeriods(tx, context, await monthsSoFar(tx)));
    }),

  /**
   * Closes a month that has ended: nothing more may be posted dated in it, and its entries' hash
   * is kept.
   */
  close: teamProcedure
    .route({ method: "POST", path: "/periods/{month}/close", summary: "Close a month" })
    .input(z.object({ month: Month }))
    .output(PeriodShape)
    .handler(({ input, context }) => {
      requirePermission(context, "period.close");
      const month = `${input.month}-01`;
      return context.inWorkspace(async (tx) => {
        if (month >= monthOf(await today(tx))) {
          throw new ORPCError("BAD_REQUEST", { message: "Only a month that has ended can close." });
        }
        // One close at a time per workspace, so two closes cannot race.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`period:${context.workspaceId}`}))`,
        );
        const [already] = await tx
          .select({ month: periodLock.month })
          .from(periodLock)
          .where(eq(periodLock.month, month));
        if (already) {
          throw new ORPCError("CONFLICT", { message: `${input.month} is already closed.` });
        }
        const hash = await periodHash(tx, context, month);
        await tx.insert(periodLock).values({
          workspaceId: context.workspaceId,
          month,
          sha256: hash,
          closedById: context.membership.id,
        });
        await tx.insert(periodEvent).values({
          workspaceId: context.workspaceId,
          month,
          action: "close",
          sha256: hash,
          byId: context.membership.id,
        });
        await audit(
          tx,
          context,
          "period.closed",
          { type: "workspace", id: context.workspaceId },
          {
            month: input.month,
            sha256: hash,
          },
        );
        const [period] = await loadPeriods(tx, context, [month]);
        return period;
      });
    }),

  /** Reopens a closed month, with a reason, kept with the hash it had. Owners only. */
  reopen: teamProcedure
    .route({ method: "POST", path: "/periods/{month}/reopen", summary: "Reopen a month" })
    .input(z.object({ month: Month, reason: z.string().trim().min(3).max(500) }))
    .output(PeriodShape)
    .handler(({ input, context }) => {
      requirePermission(context, "period.reopen");
      const month = `${input.month}-01`;
      return context.inWorkspace(async (tx) => {
        const [gone] = await tx
          .delete(periodLock)
          .where(eq(periodLock.month, month))
          .returning({ sha256: periodLock.sha256 });
        if (!gone) {
          throw new ORPCError("CONFLICT", { message: `${input.month} is not closed.` });
        }
        await tx.insert(periodEvent).values({
          workspaceId: context.workspaceId,
          month,
          action: "reopen",
          sha256: gone.sha256,
          reason: input.reason,
          byId: context.membership.id,
        });
        await audit(
          tx,
          context,
          "period.reopened",
          { type: "workspace", id: context.workspaceId },
          {
            month: input.month,
            reason: input.reason,
          },
        );
        const [period] = await loadPeriods(tx, context, [month]);
        return period;
      });
    }),
};
