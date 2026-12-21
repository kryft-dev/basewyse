// Expenses, vendor bills and subscriptions (CONTEXT.md: Expense, Paid by, Vendor bill,
// Subscription).
//
// Who may do what (docs/adr/0014-roles-and-permissions.md):
// - expense.submit.own claims an expense, with its receipt. expense.view.own sees one's own
//   claims (and those one paid), .project those of one's projects, .all every one.
// - expense.approve approves or rejects a claim, never one's own (`refuseOwnClaim`): approving
//   posts it to the ledger. If a member paid it themselves, the workspace then owes them
//   (`Liabilities:Due to:<them>`) until expense.pay reimburses it.
// - vendor_bill.manage records vendors' bills (owed to the vendor until paid) and keeps the list
//   of subscriptions.
//
// Approving and paying post as the server's own work once the permission is checked: whoever
// approves need not read the whole ledger to post one claim to it.
import type { Transaction } from "@basewyse/db";
import { proportion } from "@basewyse/db/currencies";
import {
  company,
  entryReceipt,
  expense,
  expenseLine,
  journalLine,
  ledgerAccount,
  membership,
  project,
  subscription,
  user,
  vendorBill,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";

import { ReceiptFile } from "./books.ts";
import type { ApiContext } from "./context.ts";
import { accountFor, post, settingsOf, today } from "./ledger.ts";
import { Currency, Day, ValueMinor } from "./pipeline.ts";
import { refuseOwnClaim, requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import { cashLimitWarning, taxPackFor } from "./tax.ts";
import type { Caller } from "./work.ts";
import { displayName } from "./work.ts";

const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export const EXPENSE_STATES = ["submitted", "approved", "reimbursed", "paid", "rejected"] as const;

const expenseState = (status: string) =>
  EXPENSE_STATES.find((one) => one === status) ?? "submitted";

export const ExpenseShape = z.object({
  id: z.uuid(),
  status: z.enum(EXPENSE_STATES),
  spentOn: z.string(),
  vendor: z.string(),
  description: z.string(),
  currency: z.string(),
  totalMinor: z.number().int(),
  baseMinor: z.number().int().nullable(),
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  account: z.object({ id: z.uuid(), path: z.string() }).nullable(),
  submittedBy: z.object({ id: z.uuid(), name: z.string() }),
  /** Who paid: a member, owed it back until reimbursed, or one of the workspace's accounts. */
  paidBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  paidFrom: z.object({ id: z.uuid(), path: z.string() }).nullable(),
  receipt: z.object({ name: z.string(), type: z.string() }).nullable(),
  approvedBy: z.string().nullable(),
  approvedAt: z.date().nullable(),
  rejectedReason: z.string().nullable(),
  entryId: z.uuid().nullable(),
  reimbursedAt: z.date().nullable(),
  /** Paid in cash above the country pack's limit (not tax advice). */
  warning: z.string().nullable(),
  createdAt: z.date(),
});
export type ExpenseShape = z.infer<typeof ExpenseShape>;

const PaidBy = z.union([
  /** A member paid it themselves: the workspace will owe them. Only one's own claim by default. */
  z.object({ memberId: z.uuid() }),
  /** One of the workspace's own bank, cash or card accounts. */
  z.object({ accountId: z.uuid() }),
]);

/** Stores an uploaded receipt and says where it is. */
async function keepReceipt(context: Pick<ApiContext, "files"> & Caller, file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const key = newKey(context.workspaceId, "receipts");
  await fileStore(context).put(key, bytes);
  return {
    receiptName: file.name || "receipt",
    receiptType: file.type || "application/octet-stream",
    receiptSha256: sha256(bytes),
    receiptKey: key,
    size: bytes.length,
  };
}

/** Claims matching `where`, newest first. */
export async function loadExpenses(tx: Transaction, where?: ReturnType<typeof eq>) {
  const accountPath = sql<
    string | null
  >`(select a.path from ${ledgerAccount} a where a.id = ${expense.accountId})`;
  const fromPath = sql<
    string | null
  >`(select a.path from ${ledgerAccount} a where a.id = ${expense.paidFromAccountId})`;
  const payer = sql<
    string | null
  >`(select coalesce(nullif(u.name, ''), u.email) from ${membership} m join ${user} u on u.id = m.user_id where m.id = ${expense.paidByMemberId})`;
  const approver = sql<
    string | null
  >`(select coalesce(nullif(u.name, ''), u.email) from ${membership} m join ${user} u on u.id = m.user_id where m.id = ${expense.approvedById})`;
  const rows = await tx
    .select({
      row: expense,
      projectName: project.name,
      byName: user.name,
      byEmail: user.email,
      accountPath,
      fromPath,
      payer,
      approver,
    })
    .from(expense)
    .innerJoin(membership, eq(membership.id, expense.submittedById))
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(project, eq(project.id, expense.projectId))
    .where(where)
    .orderBy(desc(expense.spentOn), desc(expense.createdAt))
    .limit(500);
  const pack = await taxPackFor(tx);
  return rows.map(({ row, projectName, byName, byEmail, ...more }): ExpenseShape => ({
    id: row.id,
    status: expenseState(row.status),
    spentOn: row.spentOn,
    vendor: row.vendor,
    description: row.description,
    currency: row.currency,
    totalMinor: row.totalMinor,
    baseMinor: row.baseMinor,
    project: row.projectId && projectName ? { id: row.projectId, name: projectName } : null,
    account:
      row.accountId && more.accountPath ? { id: row.accountId, path: more.accountPath } : null,
    submittedBy: { id: row.submittedById, name: displayName(byName, byEmail) },
    paidBy: row.paidByMemberId ? { id: row.paidByMemberId, name: more.payer ?? "Someone" } : null,
    paidFrom:
      row.paidFromAccountId && more.fromPath
        ? { id: row.paidFromAccountId, path: more.fromPath }
        : null,
    receipt: row.receiptKey
      ? { name: row.receiptName ?? "receipt", type: row.receiptType ?? "" }
      : null,
    approvedBy: more.approver,
    approvedAt: row.approvedAt,
    rejectedReason: row.rejectedReason,
    entryId: row.entryId,
    reimbursedAt: row.reimbursedAt,
    warning: cashLimitWarning(pack, {
      cash: (more.fromPath ?? "").toLowerCase().includes("cash"),
      currency: row.currency,
      amountMinor: row.totalMinor,
    }),
    createdAt: row.createdAt,
  }));
}

async function oneExpense(tx: Transaction, id: string) {
  const [found] = await loadExpenses(tx, eq(expense.id, id));
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such expense." });
  }
  return found;
}

/** A name for a member, as the ledger's account for what is owed to them says it. */
async function memberName(tx: Transaction, membershipId: string) {
  const [row] = await tx
    .select({ name: user.name, email: user.email })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(membership.id, membershipId));
  if (!row) {
    throw new ORPCError("BAD_REQUEST", { message: "No such member." });
  }
  return displayName(row.name, row.email);
}

