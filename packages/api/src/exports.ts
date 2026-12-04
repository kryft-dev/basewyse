// Exports and import (CONTEXT.md, Ledger): statements as CSV, Excel and PDF; the whole journal as
// a ledger-cli journal, CSV or Excel; and importing a ledger-cli journal, so an agency keeping its
// ledger in plain text can move in without retyping it and can always take it back out.
//
// - reports.export exports, on top of reading what is exported (reports.financial.view for
//   statements, ledger.view and ledger.view.equity for the journal: a journal without partners'
//   accounts would not balance).
// - Importing needs ledger.post and ledger.accounts.manage. It is all or nothing, refuses entries
//   in closed months, and posts nothing twice: an entry is known by its code, or by its text.
import type { Transaction } from "@basewyse/db";
import { CHART_TEMPLATES, kindOfPath } from "@basewyse/db/charts";
import { minorToDecimal } from "@basewyse/db/currencies";
import {
  entryReceipt,
  fxRate,
  journalEntry,
  journalLine,
  ledgerAccount,
  workspace,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";

import { parseJournal, printJournal } from "./journal-text.ts";
import type { PrintEntry } from "./journal-text.ts";
import { pathPart, post, settingsOf, today } from "./ledger.ts";
import { isClosed } from "./periods.ts";
import { Day } from "./pipeline.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import { asReport, statement } from "./reports.ts";
import type { Statement } from "./reports.ts";
import { renderPdf, typstString } from "./typst.ts";
import { csv, workbook } from "./xlsx.ts";
import type { Cell } from "./xlsx.ts";

const KIND_TITLES = {
  pl: "Profit and loss",
  balance: "Balance sheet",
  cashflow: "Cash flow",
  trial: "Trial balance",
} as const;

const decimal = (minor: number, currency: string) => Number(minorToDecimal(minor, currency));

/** A statement as rows: section headings, accounts, totals. */
function statementRows(one: Statement): Array<Array<Cell>> {
  const rows: Array<Array<Cell>> = [
    [KIND_TITLES[one.kind]],
    [one.from ? `${one.from} to ${one.to}` : `As of ${one.to}`, `In ${one.currency}`],
    [],
  ];
  for (const section of one.sections) {
    rows.push([section.title]);
    for (const row of section.rows) {
      rows.push([row.path, decimal(row.minor, one.currency)]);
    }
    rows.push(
      [`Total ${section.title.toLowerCase()}`, decimal(section.totalMinor, one.currency)],
      [],
    );
  }
  for (const total of one.totals) {
    rows.push([total.label, decimal(total.minor, one.currency)]);
  }
  if (one.hidden) {
    rows.push([], ["Partner capital and draws are left out."]);
  }
  return rows;
}

/** A statement as a PDF, set by Typst on the server, with rounded corners like everything else. */
async function statementPdf(one: Statement, workspace: string) {
  const data = {
    title: KIND_TITLES[one.kind],
    workspace,
    period: one.from ? `${one.from} to ${one.to}` : `As of ${one.to}`,
    currency: one.currency,
    sections: one.sections.map((section) => ({
      title: section.title,
      rows: section.rows.map((row) => [row.path, minorToDecimal(row.minor, one.currency)]),
      total: minorToDecimal(section.totalMinor, one.currency),
    })),
    totals: one.totals.map((total) => [total.label, minorToDecimal(total.minor, one.currency)]),
    hidden: one.hidden,
  };
  const main = `#let d = json("data.json")
#set page(paper: "a4", margin: 22mm)
#set text(size: 10pt)
#text(size: 9pt, fill: luma(110))[#d.workspace]
#v(-6pt)
#text(size: 20pt, weight: "bold")[#d.title]
#v(-8pt)
#text(fill: luma(110))[#d.period · #d.currency]
#if d.hidden [#block(fill: rgb("#fde7e1"), radius: 8pt, inset: 8pt)[Partner capital and draws are left out.]]
#for s in d.sections [
  #block(radius: 10pt, stroke: luma(225), inset: 10pt, width: 100%, below: 10pt)[
    #text(weight: "bold")[#s.title]
    #table(columns: (1fr, auto), stroke: none, inset: (x: 0pt, y: 3pt),
      ..s.rows.map(r => (r.at(0), align(right, r.at(1)))).flatten(),
      text(weight: "bold")[Total], align(right, text(weight: "bold", s.total)))
  ]
]
#table(columns: (1fr, auto), stroke: none, inset: (x: 0pt, y: 3pt),
  ..d.totals.map(t => (text(weight: "bold", t.at(0)), align(right, text(weight: "bold", t.at(1))))).flatten())
#v(1fr)
#text(size: 8pt, fill: luma(130))[Made by Basewyse from the ledger. ${typstString("Not tax advice.").slice(1, -1)}]
`;
  return renderPdf({
    entry: "main.typ",
    files: new Map<string, string | Uint8Array>([
      ["main.typ", main],
      ["data.json", JSON.stringify(data)],
    ]),
  });
}

/** Every entry between two days (or all), as the journal prints them. */
async function journalOf(tx: Transaction, from?: string, to?: string) {
  const entries = await tx
    .select()
    .from(journalEntry)
    .where(
      and(
        from ? gte(journalEntry.postedOn, from) : undefined,
        to ? lte(journalEntry.postedOn, to) : undefined,
      ),
    )
    .orderBy(asc(journalEntry.postedOn), asc(journalEntry.code), asc(journalEntry.createdAt));
  const ids = entries.map((one) => one.id);
  const lines =
    ids.length === 0
      ? []
      : await tx
          .select({
            entryId: journalLine.entryId,
            path: ledgerAccount.path,
            currency: journalLine.currency,
            amountMinor: journalLine.amountMinor,
            baseMinor: journalLine.baseMinor,
          })
          .from(journalLine)
          .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
          .where(inArray(journalLine.entryId, ids));
  const receipts =
    ids.length === 0
      ? []
      : await tx
          .select({ entryId: entryReceipt.entryId, fileName: entryReceipt.fileName })
          .from(entryReceipt)
          .where(inArray(entryReceipt.entryId, ids))
          .orderBy(asc(entryReceipt.fileName));
  return entries.map((one): PrintEntry => ({
    postedOn: one.postedOn,
    code: one.code,
    payee: one.payee,
    memo: one.memo,
    notes: one.notes,
    reference: one.reference,
    source: one.source,
    receipts: receipts.filter((row) => row.entryId === one.id).map((row) => row.fileName),
    lines: lines.filter((row) => row.entryId === one.id),
  }));
}

const file = (bytes: Uint8Array | string, name: string, type: string) =>
  new File([typeof bytes === "string" ? bytes : new Uint8Array(bytes)], name, { type });

const Format = z.enum(["csv", "xlsx", "pdf"]);

export const exportProcedures = {
  /** A statement for a period as CSV, Excel or PDF (reports.export). */
  statement: teamProcedure
    .route({ method: "GET", path: "/exports/statements/{kind}", summary: "Export a statement" })
    .input(
      z.object({
        kind: z.enum(["pl", "balance", "cashflow", "trial"]),
        format: Format.default("csv"),
        from: Day.optional(),
        to: Day.optional(),
      }),
    )
    .output(z.file())
    .handler(async ({ input, context }) => {
      requirePermission(context, "reports.export");
      const one = await asReport(context, async (tx) => {
        const to = input.to ?? (await today(tx));
        return statement(
          tx,
          { workspaceId: context.workspaceId, hidden: !can(context, "ledger.view.equity") },
          input.kind,
          input.from ?? `${to.slice(0, 4)}-01-01`,
          to,
        );
      });
      const name = `${input.kind}-${one.from ?? "start"}-${one.to}`;
      if (input.format === "csv") {
        return file(csv(statementRows(one)), `${name}.csv`, "text/csv; charset=utf-8");
      }
      if (input.format === "xlsx") {
        return file(
          workbook([{ name: KIND_TITLES[one.kind], rows: statementRows(one) }]),
          `${name}.xlsx`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        );
      }
      const workspaceName = await context.inWorkspace(async (tx) => {
        const [row] = await tx
          .select({ name: workspace.name })
          .from(workspace)
          .where(eq(workspace.id, context.workspaceId));
        return row?.name ?? "";
      });
      return file(await statementPdf(one, workspaceName), `${name}.pdf`, "application/pdf");
    }),

  /**
   * The journal as a ledger-cli (hledger) journal that imports back unchanged, as CSV of every
   * line, or as an Excel workbook with a summary by account and every line.
   */
  journal: teamProcedure
    .route({ method: "GET", path: "/exports/journal", summary: "Export the journal" })
    .input(
      z.object({
        format: z.enum(["ledger", "csv", "xlsx"]).default("ledger"),
        from: Day.optional(),
        to: Day.optional(),
      }),
    )
    .output(z.file())
    .handler(async ({ input, context }) => {
      requirePermission(context, "reports.export");
      requirePermission(context, "ledger.view");
      requirePermission(
        context,
        "ledger.view.equity",
        "Exporting the journal needs ledger.view.equity: without partners' accounts it would not balance.",
      );
      return context.inWorkspace(async (tx) => {
        const settings = await settingsOf(tx, context);
        const entries = await journalOf(tx, input.from, input.to);
        const stamp = `${input.from ?? "start"}-${input.to ?? (await today(tx))}`;
        if (input.format === "ledger") {
          const accounts = await tx.select().from(ledgerAccount).orderBy(asc(ledgerAccount.path));
          const used = new Set(entries.flatMap((one) => one.lines.map((line) => line.path)));
          const text = printJournal({
            base: settings.baseCurrency,
            title: "Exported from Basewyse.",
            accounts: accounts
              .filter((one) => !one.archivedAt || used.has(one.path))
              .map((one) => ({
                path: one.path,
                kind: one.kind,
                cash: one.cash,
                sensitive: one.sensitive,
                receiptRequired: one.receiptRequired,
                deductible: one.deductible,
                currency: one.currency,
              })),
            entries,
          });
          return file(text, `journal-${stamp}.journal`, "text/plain; charset=utf-8");
        }
        const header: Array<Cell> = [
          "Date",
          "Code",
          "Payee",
          "Memo",
          "Account",
          "Currency",
          "Amount",
          `Amount in ${settings.baseCurrency}`,
          "Reference",
          "Receipts",
        ];
        const rows: Array<Array<Cell>> = [header];
        for (const entry of entries) {
          for (const line of entry.lines) {
            rows.push([
              entry.postedOn,
              entry.code,
              entry.payee,
              entry.memo,
              line.path,
              line.currency,
              decimal(line.amountMinor, line.currency),
              decimal(line.baseMinor, settings.baseCurrency),
              entry.reference,
              entry.receipts.join("; "),
            ]);
          }
        }
        if (input.format === "csv") {
          return file(csv(rows), `journal-${stamp}.csv`, "text/csv; charset=utf-8");
        }
        const totals = new Map<string, number>();
        for (const entry of entries) {
          for (const line of entry.lines) {
            totals.set(line.path, (totals.get(line.path) ?? 0) + line.baseMinor);
          }
        }
        const summary: Array<Array<Cell>> = [
          ["Account", `Balance in ${settings.baseCurrency}`],
          ...[...totals]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([path, minor]) => [path, decimal(minor, settings.baseCurrency)]),
        ];
        const expenses = summary.filter((row) => String(row[0]).startsWith("Expenses"));
        return file(
          workbook([
            { name: "Summary", rows: summary },
            {
              name: "Expenses breakdown",
              rows: [["Account", `In ${settings.baseCurrency}`], ...expenses],
            },
            { name: "Transactions", rows },
          ]),
          `journal-${stamp}.xlsx`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        );
      });
    }),
};

