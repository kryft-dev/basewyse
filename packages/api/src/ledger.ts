// Posting to the ledger (ADR 0001, amended for base currency): the one place journal entries are
// written, so every invoice, payment, expense and manual entry values its lines in the base
// currency the same way and the database's checks can never be surprised.
//
// - Each line keeps its own currency and amount, and carries its value in base: given exactly
//   (the amount settled, ledger-cli's `@@`), worked out from the others when it is the only line
//   without one, or converted at the newest exchange rate on or before the entry's date.
// - An entry must balance in base. A settlement (`settle`) puts what is left over on the
//   exchange gains and losses account: that is the realised FX gain or loss. An entry in one
//   foreign currency puts a rounding difference on its largest line instead.
import type { Transaction } from "@basewyse/db";
import { minorDigitsOf, toBase } from "@basewyse/db/currencies";
import {
  financeSettings,
  fxRate,
  journalEntry,
  journalLine,
  ledgerAccount,
} from "@basewyse/db/schema";
import type { AccountKind } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";

import { assertOpen, nextEntryCode } from "./periods.ts";
import type { Caller } from "./work.ts";

// ---------------------------------------------------------------------------------------------
// Settings

export interface FinanceSettings {
  baseCurrency: string;
  reportingCurrency: string;
  advances: "income" | "liability";
}

/**
 * The workspace's books settings. A workspace that has none yet gets `fallback` as its base and
 * reporting currency, as the database would when it first posts (migration 0019).
 */
export async function settingsOf(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId">,
  fallback = "USD",
): Promise<FinanceSettings> {
  const read = async () => {
    const [row] = await tx
      .select({
        baseCurrency: financeSettings.baseCurrency,
        reportingCurrency: financeSettings.reportingCurrency,
        advances: financeSettings.advances,
      })
      .from(financeSettings);
    return row;
  };
  const found = await read();
  if (found) {
    return { ...found, advances: found.advances === "liability" ? "liability" : "income" };
  }
  await tx.execute(sql`select workspace_base_currency(${caller.workspaceId}::uuid, ${fallback})`);
  const made = await read();
  return {
    baseCurrency: made?.baseCurrency ?? fallback,
    reportingCurrency: made?.reportingCurrency ?? fallback,
    advances: made?.advances === "liability" ? "liability" : "income",
  };
}

/** The newest rate for `currency` on or before `day`, base per one unit, or null. */
export async function rateOn(tx: Transaction, currency: string, day: string) {
  const [row] = await tx
    .select({ rate: fxRate.rate, on: fxRate.on })
    .from(fxRate)
    .where(and(eq(fxRate.currency, currency), lte(fxRate.on, day)))
    .orderBy(desc(fxRate.on))
    .limit(1);
  return row ? { rate: String(row.rate), on: row.on } : null;
}