/**
 * What an entry left owed: its credit on a liability (to a vendor, or to the member who paid),
 * with the base value it was booked at. Settling it later debits exactly that.
 */
async function owedOf(tx: Transaction, entryId: string, memberId?: string) {
  const rows = await tx
    .select({
      accountId: journalLine.accountId,
      amountMinor: journalLine.amountMinor,
      baseMinor: journalLine.baseMinor,
      memberId: ledgerAccount.memberId,
    })
    .from(journalLine)
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
    .where(and(eq(journalLine.entryId, entryId), eq(ledgerAccount.kind, "liability")));
  const found = rows.find(
    (one) => one.amountMinor < 0 && (memberId === undefined || one.memberId === memberId),
  );
  if (!found) {
    throw new ORPCError("CONFLICT", { message: "Nothing is owed on this any more." });
  }
  return { accountId: found.accountId, baseMinor: -found.baseMinor };
}

/** Splits an exact base amount over lines in proportion; the last takes what rounding leaves. */
export function splitBase(total: number, amounts: Array<number>, base: number) {
  let left = base;
  return amounts.map((amount, index) => {
    if (index === amounts.length - 1) {
      return left;
    }
    const share = proportion(base, amount, total);
    left -= share;
    return share;
  });
}

const LineInput = z.object({
  accountId: z.uuid(),
  amountMinor: ValueMinor.refine((value) => value > 0, "A line is more than zero."),
  taxCode: z.string().trim().max(40).optional(),
});

