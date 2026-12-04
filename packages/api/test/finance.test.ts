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

/** A 1,000 USD invoice booked at 280 PKR. */
async function booked() {
  const team = await pakistaniAgency();
  await team.owner.fx.set({ currency: "USD", on: day(-30), rate: "280" });
  const draft = await team.owner.invoice.create({
    companyId: team.oro.id,
    currency: "USD",
    lines: [{ description: "App", quantity: 1, unitPriceMinor: 100_000 }],
  });
  await team.owner.invoice.send({ id: draft.id, issuedOn: day(-20) });
  return { ...team, invoiceId: draft.id };
}

describe("payment routes", () => {
  /** Withheld by the client, the platform's cut, a withdrawal, converted at 282, a bank fee. */
  const legs = [
    { kind: "withholding", currency: "USD", amountMinor: 3000 },
    { kind: "platform_fee", currency: "USD", amountMinor: 9700 },
    { kind: "withdrawal_fee", currency: "USD", amountMinor: 300 },
    { kind: "conversion", toCurrency: "PKR", toMinor: 24_534_000 },
    { kind: "transfer_fee", currency: "PKR", amountMinor: 20_000 },
  ] as const;

  it("posts each leg to its own account, the net to the bank and the rest to FX", async () => {
    const { owner, invoiceId, ws } = await booked();
    const page = await owner.payment.record({
      invoiceId,
      amountMinor: 100_000,
      receivedOn: day(-1),
      route: "Platform → Wallet → Bank",
      legs: [...legs],
      net: { currency: "PKR", amountMinor: 24_514_000 },
    });
    const [paid] = page.payments;
    expect(paid.net).toEqual({ currency: "PKR", amountMinor: 24_514_000 });
    expect(paid.legs.map((one) => [one.kind, one.baseMinor])).toEqual([
      ["withholding", 846_000],
      ["platform_fee", 2_735_400],
      ["withdrawal_fee", 84_600],
      ["conversion", 24_534_000],
      ["transfer_fee", 20_000],
    ]);
    expect(paid.legs[3].rate).toBe("282");
    // Worth 282,000 PKR on the way in, booked at 280,000: a gain of 2,000 PKR.
    expect(paid.fxBaseMinor).toBe(200_000);
    expect(page.state).toBe("paid");

    const lines = (await linesOf(ws.id)).filter((one) => one.source === "payment");
    const byCode = (code: string) => lines.filter((one) => one.code === code);
    expect(byCode("withholding_receivable")[0]).toMatchObject({
      currency: "USD",
      amountMinor: 3000,
    });
    expect(byCode("fees_platform")[0]).toMatchObject({ currency: "USD", amountMinor: 9700 });
    expect(
      byCode("fees_transaction")
        .map((one) => one.currency)
        .toSorted(),
    ).toEqual(["PKR", "USD"]);
    expect(byCode("bank")[0]).toMatchObject({ currency: "PKR", amountMinor: 24_514_000 });
    expect(byCode("fx")[0]).toMatchObject({ currency: "PKR", baseMinor: -200_000 });
    // The legs add up to the gross: what left the client equals what the route accounts for.
    expect(lines.reduce((sum, one) => sum + one.baseMinor, 0)).toBe(0);
  });

  it("refuses legs that do not add up, or a net that is not what they leave", async () => {
    const { owner, invoiceId } = await booked();
    const record = (body: Partial<Parameters<typeof owner.payment.record>[0]>) =>
      errorCode(owner.payment.record({ invoiceId, amountMinor: 100_000, ...body }));
    // A fee in PKR before the money is PKR.
    expect(
      await record({ legs: [{ kind: "platform_fee", currency: "PKR", amountMinor: 1 }] }),
    ).toBe("BAD_REQUEST");
    // A fee taking everything.
    expect(
      await record({ legs: [{ kind: "platform_fee", currency: "USD", amountMinor: 100_000 }] }),
    ).toBe("BAD_REQUEST");
    // Converting only part of it.
    expect(
      await record({
        legs: [
          {
            kind: "conversion",
            currency: "USD",
            amountMinor: 50_000,
            toCurrency: "PKR",
            toMinor: 1,
          },
        ],
      }),
    ).toBe("BAD_REQUEST");
    expect(
      await record({ legs: [...legs], net: { currency: "PKR", amountMinor: 24_514_001 } }),
    ).toBe("BAD_REQUEST");
  });

  it("needs payment.fees.record for legs", async () => {
    const { invoiceId, join } = await booked();
    const team = await join("bookkeeper", ["bookkeeper"]);
    expect(
      await errorCode(
        team.api.payment.record({ invoiceId, amountMinor: 10_000, legs: [...legs].slice(0, 1) }),
      ),
    ).toBe("no error");
    const recorder = await join("recorder", ["sales_lead"]);
    expect(
      await errorCode(
        recorder.api.payment.record({
          invoiceId,
          amountMinor: 10_000,
          legs: [...legs].slice(0, 1),
        }),
      ),
    ).toBe("FORBIDDEN");
  });
});