/** Converts to base at the rate of `day`, or refuses with what rate to set. */
export async function baseOf(
  tx: Transaction,
  settings: FinanceSettings,
  amountMinor: number,
  currency: string,
  day: string,
): Promise<number> {
  if (currency === settings.baseCurrency) {
    return amountMinor;
  }
  const found = await rateOn(tx, currency, day);
  if (!found) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Set an exchange rate for ${currency} in ${settings.baseCurrency} on or before ${day} first.`,
      data: { currency, base: settings.baseCurrency, on: day },
    });
  }
  return toBase(amountMinor, currency, settings.baseCurrency, found.rate);
}

// ---------------------------------------------------------------------------------------------
// Accounts the app posts to

/** What an account is to the app: the key it finds it by, and how it is opened. */
export interface AccountRole {
  name: string;
  /** Its colon path in the chart, such as `Assets:Bank`. A company's name is added under it. */
  path: string;
  kind: AccountKind;
  sensitive?: boolean;
  /** A bank, cash or wallet account: what cash flow and "cash per account" read. */
  cash?: boolean;
  /** Posting to it needs a receipt attached. */
  receiptRequired?: boolean;
}

/**
 * The accounts the app opens as it first needs them. A workspace's chart template (books.ts) may
 * open them earlier under other names; the code is what the app finds them by.
 */
export const ACCOUNT_ROLES = {
  receivable: { name: "Receivable", path: "Assets:Receivable", kind: "asset" },
  income: { name: "Sales", path: "Income:Services", kind: "income" },
  bank: { name: "Bank", path: "Assets:Bank", kind: "asset", cash: true },
  cash: { name: "Cash", path: "Assets:Cash", kind: "asset", cash: true },
  fx: {
    name: "Exchange gains and losses",
    path: "Income:Exchange gains and losses",
    kind: "income",
  },
  fees_platform: {
    name: "Platform fees",
    path: "Expenses:Fees:Platform",
    kind: "expense",
  },
  fees_transaction: {
    name: "Transaction fees",
    path: "Expenses:Fees:Transaction",
    kind: "expense",
  },
  withholding_receivable: {
    name: "Tax withheld by clients",
    path: "Assets:Tax:Withheld by clients",
    kind: "asset",
  },
  withholding_payable: {
    name: "Withholding tax payable",
    path: "Liabilities:Tax:Withholding",
    kind: "liability",
  },
  advance_tax: { name: "Advance tax", path: "Assets:Tax:Advance", kind: "asset" },
  payable: { name: "Payable", path: "Liabilities:Payable", kind: "liability" },
  due_to: { name: "Due to", path: "Liabilities:Due to", kind: "liability" },
  advances: {
    name: "Customer advances",
    path: "Liabilities:Customer advances",
    kind: "liability",
  },
  customer_credit: {
    name: "Customer credits",
    path: "Liabilities:Customer credits",
    kind: "liability",
  },
  bad_debts: { name: "Bad debts", path: "Expenses:Bad debts", kind: "expense" },
  expenses: {
    name: "General expenses",
    path: "Expenses:General",
    kind: "expense",
    receiptRequired: true,
  },
  retained: {
    name: "Retained earnings",
    path: "Equity:Retained earnings",
    kind: "equity",
    sensitive: true,
  },
  commission: {
    name: "Sales commission",
    path: "Expenses:Sales commission",
    kind: "expense",
  },
  commission_payable: {
    name: "Commission payable",
    path: "Liabilities:Commission payable",
    kind: "liability",
  },
  rendering: {
    name: "Rendering",
    path: "Expenses:Production:Rendering",
    kind: "expense",
  },
  rendering_pass_through: {
    name: "Rendering billed on",
    path: "Expenses:Production:Rendering billed on",
    kind: "expense",
  },
  render_payable: {
    name: "Render providers",
    path: "Liabilities:Payable:Render providers",
    kind: "liability",
  },
} as const satisfies Record<string, AccountRole>;
export type RoleCode = keyof typeof ACCOUNT_ROLES;

/**
 * The workspace's account for `code`, opened the first time something posts to it. `forCompany`
 * gives a company its own (a receivable, a payable); `forMember` a member theirs (due to them).
 */
export async function accountFor(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId">,
  code: RoleCode,
  owner: { company?: { id: string; name: string }; member?: { id: string; name: string } } = {},
) {
  const companyId = owner.company?.id ?? null;
  const key = owner.member ? `${code}:${owner.member.id}` : code;
  const which = and(
    eq(ledgerAccount.code, key),
    companyId ? eq(ledgerAccount.companyId, companyId) : isNull(ledgerAccount.companyId),
  );
  const [found] = await tx.select({ id: ledgerAccount.id }).from(ledgerAccount).where(which);
  if (found) {
    return found.id;
  }
  const role: AccountRole = ACCOUNT_ROLES[code];
  const suffix = owner.company?.name ?? owner.member?.name;
  await tx
    .insert(ledgerAccount)
    .values({
      workspaceId: caller.workspaceId,
      code: key,
      name: suffix ? `${role.name} · ${suffix}` : role.name,
      path: suffix ? `${role.path}:${pathPart(suffix)}` : role.path,
      kind: role.kind,
      companyId,
      memberId: owner.member?.id ?? null,
      sensitive: role.sensitive ?? false,
      cash: role.cash ?? false,
      receiptRequired: role.receiptRequired ?? false,
    })
    // Someone else may open it at the same moment; theirs is as good as ours. A path already
    // taken by an account made by hand gets a number.
    .onConflictDoNothing();
  const [made] = await tx.select({ id: ledgerAccount.id }).from(ledgerAccount).where(which);
  if (made) {
    return made.id;
  }
  await tx
    .insert(ledgerAccount)
    .values({
      workspaceId: caller.workspaceId,
      code: key,
      name: suffix ? `${role.name} · ${suffix}` : role.name,
      path: `${suffix ? `${role.path}:${pathPart(suffix)}` : role.path} (${crypto.randomUUID().slice(0, 4)})`,
      kind: role.kind,
      companyId,
      memberId: owner.member?.id ?? null,
      sensitive: role.sensitive ?? false,
      cash: role.cash ?? false,
      receiptRequired: role.receiptRequired ?? false,
    })
    .onConflictDoNothing();
  const [again] = await tx.select({ id: ledgerAccount.id }).from(ledgerAccount).where(which);
  return again.id;
}

/** A name as one part of a colon path: no colons, no doubled spaces. */
export const pathPart = (name: string) =>
  name.replaceAll(":", " ").replaceAll(/\s+/g, " ").trim().slice(0, 80) || "Unnamed";

// ---------------------------------------------------------------------------------------------
// Posting

export interface PostLine {
  accountId: string;
  currency: string;
  amountMinor: number;
  /** Its exact value in base, when known: the amount settled. */
  baseMinor?: number;
}

export interface PostEntry {
  postedOn: string;
  memo: string;
  payee?: string;
  notes?: string;
  reference?: string;
  invoiceId?: string | null;
  paymentId?: string | null;
  reversesId?: string | null;
  source?: EntrySource;
  /** A settlement: what does not balance in base is the realised exchange gain or loss. */
  settle?: boolean;
  /** For an import: the source's own key, so running it twice posts nothing twice. */
  importKey?: string | null;
  /** For an import: the code the entry already had, kept instead of a new one. */
  code?: string | null;
  lines: Array<PostLine>;
}

export type EntrySource =
  | "invoice"
  | "payment"
  | "manual"
  | "reversal"
  | "expense"
  | "bill"
  | "tax"
  | "payout"
  | "render"
  | "import";

/**
 * Values every line in base and balances the entry there, as described at the top. Lines of zero
 * are dropped. Refuses (400) an entry that cannot balance.
 */
export async function valueLines(
  tx: Transaction,
  settings: FinanceSettings,
  entry: Pick<PostEntry, "postedOn" | "settle" | "lines">,
  fxAccount: () => Promise<string>,
): Promise<Array<Required<PostLine>>> {
  const base = settings.baseCurrency;
  const lines = entry.lines.filter((line) => line.amountMinor !== 0);
  const unknown = lines.filter((line) => line.baseMinor === undefined && line.currency !== base);
  const currencies = new Set(lines.map((line) => line.currency));
  const valued: Array<Required<PostLine>> = [];
  // One foreign line without a value, among lines in other currencies: it is worth what the
  // others leave over, as ledger-cli reads an entry with one price missing.
  const inferred = unknown.length === 1 && currencies.size > 1 ? unknown[0] : undefined;
  for (const line of lines) {
    if (line === inferred) {
      continue;
    }
    valued.push({
      ...line,
      baseMinor:
        line.currency === base
          ? line.amountMinor
          : (line.baseMinor ??
            (await baseOf(tx, settings, line.amountMinor, line.currency, entry.postedOn))),
    });
  }
  if (inferred) {
    const rest = valued.reduce((sum, line) => sum + line.baseMinor, 0);
    if (rest === 0 || Math.sign(-rest) !== Math.sign(inferred.amountMinor)) {
      throw new ORPCError("BAD_REQUEST", {
        message: `The ${inferred.currency} line cannot balance this entry in ${base}.`,
      });
    }
    valued.push({ ...inferred, baseMinor: -rest });
  }
  const off = valued.reduce((sum, line) => sum + line.baseMinor, 0);
  if (off !== 0) {
    if (entry.settle) {
      valued.push({
        accountId: await fxAccount(),
        currency: base,
        amountMinor: -off,
        baseMinor: -off,
      });
    } else if (currencies.size === 1 && !currencies.has(base)) {
      // One foreign currency, balanced in it: only rounding is left. It goes on the largest line.
      const largest = valued.reduce((a, b) =>
        Math.abs(b.baseMinor) > Math.abs(a.baseMinor) ? b : a,
      );
      largest.baseMinor -= off;
    } else {
      throw new ORPCError("BAD_REQUEST", {
        message: `This entry does not balance in ${base}: it is off by ${off / 10 ** minorDigitsOf(base)} ${base}.`,
      });
    }
  }
  if (valued.length < 2) {
    throw new ORPCError("BAD_REQUEST", { message: "An entry needs at least two lines." });
  }
  for (const line of valued) {
    if (line.baseMinor !== 0 && Math.sign(line.baseMinor) !== Math.sign(line.amountMinor)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "A line's value in base has the opposite sign of its amount.",
      });
    }
  }
  return valued;
}

/**
 * Posts one journal entry. The database refuses it at commit unless it balances in base (and in
 * its one currency, if it has only one), and refuses any entry dated in a closed month.
 */
export async function post(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId"> & { membership: Pick<Caller["membership"], "id"> },
  entry: PostEntry,
) {
  const settings = await settingsOf(tx, caller, entry.lines[0]?.currency);
  await assertOpen(tx, entry.postedOn);
  const lines = await valueLines(tx, settings, entry, () => accountFor(tx, caller, "fx"));
  const code = entry.code ?? (await nextEntryCode(tx, caller, entry.postedOn));
  const [row] = await tx
    .insert(journalEntry)
    .values({
      workspaceId: caller.workspaceId,
      code,
      postedOn: entry.postedOn,
      memo: entry.memo,
      payee: entry.payee ?? "",
      notes: entry.notes ?? "",
      reference: entry.reference ?? "",
      source: entry.source ?? "manual",
      importKey: entry.importKey ?? null,
      invoiceId: entry.invoiceId ?? null,
      paymentId: entry.paymentId ?? null,
      reversesId: entry.reversesId ?? null,
      createdById: caller.membership.id,
    })
    .returning({ id: journalEntry.id });
  await tx
    .insert(journalLine)
    .values(lines.map((line) => ({ ...line, workspaceId: caller.workspaceId, entryId: row.id })));
  return row.id;
}

/** Today in the database's clock, so every app instance agrees on what is overdue. */
export async function today(tx: Transaction): Promise<string> {
  const [row] = await tx.execute<{ today: string }>(sql`select current_date::text as today`);
  return row.today;
}