/** Work the server does once the caller's permission is checked: sees the whole workspace. */
const asServer = <T>(context: ApiContext & Caller, fn: (tx: Transaction) => Promise<T>) =>
  context.database.withWorkspace(context.workspaceId, fn, { membershipId: context.membership.id });

export const expenseProcedures = {
  /** Claims the caller may see, newest first: `status` filters, `mine` keeps only their own. */
  list: teamProcedure
    .route({ method: "GET", path: "/expenses", summary: "Expenses" })
    .input(
      z
        .object({ status: z.enum(EXPENSE_STATES).optional(), mine: z.boolean().optional() })
        .optional(),
    )
    .output(z.array(ExpenseShape))
    .handler(({ input, context }) => {
      requireAny(context, ["expense.view.own", "expense.submit.own", "ledger.view"]);
      return context.inWorkspace((tx) =>
        loadExpenses(
          tx,
          and(
            input?.status ? eq(expense.status, input.status) : undefined,
            input?.mine ? eq(expense.submittedById, context.membership.id) : undefined,
          ),
        ),
      );
    }),

  get: teamProcedure
    .route({ method: "GET", path: "/expenses/{id}", summary: "An expense" })
    .input(z.object({ id: z.uuid() }))
    .output(ExpenseShape)
    .handler(({ input, context }) => {
      requireAny(context, ["expense.view.own", "expense.submit.own", "ledger.view"]);
      return context.inWorkspace((tx) => oneExpense(tx, input.id));
    }),

  /**
   * Claims an expense, with its receipt. `paidBy` is the caller's own money unless it names one of
   * the workspace's accounts; claiming for another member's money needs expense.approve.
   */
  submit: teamProcedure
    .route({ method: "POST", path: "/expenses", summary: "Claim an expense" })
    .input(
      z.object({
        spentOn: Day,
        vendor: z.string().trim().min(1).max(200),
        description: z.string().trim().max(2000).default(""),
        currency: Currency,
        totalMinor: ValueMinor.refine((value) => value > 0, "An expense is more than zero."),
        /** What it cost in base exactly, as the card or bank settled it. */
        baseMinor: ValueMinor.optional(),
        projectId: z.uuid().nullable().optional(),
        accountId: z.uuid().nullable().optional(),
        paidBy: PaidBy.optional(),
        receipt: ReceiptFile,
      }),
    )
    .output(ExpenseShape)
    .handler(async ({ input, context }) => {
      requirePermission(context, "expense.submit.own");
      const paidBy = input.paidBy ?? { memberId: context.membership.id };
      if ("memberId" in paidBy && paidBy.memberId !== context.membership.id) {
        requirePermission(context, "expense.approve");
      }
      const kept = await keepReceipt(context, input.receipt);
      return context.inWorkspace(async (tx) => {
        if ("accountId" in paidBy) {
          const [from] = await tx
            .select({ kind: ledgerAccount.kind, cash: ledgerAccount.cash })
            .from(ledgerAccount)
            .where(eq(ledgerAccount.id, paidBy.accountId));
          if (!from || !from.cash) {
            throw new ORPCError("BAD_REQUEST", {
              message: "Paid from one of the workspace's bank, cash or card accounts.",
            });
          }
        }
        const [row] = await tx
          .insert(expense)
          .values({
            workspaceId: context.workspaceId,
            submittedById: context.membership.id,
            spentOn: input.spentOn,
            vendor: input.vendor,
            description: input.description,
            currency: input.currency,
            totalMinor: input.totalMinor,
            baseMinor: input.baseMinor ?? null,
            projectId: input.projectId ?? null,
            accountId: input.accountId ?? null,
            paidByMemberId: "memberId" in paidBy ? paidBy.memberId : null,
            paidFromAccountId: "accountId" in paidBy ? paidBy.accountId : null,
            receiptName: kept.receiptName,
            receiptType: kept.receiptType,
            receiptSha256: kept.receiptSha256,
            receiptKey: kept.receiptKey,
          })
          .returning({ id: expense.id });
        return oneExpense(tx, row.id);
      });
    }),

  /**
   * Approves a claim and posts it, on the day it was spent: debit the expense (split into `lines`
   * if given, such as the cost and the tax on it; otherwise all to `accountId` or the claim's
   * account), credit whoever paid. Never one's own claim, nor one paid with one's own money.
   */
  approve: teamProcedure
    .route({ method: "POST", path: "/expenses/{id}/approve", summary: "Approve an expense" })
    .input(
      z.object({
        id: z.uuid(),
        accountId: z.uuid().optional(),
        lines: z.array(LineInput).min(1).max(20).optional(),
      }),
    )
    .output(ExpenseShape)
    .handler(async ({ input, context }) => {
      requirePermission(context, "expense.approve");
      await asServer(context, async (tx) => {
        const [row] = await tx.select().from(expense).where(eq(expense.id, input.id)).for("update");
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such expense." });
        }
        refuseOwnClaim(context, row.submittedById);
        if (row.paidByMemberId) {
          refuseOwnClaim(context, row.paidByMemberId);
        }
        if (row.status !== "submitted") {
          throw new ORPCError("CONFLICT", { message: "This claim was already decided." });
        }
        const accountId =
          input.accountId ?? row.accountId ?? (await accountFor(tx, context, "expenses"));
        const lines = input.lines ?? [{ accountId, amountMinor: row.totalMinor }];
        const sum = lines.reduce((total, one) => total + one.amountMinor, 0);
        if (sum !== row.totalMinor) {
          throw new ORPCError("BAD_REQUEST", {
            message: "The lines must add up to what was claimed.",
          });
        }
        const accounts = await tx
          .select({
            id: ledgerAccount.id,
            kind: ledgerAccount.kind,
            archivedAt: ledgerAccount.archivedAt,
          })
          .from(ledgerAccount)
          .where(
            inArray(
              ledgerAccount.id,
              lines.map((one) => one.accountId),
            ),
          );
        if (
          lines.some((one) => {
            const found = accounts.find((account) => account.id === one.accountId);
            return !found || found.archivedAt || !["expense", "asset"].includes(found.kind);
          })
        ) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Post an expense to open expense accounts (or an asset, such as advance tax).",
          });
        }
        const credit = row.paidFromAccountId
          ? row.paidFromAccountId
          : await accountFor(tx, context, "due_to", {
              member: {
                id: row.paidByMemberId ?? "",
                name: await memberName(tx, row.paidByMemberId ?? ""),
              },
            });
        const bases =
          row.baseMinor === null
            ? lines.map(() => undefined)
            : splitBase(
                row.totalMinor,
                lines.map((one) => one.amountMinor),
                row.baseMinor,
              );
        const entryId = await post(tx, context, {
          postedOn: row.spentOn,
          memo: `${row.vendor}${row.description ? `: ${row.description}` : ""}`,
          payee: row.vendor,
          source: "expense",
          lines: [
            ...lines.map((one, index) => ({
              accountId: one.accountId,
              currency: row.currency,
              amountMinor: one.amountMinor,
              baseMinor: bases[index],
            })),
            {
              accountId: credit,
              currency: row.currency,
              amountMinor: -row.totalMinor,
              baseMinor: row.baseMinor === null ? undefined : -row.baseMinor,
            },
          ],
        });
        await tx.insert(expenseLine).values(
          lines.map((one, position) => ({
            workspaceId: context.workspaceId,
            expenseId: row.id,
            position,
            accountId: one.accountId,
            amountMinor: one.amountMinor,
            taxCode: one.taxCode ?? null,
          })),
        );
        if (row.receiptKey && row.receiptSha256) {
          await tx.insert(entryReceipt).values({
            workspaceId: context.workspaceId,
            entryId,
            fileName: row.receiptName ?? "receipt",
            contentType: row.receiptType ?? "application/octet-stream",
            sha256: row.receiptSha256,
            storageKey: row.receiptKey,
            uploadedById: row.submittedById,
          });
        }
        await tx
          .update(expense)
          .set({
            status: row.paidFromAccountId ? "paid" : "approved",
            accountId: lines[0].accountId,
            approvedById: context.membership.id,
            approvedAt: new Date(),
            entryId,
          })
          .where(eq(expense.id, row.id));
      });
      return context.inWorkspace((tx) => oneExpense(tx, input.id));
    }),

  /** Turns a claim down, with a reason. Never one's own. */
  reject: teamProcedure
    .route({ method: "POST", path: "/expenses/{id}/reject", summary: "Reject an expense" })
    .input(z.object({ id: z.uuid(), reason: z.string().trim().min(1).max(500) }))
    .output(ExpenseShape)
    .handler(async ({ input, context }) => {
      requirePermission(context, "expense.approve");
      await asServer(context, async (tx) => {
        const [row] = await tx.select().from(expense).where(eq(expense.id, input.id)).for("update");
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such expense." });
        }
        refuseOwnClaim(context, row.submittedById);
        if (row.status !== "submitted") {
          throw new ORPCError("CONFLICT", { message: "This claim was already decided." });
        }
        await tx
          .update(expense)
          .set({
            status: "rejected",
            rejectedReason: input.reason,
            approvedById: context.membership.id,
            approvedAt: new Date(),
          })
          .where(eq(expense.id, row.id));
      });
      return context.inWorkspace((tx) => oneExpense(tx, input.id));
    }),

  /**
   * Reimburses a member for an approved claim they paid themselves: debit what is owed to them
   * at the value it was booked at, credit the bank (or `accountId`) the same in base.
   */
  reimburse: teamProcedure
    .route({ method: "POST", path: "/expenses/{id}/reimburse", summary: "Reimburse an expense" })
    .input(z.object({ id: z.uuid(), accountId: z.uuid().optional(), on: Day.optional() }))
    .output(ExpenseShape)
    .handler(async ({ input, context }) => {
      requirePermission(context, "expense.pay");
      await asServer(context, async (tx) => {
        const [row] = await tx.select().from(expense).where(eq(expense.id, input.id)).for("update");
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such expense." });
        }
        if (row.status !== "approved" || !row.paidByMemberId || !row.entryId) {
          throw new ORPCError("CONFLICT", {
            message: "Only an approved claim a member paid themselves is reimbursed.",
          });
        }
        const settings = await settingsOf(tx, context);
        const owed = await owedOf(tx, row.entryId, row.paidByMemberId);
        const bank = input.accountId ?? (await accountFor(tx, context, "bank"));
        const entryId = await post(tx, context, {
          postedOn: input.on ?? (await today(tx)),
          memo: `Reimbursed: ${row.vendor}`,
          payee: await memberName(tx, row.paidByMemberId),
          source: "payout",
          lines: [
            {
              accountId: owed.accountId,
              currency: row.currency,
              amountMinor: row.totalMinor,
              baseMinor: owed.baseMinor,
            },
            {
              accountId: bank,
              currency: settings.baseCurrency,
              amountMinor: -owed.baseMinor,
              baseMinor: -owed.baseMinor,
            },
          ],
        });
        await tx
          .update(expense)
          .set({ status: "reimbursed", reimbursedEntryId: entryId, reimbursedAt: new Date() })
          .where(eq(expense.id, row.id));
      });
      return context.inWorkspace((tx) => oneExpense(tx, input.id));
    }),

  /** A claim's receipt, checked against its hash. */
  receipt: teamProcedure
    .route({ method: "GET", path: "/expenses/{id}/receipt", summary: "An expense's receipt" })
    .input(z.object({ id: z.uuid() }))
    .output(z.file())
    .handler(async ({ input, context }) => {
      requireAny(context, ["expense.view.own", "expense.submit.own", "ledger.view"]);
      const row = await context.inWorkspace(async (tx) => {
        const [found] = await tx.select().from(expense).where(eq(expense.id, input.id));
        return found;
      });
      if (!row?.receiptKey) {
        throw new ORPCError("NOT_FOUND", { message: "No such receipt." });
      }
      const bytes = await fileStore(context).get(row.receiptKey);
      if (!bytes || sha256(bytes) !== row.receiptSha256) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "The stored file does not match its hash, so it is not handed out.",
        });
      }
      return new File([new Uint8Array(bytes)], row.receiptName ?? "receipt", {
        type: row.receiptType ?? "application/octet-stream",
      });
    }),
};

