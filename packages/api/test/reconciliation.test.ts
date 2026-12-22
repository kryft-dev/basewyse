import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, errorCode } from "./harness.ts";

afterAll(closeAll);

const header = "date,amount,description,currency,reference,id";
const statement = (...rows: Array<string>) => [header, ...rows].join("\r\n");

async function bankAgency() {
  const team = await agency();
  const bank = await team.owner.ledger.accounts.create({ path: "Assets:Bank", cash: true });
  const counter = await team.owner.ledger.accounts.create({ path: "Income:Sales" });
  const post = (postedOn: string, amountMinor: number, memo: string) =>
    team.owner.ledger.post({
      postedOn,
      memo,
      lines: [
        { accountId: bank.id, currency: "USD", amountMinor },
        { accountId: counter.id, currency: "USD", amountMinor: -amountMinor },
      ],
    });
  return { ...team, bank, counter, post, reconciliation: team.owner.ledger.reconciliation };
}

describe("bank statement reconciliation", () => {
  it("previews CSV errors without writing, preserves duplicate amounts and deduplicates reimports", async () => {
    const { bank, reconciliation } = await bankAgency();
    const bad = {
      accountId: bank.id,
      csv: statement("2024-02-30,1.234,Invalid,USD,wrong,"),
    };
    expect(await reconciliation.preview(bad)).toMatchObject({
      account: { id: bank.id, path: bank.path },
      rows: [
        {
          rowNumber: 2,
          postedOn: null,
          currency: "USD",
          amountMinor: null,
          errors: [
            "Use a valid date in YYYY-MM-DD format.",
            "Enter a nonzero signed decimal amount at the currency's precision.",
          ],
        },
      ],
    });
    expect(await errorCode(reconciliation.import(bad))).toBe("BAD_REQUEST");
    expect((await reconciliation.list({ accountId: bank.id })).total).toBe(0);
    const csv = statement(
      '2024-02-29,"1,202.10","Sale, ""web""",usd,upstream,first',
      "2024-02-29,1202.10,Another sale,USD,,second",
      "2024-02-29,-100,Charge,JPY,,",
      "2024-02-29,-100,Charge,JPY,,",
    );
    const input = { accountId: bank.id, csv };
    expect(await reconciliation.preview(input)).toMatchObject({
      errors: [],
      rows: [
        { amountMinor: 120_210, description: 'Sale, "web"', duplicate: false },
        { amountMinor: 120_210, duplicate: false },
        { currency: "JPY", amountMinor: -100, duplicate: false },
        { currency: "JPY", amountMinor: -100, duplicate: false },
      ],
    });
    const imports = await Promise.all([reconciliation.import(input), reconciliation.import(input)]);
    expect(imports.map((result) => result.imported).sort((a, b) => a - b)).toEqual([0, 4]);
    expect((await reconciliation.preview(input)).rows.every((row) => row.duplicate)).toBe(true);
    const overlap = {
      accountId: bank.id,
      csv: statement(
        "2024-02-29,1202.10,Another sale,USD,,second",
        "2024-03-01,1202.10,Next sale,USD,,third",
      ),
    };
    expect(await reconciliation.import(overlap)).toEqual({ imported: 1, duplicates: 1 });
    expect(
      await reconciliation.list({ accountId: bank.id, to: "2024-02-29", limit: 1 }),
    ).toMatchObject({
      total: 4,
      unmatchedTotals: [
        { currency: "JPY", count: 2, inflowMinor: "0", outflowMinor: "200", netMinor: "-200" },
        { currency: "USD", count: 2, inflowMinor: "240420", outflowMinor: "0", netMinor: "240420" },
      ],
    });
    const changed = { accountId: bank.id, csv: statement("2024-02-29,200,Correction,USD,,second") };
    expect((await reconciliation.preview(changed)).rows[0].errors).toHaveLength(1);
    expect(await errorCode(reconciliation.import(changed))).toBe("BAD_REQUEST");
    const fixed = await bankAgency();
    await fixed.owner.ledger.accounts.update({ id: fixed.bank.id, currency: "USD" });
    const mismatch = await fixed.reconciliation.preview({
      accountId: fixed.bank.id,
      csv: statement("2024-03-01,100,Other currency,JPY,,"),
    });
    expect(mismatch.rows[0].errors).toEqual(["This account uses USD."]);
  });

  it("splits a bank line with fees, shares remaining amounts, and leaves reversals as separate postings", async () => {
    const { owner, bank, counter, post, reconciliation } = await bankAgency();
    const sale = await post("2024-04-01", 10_000, "Sale");
    const fee = await post("2024-04-01", -500, "Bank fee");
    const usd = sale.lines.find((line) => line.accountId === bank.id)!;
    const feeLine = fee.lines.find((line) => line.accountId === bank.id)!;
    const fx = await owner.ledger.post({
      postedOn: "2024-04-02",
      memo: "EUR receipt",
      lines: [
        { accountId: bank.id, currency: "EUR", amountMinor: 9500, baseMinor: 12_000 },
        { accountId: counter.id, currency: "USD", amountMinor: -12_000 },
      ],
    });
    const euro = fx.lines.find((line) => line.accountId === bank.id)!;
    await reconciliation.import({
      accountId: bank.id,
      csv: statement(
        "2024-04-01,55,First settlement,USD,,part1",
        "2024-04-01,40,Second settlement,USD,,part2",
        "2024-04-02,95,FX receipt,EUR,,euro",
        "2024-04-03,-100,Reversed sale,USD,,reversal",
      ),
    });
    const rows = (await reconciliation.list({ accountId: bank.id })).rows;
    const first = rows.find((row) => row.transactionId === "part1")!;
    const second = rows.find((row) => row.transactionId === "part2")!;
    const foreign = rows.find((row) => row.transactionId === "euro")!;
    const reversed = rows.find((row) => row.transactionId === "reversal")!;
    expect(
      (await reconciliation.candidates({ rowId: first.id })).rows.map((row) => row.lineId),
    ).toEqual(expect.arrayContaining([usd.id, feeLine.id]));
    expect(
      await errorCode(
        reconciliation.match({
          rowId: foreign.id,
          allocations: [{ lineId: usd.id, amountMinor: 9500 }],
        }),
      ),
    ).toBe("BAD_REQUEST");
    await reconciliation.match({
      rowId: first.id,
      allocations: [
        { lineId: usd.id, amountMinor: 6000 },
        { lineId: feeLine.id, amountMinor: -500 },
      ],
    });
    expect(await owner.ledger.entries.get({ id: sale.id })).toMatchObject({
      reconciliation: "partial",
    });
    expect(await owner.ledger.entries.get({ id: fee.id })).toMatchObject({
      reconciliation: "matched",
    });
    expect(await reconciliation.candidates({ rowId: second.id, search: "Sale" })).toMatchObject({
      total: 1,
      rows: [{ lineId: usd.id, amountMinor: 10_000, availableMinor: 4000 }],
    });
    await reconciliation.match({
      rowId: second.id,
      allocations: [{ lineId: usd.id, amountMinor: 4000 }],
    });
    await reconciliation.match({
      rowId: foreign.id,
      allocations: [{ lineId: euro.id, amountMinor: 9500 }],
    });
    expect(await owner.ledger.entries.get({ id: sale.id })).toMatchObject({
      reconciliation: "matched",
      lines: expect.arrayContaining([
        expect.objectContaining({ id: usd.id, amountMinor: 10_000, reconciledMinor: 10_000 }),
      ]),
    });
    expect(await owner.ledger.entries.get({ id: fx.id })).toMatchObject({
      reconciliation: "matched",
      lines: expect.arrayContaining([
        expect.objectContaining({ id: euro.id, baseMinor: 12_000, reconciledMinor: 9500 }),
      ]),
    });
    const reversal = await owner.ledger.reverse({
      id: sale.id,
      postedOn: "2024-04-03",
      reason: "Returned funds",
    });
    const reversalLine = reversal.lines.find((line) => line.accountId === bank.id)!;
    await reconciliation.match({
      rowId: reversed.id,
      allocations: [{ lineId: reversalLine.id, amountMinor: -10_000 }],
    });
    expect(await owner.ledger.entries.get({ id: sale.id })).toMatchObject({
      reversedById: reversal.id,
      reconciliation: "matched",
    });
    expect(await reconciliation.list({ accountId: bank.id, status: "unmatched" })).toMatchObject({
      total: 0,
      unmatchedTotals: [],
    });
    await reconciliation.unmatch({ rowId: first.id });
    expect(await owner.ledger.entries.get({ id: fee.id })).toMatchObject({
      reconciliation: "unmatched",
      lines: fee.lines,
    });
    expect(await owner.ledger.entries.get({ id: sale.id })).toMatchObject({
      reconciliation: "partial",
    });
    expect(await reconciliation.list({ accountId: bank.id, status: "matched" })).toMatchObject({
      total: 3,
      unmatchedTotals: [{ currency: "USD", count: 1, netMinor: "5500" }],
    });
  });

  it("checks permissions, workspace, competing allocations and both closed months", async () => {
    const { owner, bank, post, reconciliation, join } = await bankAgency();
    const foreign = await bankAgency();
    const developer = await join("developer", ["developer"]);
    const viewer = await join("viewer", ["cfo"]);
    const cfo = (await owner.role.list()).find((role) => role.preset === "cfo")!;
    await owner.role.update({ id: cfo.id, permissions: ["ledger.view"] });
    const entry = await post("2024-05-01", 700, "May receipt");
    const bankLine = entry.lines.find((line) => line.accountId === bank.id)!;
    const csv = statement(
      "2024-06-01,7,Clears June,USD,,first",
      "2024-06-01,7,Other June receipt,USD,,other",
    );
    await reconciliation.import({ accountId: bank.id, csv });
    const rows = (await reconciliation.list({ accountId: bank.id })).rows;
    const match = (rowId: string) => ({
      rowId,
      allocations: [{ lineId: bankLine.id, amountMinor: 700 }],
    });
    expect(await errorCode(foreign.reconciliation.match(match(rows[0].id)))).toBe("NOT_FOUND");
    expect(await errorCode(developer.api.ledger.reconciliation.list({ accountId: bank.id }))).toBe(
      "FORBIDDEN",
    );
    expect((await viewer.api.ledger.reconciliation.list({ accountId: bank.id })).total).toBe(2);
    expect(await errorCode(viewer.api.ledger.reconciliation.match(match(rows[0].id)))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(viewer.api.ledger.reconciliation.import({ accountId: bank.id, csv })),
    ).toBe("FORBIDDEN");

    const attempts = await Promise.allSettled(
      rows.map((row) => reconciliation.match(match(row.id))),
    );
    expect(attempts.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    const matched = (await reconciliation.list({ accountId: bank.id, status: "matched" })).rows[0];
    const unmatched = rows.find((row) => row.id !== matched.id)!;
    const may = await owner.period.close({ month: "2024-05" });
    expect(await errorCode(reconciliation.unmatch({ rowId: matched.id }))).toBe("CONFLICT");
    await owner.period.reopen({ month: "2024-05", reason: "Review remaining receipts" });
    await reconciliation.unmatch({ rowId: matched.id });
    const mayAgain = await owner.period.close({ month: "2024-05" });
    expect(mayAgain.sha256).toBe(may.sha256);
    expect(await errorCode(reconciliation.match(match(unmatched.id)))).toBe("CONFLICT");
    await owner.period.reopen({ month: "2024-05", reason: "Review remaining receipts" });
    await owner.period.close({ month: "2024-06" });
    expect(await errorCode(reconciliation.match(match(unmatched.id)))).toBe("CONFLICT");
    expect(await owner.ledger.entries.get({ id: entry.id })).toEqual(entry);
  });
});
