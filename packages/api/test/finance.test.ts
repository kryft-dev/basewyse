// Finance on the ledger (ADR 0001, amended for base currency): base and reporting currencies,
// exchange rates, and the realised gain or loss when an invoice in another currency is settled.
import { journalEntry, journalLine, ledgerAccount } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);

/** A calendar day `days` from today, as the API takes it. */
export const day = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** An agency keeping its books in PKR and setting targets in USD, with a client to invoice. */
export async function pakistaniAgency() {
  const team = await agency();
  await team.owner.finance.setup({ baseCurrency: "PKR", reportingCurrency: "USD" });
  const oro = await team.owner.company.create({ name: "Oro Coffee" });
  return { ...team, oro };
}

/** Every line of the workspace's entries, with its account's code. */
export async function linesOf(workspaceId: string) {
  return database.db
    .select({
      entryId: journalLine.entryId,
      code: ledgerAccount.code,
      path: ledgerAccount.path,
      currency: journalLine.currency,
      amountMinor: journalLine.amountMinor,
      baseMinor: journalLine.baseMinor,
      source: journalEntry.source,
    })
    .from(journalLine)
    .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
    .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
    .where(eq(journalLine.workspaceId, workspaceId));
}

/** Each entry's sum in base, and in each currency, from the database. */
export async function balances(workspaceId: string) {
  return database.db.execute<{ entry_id: string; currency: string; total: string; base: string }>(
    sql`select entry_id, currency, sum(amount_minor)::text as total, sum(base_minor)::text as base
        from journal_line where workspace_id = ${workspaceId} group by grouping sets ((entry_id), (entry_id, currency))`,
  );
}

describe("base and reporting currencies", () => {
  it("sets up the books, and fixes the base currency once anything is posted", async () => {
    const { owner, oro } = await pakistaniAgency();
    expect(await owner.finance.settings()).toMatchObject({
      baseCurrency: "PKR",
      reportingCurrency: "USD",
      advances: "income",
      baseFixed: false,
    });
    const draft = await owner.invoice.create({
      companyId: oro.id,
      currency: "PKR",
      lines: [{ description: "Work", quantity: 1, unitPriceMinor: 100_000 }],
    });
    await owner.invoice.send({ id: draft.id });
    expect((await owner.finance.settings()).baseFixed).toBe(true);
    expect(await errorCode(owner.finance.setup({ baseCurrency: "USD" }))).toBe("CONFLICT");
    // The reporting currency may still change.
    expect((await owner.finance.setup({ reportingCurrency: "EUR" })).reportingCurrency).toBe("EUR");
  });

  it("needs a rate to value a foreign invoice, and keeps the line's own amount beside it", async () => {
    const { owner, oro, ws } = await pakistaniAgency();
    const draft = await owner.invoice.create({
      companyId: oro.id,
      currency: "USD",
      lines: [{ description: "Design", quantity: 1, unitPriceMinor: 100_000 }],
    });
    expect(await errorCode(owner.invoice.send({ id: draft.id, issuedOn: day(-10) }))).toBe(
      "BAD_REQUEST",
    );
    await owner.fx.set({ currency: "USD", on: day(-20), rate: "278.5" });
    await owner.invoice.send({ id: draft.id, issuedOn: day(-10) });
    const lines = await linesOf(ws.id);
    expect(lines.find((one) => one.code === "receivable")).toMatchObject({
      currency: "USD",
      amountMinor: 100_000,
      baseMinor: 27_850_000,
    });
  });

  it("posts the realised exchange gain or loss when a payment settles at another rate", async () => {
    const { owner, oro, ws } = await pakistaniAgency();
    await owner.fx.set({ currency: "USD", on: day(-30), rate: "280" });
    await owner.fx.set({ currency: "USD", on: day(-5), rate: "282.25" });
    const draft = await owner.invoice.create({
      companyId: oro.id,
      currency: "USD",
      lines: [{ description: "Build", quantity: 1, unitPriceMinor: 300_000 }],
    });
    await owner.invoice.send({ id: draft.id, issuedOn: day(-20) });
    // Booked at 280: 3,000 USD is 840,000 PKR. Paid in three parts at 282.25.
    await owner.payment.record({ invoiceId: draft.id, amountMinor: 100_000, receivedOn: day(-2) });
    await owner.payment.record({ invoiceId: draft.id, amountMinor: 100_001, receivedOn: day(-1) });
    await owner.payment.record({ invoiceId: draft.id, amountMinor: 99_999, receivedOn: day(0) });

    const lines = await linesOf(ws.id);
    const receivable = lines.filter((one) => one.code === "receivable");
    // Paid in full: nothing owed in USD, and nothing carried in PKR either.
    expect(receivable.reduce((sum, one) => sum + one.amountMinor, 0)).toBe(0);
    expect(receivable.reduce((sum, one) => sum + one.baseMinor, 0)).toBe(0);
    // 3,000 USD came in worth 846,750 PKR: a gain of 6,750 PKR, credited to FX.
    const fx = lines.filter((one) => one.code === "fx");
    expect(fx.every((one) => one.currency === "PKR")).toBe(true);
    expect(fx.reduce((sum, one) => sum + one.baseMinor, 0)).toBe(-675_000);
    // Every entry balances in base, and in USD on its own.
    for (const row of await balances(ws.id)) {
      expect(row.currency === null ? row.base : row.currency === "USD" ? row.total : "0").toBe("0");
    }
  });

  it("lets only fx.rates.manage set rates, and never the base currency's own", async () => {
    const { owner, join } = await pakistaniAgency();
    const developer = await join("dev", ["developer"]);
    expect(
      await errorCode(developer.api.fx.set({ currency: "USD", on: day(0), rate: "280" })),
    ).toBe("FORBIDDEN");
    expect(await errorCode(owner.fx.set({ currency: "PKR", on: day(0), rate: "1" }))).toBe(
      "BAD_REQUEST",
    );
    const rate = await owner.fx.set({ currency: "usd", on: day(0), rate: "279.1234" });
    expect(rate).toMatchObject({ currency: "USD", rate: "279.1234000000" });
    // Setting the same day again replaces it.
    await owner.fx.set({ currency: "USD", on: day(0), rate: "279.5" });
    expect((await owner.fx.list({ currency: "USD" })).map((one) => one.rate)).toEqual([
      "279.5000000000",
    ]);
  });
});