// ---------------------------------------------------------------------------------------------
// Vendor bills

export const BillShape = z.object({
  id: z.uuid(),
  vendor: z.string(),
  vendorCompanyId: z.uuid().nullable(),
  number: z.string(),
  issuedOn: z.string(),
  dueOn: z.string(),
  currency: z.string(),
  totalMinor: z.number().int(),
  account: z.string(),
  description: z.string(),
  status: z.enum(["open", "paid"]),
  overdue: z.boolean(),
  paidOn: z.string().nullable(),
  withheldMinor: z.number().int(),
  hasReceipt: z.boolean(),
});

async function loadBills(tx: Transaction, where?: ReturnType<typeof eq>) {
  const rows = await tx
    .select({ row: vendorBill, account: ledgerAccount.path, now: sql<string>`current_date::text` })
    .from(vendorBill)
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, vendorBill.accountId))
    .where(where)
    .orderBy(asc(vendorBill.status), asc(vendorBill.dueOn))
    .limit(500);
  return rows.map(({ row, account, now }) => ({
    id: row.id,
    vendor: row.vendor,
    vendorCompanyId: row.vendorCompanyId,
    number: row.number,
    issuedOn: row.issuedOn,
    dueOn: row.dueOn,
    currency: row.currency,
    totalMinor: row.totalMinor,
    account,
    description: row.description,
    status: row.status === "paid" ? ("paid" as const) : ("open" as const),
    overdue: row.status === "open" && row.dueOn < now,
    paidOn: row.paidOn,
    withheldMinor: row.withheldMinor,
    hasReceipt: row.receiptKey !== null,
  }));
}