// ---------------------------------------------------------------------------------------------
// Import

/** The account for a path, made if it is not in the chart yet. */
async function accountByPath(
  tx: Transaction,
  caller: { workspaceId: string },
  path: string,
  known: Map<string, string>,
  declared: ReturnType<typeof parseJournal>["accounts"],
  dry: boolean,
) {
  const found = known.get(path.toLowerCase());
  if (found) {
    return found;
  }
  const said = declared.get(path);
  const kind = said?.kind ?? kindOfPath(path);
  if (!kind) {
    throw new ORPCError("BAD_REQUEST", {
      message: `${path}: start it with Assets, Liabilities, Equity, Income or Expenses, or declare its type.`,
    });
  }
  if (dry) {
    known.set(path.toLowerCase(), "dry-run");
    return "dry-run";
  }
  // An account the chart template knows keeps its code, so the app finds it.
  const template = CHART_TEMPLATES.agency_pk.accounts.find(
    (one) => one.path.toLowerCase() === path.toLowerCase(),
  );
  const [taken] = template
    ? await tx
        .select({ id: ledgerAccount.id })
        .from(ledgerAccount)
        .where(eq(ledgerAccount.code, template.code))
    : [];
  const [row] = await tx
    .insert(ledgerAccount)
    .values({
      workspaceId: caller.workspaceId,
      code:
        template && !taken
          ? template.code
          : `import:${createHash("sha1").update(path).digest("hex").slice(0, 16)}`,
      path,
      name: pathPart(path.split(":").at(-1) ?? path),
      kind,
      cash: said?.cash ?? false,
      sensitive: said ? said.sensitive : kind === "equity",
      receiptRequired: said?.receiptRequired ?? false,
      deductible: said?.deductible ?? true,
      currency: said?.currency ?? null,
    })
    .returning({ id: ledgerAccount.id });
  known.set(path.toLowerCase(), row.id);
  return row.id;
}