describe("the ledger's chart, entries and months", () => {
  it("seeds an editable chart, posts manual entries and reverses them", async () => {
    const { owner } = await pakistaniAgency();
    expect((await owner.ledger.accounts.seed({ template: "agency_pk" })).added).toBeGreaterThan(20);
    // Seeding again adds nothing.
    expect((await owner.ledger.accounts.seed({ template: "agency_pk" })).added).toBe(0);
    const accounts = await owner.ledger.accounts.list();
    const bank = accounts.find((one) => one.code === "bank")!;
    const legal = accounts.find((one) => one.code === "exp:legal")!;
    const hosting = accounts.find((one) => one.code === "exp:hosting")!;
    const renamed = await owner.ledger.accounts.update({ id: bank.id, path: "Assets:Bank:Main" });
    expect(renamed.path).toBe("Assets:Bank:Main");
    expect(
      await errorCode(owner.ledger.accounts.update({ id: bank.id, path: "Income:Bank" })),
    ).toBe("BAD_REQUEST");
    const card = await owner.ledger.accounts.create({ path: "Liabilities:Card", cash: true });
    expect(card.kind).toBe("liability");

    // Hosting needs a receipt; legal is made not to.
    await owner.ledger.accounts.update({ id: legal.id, receiptRequired: false });
    const lines = (account: string) => [
      { accountId: account, currency: "PKR", amountMinor: 150_000 },
      { accountId: card.id, currency: "PKR", amountMinor: -150_000 },
    ];
    expect(
      await errorCode(
        owner.ledger.post({ postedOn: day(0), memo: "Server", lines: lines(hosting.id) }),
      ),
    ).toBe("BAD_REQUEST");
    const withReceipt = await owner.ledger.post({
      postedOn: day(0),
      memo: "Server",
      payee: "A host",
      lines: lines(hosting.id),
      receipts: [new File(["%PDF-1.4 receipt"], "server.pdf", { type: "application/pdf" })],
    });
    expect(withReceipt.code).toMatch(/^JE-\d{4}-\d{2}-\d{3}$/);
    expect(withReceipt.receipts).toHaveLength(1);
    expect(withReceipt.missingReceipt).toBe(false);
    const advice = await owner.ledger.post({
      postedOn: day(0),
      memo: "Advice",
      lines: lines(legal.id),
    });

    // A USD charge on a PKR card, recorded as the exact PKR settled.
    const usd = await owner.ledger.post({
      postedOn: day(0),
      memo: "Domain",
      lines: [
        { accountId: legal.id, currency: "USD", amountMinor: 1081 },
        { accountId: card.id, currency: "PKR", amountMinor: -301_587 },
      ],
    });
    expect(usd.lines.find((one) => one.currency === "USD")?.baseMinor).toBe(301_587);

    const reversed = await owner.ledger.reverse({ id: advice.id, reason: "Posted twice" });
    expect(reversed.reversesId).toBe(advice.id);
    expect(reversed.lines.map((one) => one.amountMinor).toSorted((a, b) => a - b)).toEqual([
      -150_000, 150_000,
    ]);
    expect(await errorCode(owner.ledger.reverse({ id: advice.id, reason: "Again" }))).toBe(
      "CONFLICT",
    );
    expect((await owner.ledger.entries.get({ id: advice.id })).reversedById).toBe(reversed.id);
    // An unbalanced entry never posts.
    expect(
      await errorCode(
        owner.ledger.post({
          postedOn: day(0),
          memo: "Off",
          lines: [
            { accountId: legal.id, currency: "PKR", amountMinor: 100 },
            { accountId: card.id, currency: "PKR", amountMinor: -99 },
          ],
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("closes a month with a hash, refuses posting in it, and reopens only with a reason", async () => {
    const { owner, join } = await pakistaniAgency();
    await owner.ledger.accounts.seed({ template: "agency" });
    const accounts = await owner.ledger.accounts.list();
    const bank = accounts.find((one) => one.code === "bank")!;
    const capital = accounts.find((one) => one.code === "capital")!;
    const lastMonth = new Date();
    lastMonth.setUTCDate(1);
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
    const early = lastMonth.toISOString().slice(0, 10);
    const month = early.slice(0, 7);
    const entry = {
      postedOn: early,
      memo: "Capital paid in",
      lines: [
        { accountId: bank.id, currency: "PKR", amountMinor: 5_000_000 },
        { accountId: capital.id, currency: "PKR", amountMinor: -5_000_000 },
      ],
    };
    await owner.ledger.post(entry);
    const bookkeeper = await join("keeper", ["bookkeeper"]);
    const cfo = await join("cfo", ["cfo"]);
    expect(await errorCode(bookkeeper.api.period.close({ month }))).toBe("FORBIDDEN");
    const closed = await cfo.api.period.close({ month });
    expect(closed).toMatchObject({ closed: true, changed: false, entries: 1 });
    expect(closed.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Nothing more posts in it, through the API or straight into the database.
    expect(await errorCode(owner.ledger.post(entry))).toBe("CONFLICT");
    expect(await errorCode(cfo.api.period.close({ month }))).toBe("CONFLICT");
    // Reopening is the owner's, with a reason.
    expect(await errorCode(cfo.api.period.reopen({ month, reason: "Missed a bill" }))).toBe(
      "FORBIDDEN",
    );
    expect(await errorCode(owner.period.reopen({ month, reason: "" }))).toBe("BAD_REQUEST");
    const reopened = await owner.period.reopen({ month, reason: "Missed a bill" });
    expect(reopened.closed).toBe(false);
    expect(reopened.history.map((one) => [one.action, one.reason])).toEqual([
      ["close", ""],
      ["reopen", "Missed a bill"],
    ]);
    await owner.ledger.post(entry);
    // Closing again keeps a new hash, since the month changed.
    expect((await cfo.api.period.close({ month })).sha256).not.toBe(closed.sha256);
  });

  it("hides sensitive accounts and their lines from a bookkeeper", async () => {
    const { owner, join } = await pakistaniAgency();
    await owner.ledger.accounts.seed({ template: "agency" });
    const accounts = await owner.ledger.accounts.list();
    const bank = accounts.find((one) => one.code === "bank")!;
    const draws = accounts.find((one) => one.code === "draws")!;
    expect(draws.sensitive).toBe(true);
    const drawn = await owner.ledger.post({
      postedOn: day(0),
      memo: "Partner draw",
      lines: [
        { accountId: draws.id, currency: "PKR", amountMinor: 100_000 },
        { accountId: bank.id, currency: "PKR", amountMinor: -100_000 },
      ],
    });
    const bookkeeper = await join("keeper", ["bookkeeper"]);
    const seen = await bookkeeper.api.ledger.accounts.list();
    expect(seen.some((one) => one.sensitive)).toBe(false);
    expect(seen.find((one) => one.code === "bank")?.baseMinor).toBe(-100_000);
    const entry = await bookkeeper.api.ledger.entries.get({ id: drawn.id });
    expect(entry.lines.map((one) => one.path)).toEqual(["Assets:Bank"]);
    // Nor can they post to one.
    expect(
      await errorCode(
        bookkeeper.api.ledger.post({
          postedOn: day(0),
          memo: "Sneak",
          lines: [
            { accountId: draws.id, currency: "PKR", amountMinor: 1 },
            { accountId: bank.id, currency: "PKR", amountMinor: -1 },
          ],
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("books an advance as a liability until it is recognised, when set to", async () => {
    const { owner, oro, ws } = await pakistaniAgency();
    await owner.finance.setup({ advances: "liability" });
    const draft = await owner.invoice.create({
      companyId: oro.id,
      currency: "PKR",
      advance: true,
      lines: [{ description: "Deposit", quantity: 1, unitPriceMinor: 500_000 }],
    });
    await owner.invoice.send({ id: draft.id });
    const held = (await linesOf(ws.id)).filter((one) => one.code === "advances");
    expect(held.map((one) => one.amountMinor)).toEqual([-500_000]);
    const page = await owner.invoice.recognise({ id: draft.id });
    expect(page.recognisedAt).not.toBeNull();
    const after = await linesOf(ws.id);
    expect(
      after.filter((one) => one.code === "advances").reduce((a, b) => a + b.amountMinor, 0),
    ).toBe(0);
    expect(
      after.filter((one) => one.code === "income").reduce((a, b) => a + b.amountMinor, 0),
    ).toBe(-500_000);
    expect(await errorCode(owner.invoice.recognise({ id: draft.id }))).toBe("CONFLICT");
  });
});

const receipt = () => new File(["%PDF-1.4 receipt"], "receipt.pdf", { type: "application/pdf" });

describe("expenses, bills and subscriptions", () => {
  it("claims with a receipt, refuses self-approval, and owes a member who paid until reimbursed", async () => {
    const { owner, join, ws } = await pakistaniAgency();
    await owner.ledger.accounts.seed({ template: "agency_pk" });
    const developer = await join("dev", ["developer"]);
    const coo = await join("coo", ["coo"]);
    const claim = await developer.api.expense.submit({
      spentOn: day(-3),
      vendor: "A host",
      description: "Staging server",
      currency: "PKR",
      totalMinor: 450_000,
      receipt: receipt(),
    });
    expect(claim).toMatchObject({ status: "submitted", paidBy: { id: developer.id } });
    // A developer sees their own claim only, and cannot approve.
    expect((await developer.api.expense.list()).map((one) => one.id)).toEqual([claim.id]);
    expect(await errorCode(developer.api.expense.approve({ id: claim.id }))).toBe("FORBIDDEN");

    // The COO's own claim cannot be approved by the COO.
    const coos = await coo.api.expense.submit({
      spentOn: day(-2),
      vendor: "Printer",
      currency: "PKR",
      totalMinor: 10_000,
      receipt: receipt(),
    });
    expect(await errorCode(coo.api.expense.approve({ id: coos.id }))).toBe("FORBIDDEN");

    const hosting = (await owner.ledger.accounts.list()).find((one) => one.code === "exp:hosting")!;
    const approved = await coo.api.expense.approve({ id: claim.id, accountId: hosting.id });
    expect(approved.status).toBe("approved");
    const lines = (await linesOf(ws.id)).filter((one) => one.source === "expense");
    expect(lines.find((one) => one.amountMinor > 0)?.path).toBe("Expenses:Hosting");
    expect(lines.find((one) => one.amountMinor < 0)?.path).toMatch(/^Liabilities:Due to:/);
    // The receipt went with it.
    const entry = await owner.ledger.entries.get({ id: approved.entryId! });
    expect(entry.receipts).toHaveLength(1);
    expect(await errorCode(coo.api.expense.approve({ id: claim.id }))).toBe("CONFLICT");

    const bookkeeper = await join("keeper", ["bookkeeper"]);
    const paid = await bookkeeper.api.expense.reimburse({ id: claim.id });
    expect(paid.status).toBe("reimbursed");
    const dueTo = (await linesOf(ws.id)).filter((one) =>
      one.path.startsWith("Liabilities:Due to:"),
    );
    expect(dueTo.reduce((sum, one) => sum + one.baseMinor, 0)).toBe(0);
  });

  it("records a vendor bill as owed, and pays it with tax withheld", async () => {
    const { owner, ws } = await pakistaniAgency();
    await owner.ledger.accounts.seed({ template: "agency_pk" });
    const legal = (await owner.ledger.accounts.list()).find((one) => one.code === "exp:legal")!;
    const bill = await owner.bill.create({
      vendor: "A lawyer",
      number: "L-17",
      issuedOn: day(-10),
      dueOn: day(5),
      currency: "PKR",
      totalMinor: 2_000_000,
      accountId: legal.id,
      receipt: receipt(),
    });
    expect(bill).toMatchObject({ status: "open", overdue: false });
    const paid = await owner.bill.pay({ id: bill.id, withheldMinor: 200_000 });
    expect(paid.status).toBe("paid");
    const lines = await linesOf(ws.id);
    expect(lines.filter((one) => one.code === "withholding_payable")[0].amountMinor).toBe(-200_000);
    expect(
      lines.filter((one) => one.code === "payable").reduce((a, b) => a + b.amountMinor, 0),
    ).toBe(0);
    expect(await errorCode(owner.bill.pay({ id: bill.id }))).toBe("CONFLICT");
  });

  it("keeps subscriptions with what each costs a month", async () => {
    const { owner } = await pakistaniAgency();
    const list = await owner.subscription.save({
      vendor: "A cloud",
      currency: "USD",
      amountMinor: 12_000,
      cadence: "yearly",
      nextOn: day(20),
    });
    expect(list[0]).toMatchObject({ vendor: "A cloud", monthlyMinor: 1000, active: true });
  });
});

describe("tax as data", () => {
  it("follows Pakistan's pack: withholding by filer status, deposits, the cash limit, the calendar", async () => {
    const { owner, oro } = await pakistaniAgency();
    await owner.finance.setup({ taxCountry: "PK" });
    await owner.ledger.accounts.seed({ template: "agency_pk" });
    // Unknown status is taken as a non-filer, at the higher rate.
    const unknown = await owner.tax.withholding({
      code: "wht_services",
      amountMinor: 1_000_000,
      companyId: oro.id,
    });
    expect(unknown).toMatchObject({ status: "non_filer", rate: "20", withheldMinor: 200_000 });
    await owner.tax.setStatus({ companyId: oro.id, status: "filer" });
    const filer = await owner.tax.withholding({
      code: "wht_services",
      amountMinor: 1_000_000,
      companyId: oro.id,
    });
    expect(filer).toMatchObject({ status: "filer", withheldMinor: 100_000 });
    expect(filer.notice).toMatch(/Not tax advice/);

    // Withheld from a vendor, then deposited against a challan.
    const legal = (await owner.ledger.accounts.list()).find((one) => one.code === "exp:legal")!;
    const bill = await owner.bill.create({
      vendor: "Oro Coffee",
      vendorCompanyId: oro.id,
      issuedOn: day(-5),
      dueOn: day(0),
      currency: "PKR",
      totalMinor: 1_000_000,
      accountId: legal.id,
      receipt: receipt(),
    });
    await owner.bill.pay({ id: bill.id, withheldMinor: filer.withheldMinor });
    expect((await owner.tax.summary()).withholdingPayableMinor).toBe(100_000);
    await owner.tax.deposit({ amountMinor: 100_000, reference: "CPR-0001" });
    const summary = await owner.tax.summary();
    expect(summary.withholdingPayableMinor).toBe(0);
    expect(summary.upcoming.length).toBeGreaterThan(0);
    expect(summary.cashLimit).toEqual({ currency: "PKR", minor: 25_000_000 });

    // A cash expense above the limit carries a warning, never a block.
    const cash = (await owner.ledger.accounts.list()).find((one) => one.code === "cash")!;
    const big = await owner.expense.submit({
      spentOn: day(0),
      vendor: "A shop",
      currency: "PKR",
      totalMinor: 30_000_000,
      paidBy: { accountId: cash.id },
      receipt: receipt(),
    });
    expect(big.warning).toMatch(/cash above PKR 250,000/);

    // The calendar goes on the task list once.
    const first = await owner.tax.createTasks({ months: 2 });
    expect(first.added.length).toBeGreaterThan(0);
    // Each duty is a task due on its day, with the duty's name as its title.
    const tasks = (await owner.inbox.list()).items;
    expect(tasks.length).toBe(first.added.length);
    expect(tasks.every((one) => one.dueOn !== null && !one.title.includes("(due"))).toBe(true);
    expect((await owner.tax.createTasks({ months: 2 })).added).toEqual([]);
  });
});

describe("statements and the dashboard", () => {
  it("reads correct statements from a small fixture", async () => {
    const { owner, oro, join } = await pakistaniAgency();
    await owner.ledger.accounts.seed({ template: "agency_pk" });
    const accounts = await owner.ledger.accounts.list();
    const id = (code: string) => accounts.find((one) => one.code === code)!.id;
    const year = day(0).slice(0, 4);
    const on = (month: string, dayOf: string) => {
      const date = `${year}-${month}-${dayOf}`;
      return date > day(0) ? day(0) : date;
    };
    await owner.fx.set({ currency: "USD", on: `${year}-01-01`, rate: "280" });
    // Partners put in 1,000,000 PKR.
    await owner.ledger.post({
      postedOn: on("01", "05"),
      memo: "Capital",
      lines: [
        { accountId: id("bank"), currency: "PKR", amountMinor: 100_000_000 },
        { accountId: id("capital"), currency: "PKR", amountMinor: -100_000_000 },
      ],
    });
    // An invoice of 1,000 USD (280,000 PKR), paid through a platform, converted at 282.
    const draft = await owner.invoice.create({
      companyId: oro.id,
      currency: "USD",
      lines: [{ description: "Build", quantity: 1, unitPriceMinor: 100_000 }],
    });
    await owner.invoice.send({ id: draft.id, issuedOn: on("01", "10") });
    await owner.payment.record({
      invoiceId: draft.id,
      amountMinor: 100_000,
      receivedOn: on("01", "20"),
      route: "Platform",
      legs: [
        { kind: "platform_fee", currency: "USD", amountMinor: 10_000 },
        { kind: "conversion", toCurrency: "PKR", toMinor: 25_380_000 },
      ],
    });
    // Hosting paid from the bank: 50,000 PKR.
    await owner.ledger.post({
      postedOn: on("01", "25"),
      memo: "Hosting",
      lines: [
        { accountId: id("exp:legal"), currency: "PKR", amountMinor: 5_000_000 },
        { accountId: id("bank"), currency: "PKR", amountMinor: -5_000_000 },
      ],
      receipts: [receipt()],
    });
    // A second invoice, unpaid and late.
    const late = await owner.invoice.create({
      companyId: oro.id,
      currency: "PKR",
      lines: [{ description: "Support", quantity: 1, unitPriceMinor: 10_000_000 }],
    });
    await owner.invoice.send({ id: late.id, issuedOn: day(-50), dueOn: day(-40) });

    const from = `${year}-01-01`;
    const pl = await owner.report.statement({ kind: "pl", from, to: day(0) });
    // Income: 280,000 invoiced + 100,000 late invoice + 2,000 FX gain (282,000 − 280,000).
    expect(pl.sections[0].totalMinor).toBe(28_000_000 + 10_000_000 + 200_000);
    // Expenses: the platform fee (100 USD at 282 = 28,200) and 50,000 legal.
    expect(pl.sections[1].totalMinor).toBe(2_820_000 + 5_000_000);
    expect(pl.totals[0]).toEqual({ label: "Profit", minor: 38_200_000 - 7_820_000 });

    const balance = await owner.report.statement({ kind: "balance", to: day(0) });
    expect(balance.totals.find((one) => one.label === "Difference")?.minor).toBe(0);
    expect(balance.sections[0].totalMinor).toBe(100_000_000 + 25_380_000 - 5_000_000 + 10_000_000);
    expect(balance.hidden).toBe(false);

    const trial = await owner.report.statement({ kind: "trial", to: day(0) });
    expect(trial.totals[0].minor).toBe(0);
    expect(trial.sections[0].totalMinor).toBe(trial.sections[1].totalMinor);

    const cash = await owner.report.statement({ kind: "cashflow", from, to: day(0) });
    const total = (label: string) => cash.totals.find((one) => one.label === label)!.minor;
    expect(total("Closing cash")).toBe(total("Opening cash") + total("Net cash flow"));
    expect(cash.sections[0].rows.find((one) => one.path === "From clients")?.minor).toBe(
      25_380_000,
    );

    const aging = await owner.report.aging();
    expect(aging.buckets.find((one) => one.bucket === "31-60")?.minor).toBe(10_000_000);
    expect(aging.invoices).toHaveLength(1);

    const routes = await owner.report.routes({ from, to: day(0) });
    expect(routes.routes[0]).toMatchObject({
      route: "Platform",
      feesMinor: 2_820_000,
      fxMinor: 200_000,
      netMinor: 25_380_000,
      feeBasisPoints: 1000,
    });

    // Revenue against a target in USD, the reporting currency.
    const target = await owner.target.set({ year: Number(year), amountMinor: 1_200_000 });
    expect(target).toMatchObject({ currency: "USD", targetMinor: 1_200_000, actualMinor: 100_000 });
    const overview = await owner.report.overview();
    expect(overview.cashTotalMinor).toBe(100_000_000 + 25_380_000 - 5_000_000);
    expect(overview.owedToUsMinor).toBe(10_000_000);
    expect(overview.overdueMinor).toBe(10_000_000);

    // A bookkeeper reads the figures without partner capital, and is told so.
    const bookkeeper = await join("keeper", ["bookkeeper"]);
    const theirs = await bookkeeper.api.report.statement({ kind: "balance", to: day(0) });
    expect(theirs.hidden).toBe(true);
    expect(theirs.sections[2].rows.some((one) => one.path === "Equity:Capital")).toBe(false);
    // A developer reads none of it.
    const developer = await join("dev", ["developer"]);
    expect(await errorCode(developer.api.report.overview())).toBe("FORBIDDEN");
  });
});

describe("exports and the ledger-cli journal", () => {
  /** A made-up journal in the style of a plain-text ledger kept in Git. */
  const SAMPLE = `; A sample ledger
commodity PKR
    format 1,000.00 PKR
D 1,000.00 PKR

include 2026/01-january.journal
`;
  const JANUARY = `2026-01-05 (TXN-2026-01-001) Registrar | Name registration
    ; invoice: 2026/records/2026-01-05-registrar.pdf
    ; ref: TID 4471
    Expenses:Fees:Regulatory        1,525.00 PKR
    Liabilities:Due to:Partner A       -1,525.00 PKR

2026-01-09 (TXN-2026-01-002) A domain shop | Domain renewal
    Expenses:Domains                10.81 USD @@ 3,015.87 PKR
    Liabilities:Due to:Partner B

~ Monthly
    Expenses:Hosting   100.00 PKR
    Assets:Bank       -100.00 PKR

2026-01-20 * (TXN-2026-01-003) Partner A | Capital paid in
    Assets:Bank:Main         50,000.00 PKR
    Equity:Capital:Partner A
`;
  const files = [
    { name: "main.journal", text: SAMPLE },
    { name: "2026/01-january.journal", text: JANUARY },
  ];

  it("imports a journal once, keeps codes, receipts named and prices exact, and skips forecasts", async () => {
    const { owner, ws } = await pakistaniAgency();
    const dry = await owner.ledger.import.journal({ files, dryRun: true });
    expect(dry).toMatchObject({ posted: 3, skipped: 1 });
    expect((await linesOf(ws.id)).length).toBe(0);
    const done = await owner.ledger.import.journal({ files });
    expect(done).toMatchObject({ posted: 3, alreadyThere: 0, skipped: 1 });
    const again = await owner.ledger.import.journal({ files });
    expect(again).toMatchObject({ posted: 0, alreadyThere: 3 });
    const entries = await owner.ledger.entries.list();
    const domain = entries.find((one) => one.code === "TXN-2026-01-002")!;
    expect(domain.lines.find((one) => one.currency === "USD")).toMatchObject({
      amountMinor: 1081,
      baseMinor: 301_587,
    });
    const first = entries.find((one) => one.code === "TXN-2026-01-001")!;
    expect(first).toMatchObject({
      payee: "Registrar",
      memo: "Name registration",
      reference: "TID 4471",
    });
    expect(first.receipts).toEqual([
      expect.objectContaining({ fileName: "2026/records/2026-01-05-registrar.pdf", stored: false }),
    ]);
    const accounts = await owner.ledger.accounts.list();
    expect(accounts.find((one) => one.path === "Equity:Capital:Partner A")?.sensitive).toBe(true);
  });

  it("exports a journal that imports into a new workspace and exports to the same text", async () => {
    const { owner, oro } = await pakistaniAgency();
    await owner.ledger.accounts.seed({ template: "agency_pk" });
    await owner.ledger.import.journal({ files });
    // Something the app itself posted, with a conversion on the way in.
    await owner.fx.set({ currency: "USD", on: "2026-01-01", rate: "280" });
    const draft = await owner.invoice.create({
      companyId: oro.id,
      currency: "USD",
      lines: [{ description: "Build", quantity: 1, unitPriceMinor: 100_000 }],
    });
    await owner.invoice.send({ id: draft.id, issuedOn: "2026-02-01" });
    await owner.payment.record({
      invoiceId: draft.id,
      amountMinor: 100_000,
      receivedOn: "2026-02-10",
      legs: [
        { kind: "platform_fee", currency: "USD", amountMinor: 10_000 },
        { kind: "conversion", toCurrency: "PKR", toMinor: 25_380_000 },
      ],
    });
    const exported = await (await owner.export.journal({ format: "ledger" })).text();
    expect(exported).toContain("@@ 3015.87 PKR");
    expect(exported).toContain("account Equity:Capital:Partner A  ; type: E, sensitive: true");

    const fresh = await pakistaniAgency();
    const imported = await fresh.owner.ledger.import.journal({
      files: [{ name: "export.journal", text: exported }],
    });
    expect(imported.problems).toEqual([]);
    const again = await (await fresh.owner.export.journal({ format: "ledger" })).text();
    expect(again).toBe(exported);
    // And the books agree, account by account.
    const before = await owner.report.statement({ kind: "trial", to: "2026-12-31" });
    const after = await fresh.owner.report.statement({ kind: "trial", to: "2026-12-31" });
    const flat = (one: typeof before) =>
      one.sections.flatMap((s) => s.rows.map((r) => `${r.path} ${r.minor}`)).toSorted();
    expect(flat(after)).toEqual(flat(before));
  });

  it("exports statements as CSV, Excel and PDF, for those allowed", async () => {
    const { owner, join } = await pakistaniAgency();
    await owner.ledger.import.journal({ files });
    const csvFile = await owner.export.statement({
      kind: "balance",
      format: "csv",
      to: "2026-12-31",
    });
    const text = await csvFile.text();
    expect(text).toContain("Balance sheet");
    expect(text).toContain("Assets:Bank:Main,50000");
    const xlsx = new Uint8Array(
      await (
        await owner.export.statement({
          kind: "pl",
          format: "xlsx",
          from: "2026-01-01",
          to: "2026-12-31",
        })
      ).arrayBuffer(),
    );
    expect([xlsx[0], xlsx[1]]).toEqual([0x50, 0x4b]);
    const pdf = new Uint8Array(
      await (
        await owner.export.statement({
          kind: "pl",
          format: "pdf",
          from: "2026-01-01",
          to: "2026-12-31",
        })
      ).arrayBuffer(),
    );
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    const bookkeeper = await join("keeper", ["bookkeeper"]);
    expect(await errorCode(bookkeeper.api.export.journal({}))).toBe("FORBIDDEN");
    const observer = await join("observer", ["observer"]);
    expect(await errorCode(observer.api.export.statement({ kind: "pl" }))).toBe("FORBIDDEN");
  });
});