export const billProcedures = {
  /** Vendors' bills: open ones first, soonest due first. */
  list: teamProcedure
    .route({ method: "GET", path: "/bills", summary: "Vendor bills" })
    .output(z.array(BillShape))
    .handler(({ context }) => {
      requireAny(context, ["vendor_bill.manage", "expense.view.all", "ledger.view"]);
      return context.inWorkspace((tx) => loadBills(tx));
    }),

  /** Records a vendor's bill: debit the expense, credit what is owed to the vendor. */
  create: teamProcedure
    .route({ method: "POST", path: "/bills", summary: "Record a vendor bill" })
    .input(
      z.object({
        vendor: z.string().trim().min(1).max(200),
        vendorCompanyId: z.uuid().nullable().optional(),
        number: z.string().trim().max(80).default(""),
        issuedOn: Day,
        dueOn: Day,
        currency: Currency,
        totalMinor: ValueMinor.refine((value) => value > 0, "A bill is more than zero."),
        accountId: z.uuid(),
        description: z.string().trim().max(2000).default(""),
        receipt: ReceiptFile.optional(),
      }),
    )
    .output(BillShape)
    .handler(async ({ input, context }) => {
      requirePermission(context, "vendor_bill.manage");
      if (input.dueOn < input.issuedOn) {
        throw new ORPCError("BAD_REQUEST", { message: "It cannot be due before it is issued." });
      }
      const kept = input.receipt ? await keepReceipt(context, input.receipt) : null;
      return context.inWorkspace(async (tx) => {
        const vendorParty = input.vendorCompanyId
          ? (
              await tx
                .select({ id: company.id, name: company.name })
                .from(company)
                .where(eq(company.id, input.vendorCompanyId))
            )[0]
          : undefined;
        const payable = await accountFor(tx, context, "payable", {
          company: vendorParty ?? undefined,
        });
        const [account] = await tx
          .select({ receiptRequired: ledgerAccount.receiptRequired, path: ledgerAccount.path })
          .from(ledgerAccount)
          .where(eq(ledgerAccount.id, input.accountId));
        if (!account) {
          throw new ORPCError("BAD_REQUEST", { message: "No such account." });
        }
        if (account.receiptRequired && !kept) {
          throw new ORPCError("BAD_REQUEST", {
            message: `${account.path.split(":").at(-1)} needs a receipt: attach the bill.`,
          });
        }
        const entryId = await post(tx, context, {
          postedOn: input.issuedOn,
          memo: `Bill ${input.number || ""} from ${input.vendor}`.replaceAll(/\s+/g, " "),
          payee: input.vendor,
          source: "bill",
          lines: [
            { accountId: input.accountId, currency: input.currency, amountMinor: input.totalMinor },
            { accountId: payable, currency: input.currency, amountMinor: -input.totalMinor },
          ],
        });
        if (kept) {
          await tx.insert(entryReceipt).values({
            workspaceId: context.workspaceId,
            entryId,
            fileName: kept.receiptName,
            contentType: kept.receiptType,
            size: kept.size,
            sha256: kept.receiptSha256,
            storageKey: kept.receiptKey,
            uploadedById: context.membership.id,
          });
        }
        const [row] = await tx
          .insert(vendorBill)
          .values({
            workspaceId: context.workspaceId,
            vendor: input.vendor,
            vendorCompanyId: vendorParty?.id ?? null,
            number: input.number,
            issuedOn: input.issuedOn,
            dueOn: input.dueOn,
            currency: input.currency,
            totalMinor: input.totalMinor,
            accountId: input.accountId,
            description: input.description,
            entryId,
            receiptName: kept?.receiptName ?? null,
            receiptType: kept?.receiptType ?? null,
            receiptSha256: kept?.receiptSha256 ?? null,
            receiptKey: kept?.receiptKey ?? null,
            createdById: context.membership.id,
          })
          .returning({ id: vendorBill.id });
        const [made] = await loadBills(tx, eq(vendorBill.id, row.id));
        return made;
      });
    }),

  /**
   * Pays a bill in full: debit what is owed to the vendor at the value it was booked at, credit
   * the bank what left it (at the day's rate), and tax withheld from the vendor to withholding
   * payable. A difference in base is the realised exchange gain or loss.
   */
  pay: teamProcedure
    .route({ method: "POST", path: "/bills/{id}/pay", summary: "Pay a vendor bill" })
    .input(
      z.object({
        id: z.uuid(),
        paidOn: Day.optional(),
        accountId: z.uuid().optional(),
        /** Tax withheld from the vendor, in the bill's currency. */
        withheldMinor: ValueMinor.default(0),
        reference: z.string().trim().max(200).default(""),
      }),
    )
    .output(BillShape)
    .handler(({ input, context }) => {
      requirePermission(context, "vendor_bill.manage");
      return context.inWorkspace(async (tx) => {
        const [row] = await tx
          .select()
          .from(vendorBill)
          .where(eq(vendorBill.id, input.id))
          .for("update");
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such bill." });
        }
        if (row.status !== "open") {
          throw new ORPCError("CONFLICT", { message: "This bill is already paid." });
        }
        if (input.withheldMinor >= row.totalMinor) {
          throw new ORPCError("BAD_REQUEST", { message: "Withholding is less than the bill." });
        }
        const owed = await owedOf(tx, row.entryId);
        const paidOn = input.paidOn ?? (await today(tx));
        const withheldBase = proportion(owed.baseMinor, input.withheldMinor, row.totalMinor);
        const paidId = await post(tx, context, {
          postedOn: paidOn,
          memo: `Paid ${row.vendor}${row.number ? ` bill ${row.number}` : ""}`,
          payee: row.vendor,
          reference: input.reference,
          source: "bill",
          settle: true,
          lines: [
            {
              accountId: owed.accountId,
              currency: row.currency,
              amountMinor: row.totalMinor,
              baseMinor: owed.baseMinor,
            },
            {
              accountId: input.accountId ?? (await accountFor(tx, context, "bank")),
              currency: row.currency,
              amountMinor: -(row.totalMinor - input.withheldMinor),
            },
            {
              accountId: await accountFor(tx, context, "withholding_payable"),
              currency: row.currency,
              amountMinor: -input.withheldMinor,
              baseMinor: -withheldBase,
            },
          ],
        });
        await tx
          .update(vendorBill)
          .set({ status: "paid", paidEntryId: paidId, paidOn, withheldMinor: input.withheldMinor })
          .where(eq(vendorBill.id, row.id));
        const [made] = await loadBills(tx, eq(vendorBill.id, row.id));
        return made;
      });
    }),
};