const SOURCES = ["invoice", "payment", "reversal", "expense", "bill", "tax", "payout"] as const;

/** What posted an imported entry, as its `source:` tag said; otherwise an import. */
const sourceOf = (said: string | null) => SOURCES.find((one) => one === said) ?? "import";

export const importProcedures = {
  /**
   * Imports ledger-cli journals: `files` by name, starting from `main` and following its
   * `include`s. Entries are posted with their codes, payees, notes, references and receipt names
   * (their files are not brought in: they show as missing receipts). `P` prices in the base
   * currency become exchange rates. With `dryRun` it only says what it would do.
   */
  journal: teamProcedure
    .route({ method: "POST", path: "/ledger/import", summary: "Import a ledger-cli journal" })
    .input(
      z.object({
        files: z
          .array(
            z.object({ name: z.string().trim().min(1).max(300), text: z.string().max(20_000_000) }),
          )
          .min(1)
          .max(500),
        main: z.string().trim().max(300).optional(),
        dryRun: z.boolean().default(false),
      }),
    )
    .output(
      z.object({
        posted: z.number().int(),
        alreadyThere: z.number().int(),
        accountsAdded: z.number().int(),
        rates: z.number().int(),
        skipped: z.number().int(),
        problems: z.array(z.string()),
      }),
    )
    .handler(({ input, context }) => {
      requirePermission(context, "ledger.post");
      requirePermission(context, "ledger.accounts.manage");
      return context.inWorkspace(async (tx) => {
        const settings = await settingsOf(tx, context);
        const files = new Map(input.files.map((one) => [one.name.replace(/^\.\//, ""), one.text]));
        const main = input.main ?? input.files[0].name;
        const parsed = parseJournal(files, main, settings.baseCurrency);
        const problems = [...parsed.problems];
        const accounts = await tx
          .select({ id: ledgerAccount.id, path: ledgerAccount.path })
          .from(ledgerAccount);
        const known = new Map(accounts.map((one) => [one.path.toLowerCase(), one.id]));
        const before = known.size;
        const existing = new Set(
          (
            await tx
              .select({ key: journalEntry.importKey, code: journalEntry.code })
              .from(journalEntry)
          ).flatMap((one) =>
            [one.key, one.code].filter((value): value is string => value !== null),
          ),
        );
        let posted = 0;
        let alreadyThere = 0;
        for (const declared of parsed.accounts.values()) {
          await accountByPath(tx, context, declared.path, known, parsed.accounts, input.dryRun);
        }
        for (const one of parsed.transactions) {
          const key =
            one.code ??
            `sha1:${createHash("sha1")
              .update(JSON.stringify([one.date, one.payee, one.memo, one.postings]))
              .digest("hex")}`;
          if (existing.has(key)) {
            alreadyThere += 1;
            continue;
          }
          if (await isClosed(tx, one.date)) {
            problems.push(
              `${one.at}: ${one.date.slice(0, 7)} is closed here, so it was not imported.`,
            );
            continue;
          }
          // One posting without an amount takes what balances the rest.
          const open = one.postings.filter((posting) => posting.currency === "");
          if (open.length > 1) {
            problems.push(`${one.at}: more than one posting has no amount.`);
            continue;
          }
          const given = one.postings.filter((posting) => posting.currency !== "");
          const currencies = new Set(given.map((posting) => posting.currency));
          const lines: Array<{
            accountId: string;
            currency: string;
            amountMinor: number;
            baseMinor?: number;
          }> = [];
          for (const posting of given) {
            lines.push({
              accountId: await accountByPath(
                tx,
                context,
                posting.account,
                known,
                parsed.accounts,
                input.dryRun,
              ),
              currency: posting.currency,
              amountMinor: posting.amountMinor,
              baseMinor: posting.baseMinor,
            });
          }
          if (open.length === 1) {
            const [only] = currencies;
            // As ledger-cli reads it: a priced posting balances at its price, in base.
            const priced = given.some(
              (posting) =>
                posting.currency !== settings.baseCurrency && posting.baseMinor !== undefined,
            );
            const sameCurrency = currencies.size === 1 && !priced;
            const left = sameCurrency
              ? -given.reduce((sum, posting) => sum + posting.amountMinor, 0)
              : -given.reduce((sum, posting) => sum + (posting.baseMinor ?? Number.NaN), 0);
            if (Number.isNaN(left)) {
              problems.push(
                `${one.at}: give every foreign amount a price, or the empty posting an amount.`,
              );
              continue;
            }
            if (left !== 0) {
              lines.push({
                accountId: await accountByPath(
                  tx,
                  context,
                  open[0].account,
                  known,
                  parsed.accounts,
                  input.dryRun,
                ),
                currency: sameCurrency ? only : settings.baseCurrency,
                amountMinor: left,
              });
            }
          }
          if (input.dryRun) {
            posted += 1;
            continue;
          }
          try {
            const entryId = await post(tx, context, {
              postedOn: one.date,
              memo: one.memo || one.payee || "Imported",
              payee: one.payee,
              notes: one.notes,
              reference: one.reference,
              source: sourceOf(one.source),
              importKey: key,
              code: one.code,
              lines,
            });
            for (const receipt of one.receipts) {
              await tx.insert(entryReceipt).values({
                workspaceId: context.workspaceId,
                entryId,
                fileName: receipt,
                uploadedById: context.membership.id,
              });
            }
            existing.add(key);
            posted += 1;
          } catch (error) {
            throw new ORPCError("BAD_REQUEST", {
              message: `${one.at}: ${error instanceof Error ? error.message : "could not post it"}. Nothing was imported.`,
            });
          }
        }
        let rates = 0;
        for (const price of parsed.prices) {
          if (
            price.in !== settings.baseCurrency ||
            price.currency === settings.baseCurrency ||
            input.dryRun
          ) {
            continue;
          }
          await tx
            .insert(fxRate)
            .values({
              workspaceId: context.workspaceId,
              currency: price.currency,
              on: price.date,
              rate: price.price,
              source: "journal import",
              createdById: context.membership.id,
            })
            .onConflictDoNothing();
          rates += 1;
        }
        return {
          posted,
          alreadyThere,
          accountsAdded: known.size - before,
          rates,
          skipped: parsed.skipped,
          problems,
        };
      });
    }),
};