// ---------------------------------------------------------------------------------------------
// Subscriptions

const CADENCES = ["monthly", "quarterly", "yearly"] as const;
const MONTHS_PER = { monthly: 1, quarterly: 3, yearly: 12 } as const;

export const SubscriptionShape = z.object({
  id: z.uuid(),
  vendor: z.string(),
  description: z.string(),
  account: z.string().nullable(),
  currency: z.string(),
  amountMinor: z.number().int(),
  cadence: z.enum(CADENCES),
  nextOn: z.string(),
  paidBy: z.string().nullable(),
  active: z.boolean(),
  /** What it costs a month, in its own currency. */
  monthlyMinor: z.number().int(),
});

async function loadSubscriptions(tx: Transaction) {
  const rows = await tx
    .select({
      row: subscription,
      account: ledgerAccount.path,
      payer: sql<
        string | null
      >`(select coalesce(nullif(u.name, ''), u.email) from ${membership} m join ${user} u on u.id = m.user_id where m.id = ${subscription.paidByMemberId})`,
    })
    .from(subscription)
    .leftJoin(ledgerAccount, eq(ledgerAccount.id, subscription.accountId))
    .orderBy(desc(subscription.active), asc(subscription.nextOn));
  return rows.map(({ row, account, payer }) => {
    const cadence = CADENCES.find((one) => one === row.cadence) ?? "monthly";
    return {
      id: row.id,
      vendor: row.vendor,
      description: row.description,
      account,
      currency: row.currency,
      amountMinor: row.amountMinor,
      cadence,
      nextOn: row.nextOn,
      paidBy: payer,
      active: row.active,
      monthlyMinor: Math.round(row.amountMinor / MONTHS_PER[cadence]),
    };
  });
}

const SubscriptionInput = z.object({
  vendor: z.string().trim().min(1).max(200),
  description: z.string().trim().max(500).default(""),
  accountId: z.uuid().nullable().optional(),
  currency: Currency,
  amountMinor: ValueMinor.refine((value) => value > 0, "More than zero."),
  cadence: z.enum(CADENCES).default("monthly"),
  nextOn: Day,
  paidByMemberId: z.uuid().nullable().optional(),
  paidFromAccountId: z.uuid().nullable().optional(),
});

export const subscriptionProcedures = {
  /** Costs that come back, active first, soonest next. */
  list: teamProcedure
    .route({ method: "GET", path: "/subscriptions", summary: "Subscriptions" })
    .output(z.array(SubscriptionShape))
    .handler(({ context }) => {
      requireAny(context, ["vendor_bill.manage", "expense.view.all", "ledger.view"]);
      return context.inWorkspace((tx) => loadSubscriptions(tx));
    }),

  /** Adds or changes one (`id` to change). */
  save: teamProcedure
    .route({ method: "POST", path: "/subscriptions", summary: "Save a subscription" })
    .input(SubscriptionInput.extend({ id: z.uuid().optional(), active: z.boolean().default(true) }))
    .output(z.array(SubscriptionShape))
    .handler(({ input, context }) => {
      requirePermission(context, "vendor_bill.manage");
      return context.inWorkspace(async (tx) => {
        const { id, ...values } = input;
        const row = {
          ...values,
          accountId: values.accountId ?? null,
          paidByMemberId: values.paidByMemberId ?? null,
          paidFromAccountId: values.paidFromAccountId ?? null,
        };
        if (id) {
          await tx.update(subscription).set(row).where(eq(subscription.id, id));
        } else {
          await tx.insert(subscription).values({
            ...row,
            workspaceId: context.workspaceId,
            createdById: context.membership.id,
          });
        }
        return loadSubscriptions(tx);
      });
    }),

  remove: teamProcedure
    .route({ method: "POST", path: "/subscriptions/{id}/remove", summary: "Remove a subscription" })
    .input(z.object({ id: z.uuid() }))
    .output(z.array(SubscriptionShape))
    .handler(({ input, context }) => {
      requirePermission(context, "vendor_bill.manage");
      return context.inWorkspace(async (tx) => {
        await tx.delete(subscription).where(eq(subscription.id, input.id));
        return loadSubscriptions(tx);
      });
    }),
};
