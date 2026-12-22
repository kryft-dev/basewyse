// Money on the double-entry ledger (ADR 0001): invoices, payments, voids and the figures.
import { invoice, journalEntry, journalLine, ledgerAccount, payment } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode, events, reminders } from "./harness.ts";

afterAll(closeAll);

/** A calendar day `days` from today, as the API takes it. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** An agency with a company to invoice, and an admin, a staff member and a client. */
async function books() {
  const team = await agency();
  const admin = await team.join("admin", "admin");
  const staff = await team.join("staff", "staff");
  const client = await team.join("client", "client");
  const oro = await team.owner.company.create({ name: "Oro Coffee" });
  return { ...team, admin, staff, client, oro };
}

const lines = [
  { description: "Design, hours", quantity: 1.5, unitPriceMinor: 10_000 },
  { description: "Hosting", quantity: 1, unitPriceMinor: 5000 },
];

/** The database's reason for refusing a write, as text. */
async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    return cause instanceof Error ? cause.message : String(cause);
  }
  return "no error";
}

describe("the ledger", () => {
  it("refuses an entry that does not balance, in the database itself", async () => {
    const { ws, ownerId, owner } = await agency();
    await owner.finance.setup({ baseCurrency: "USD" });
    // [currency, amount, value in base]: without a value, the database fills one in for a line in
    // the base currency and refuses any other.
    const insertEntry = (amounts: Array<[string, number, number?]>) =>
      database.withWorkspace(ws.id, async (tx) => {
        const [bank] = await tx
          .insert(ledgerAccount)
          .values({
            workspaceId: ws.id,
            code: `t-${crypto.randomUUID()}`,
            path: `Assets:T ${crypto.randomUUID()}`,
            name: "T",
            kind: "asset",
          })
          .returning({ id: ledgerAccount.id });
        const [entry] = await tx
          .insert(journalEntry)
          .values({ workspaceId: ws.id, postedOn: day(0), memo: "test", createdById: ownerId })
          .returning({ id: journalEntry.id });
        for (const [currency, amountMinor, baseMinor] of amounts) {
          await tx.insert(journalLine).values({
            workspaceId: ws.id,
            entryId: entry.id,
            accountId: bank.id,
            currency,
            amountMinor,
            baseMinor: baseMinor ?? sql`null`,
          });
        }
        return entry.id;
      });
    expect(
      await refusal(
        insertEntry([
          ["USD", 100],
          ["USD", -99],
        ]),
      ),
    ).toMatch(/does not balance/);
    // The books are in USD. A line in another currency must say what it
    // is worth in base, and the entry must balance there.
    expect(
      await refusal(
        insertEntry([
          ["USD", 100],
          ["EUR", -100],
        ]),
      ),
    ).toMatch(/needs its value in the base currency USD/);
    expect(
      await refusal(
        insertEntry([
          ["USD", 100],
          ["EUR", -90, -95],
        ]),
      ),
    ).toMatch(/does not balance in the base currency/);
    // A line in the base currency is worth exactly its amount.
    expect(
      await refusal(
        insertEntry([
          ["USD", 100, 90],
          ["EUR", -90, -90],
        ]),
      ),
    ).toMatch(/worth its own amount/);
    // In one foreign currency, it must balance in that currency too, whatever base says.
    expect(
      await refusal(
        insertEntry([
          ["EUR", 100, 110],
          ["EUR", -99, -110],
        ]),
      ),
    ).toMatch(/does not balance in EUR/);
    // A conversion balances in base: 100 USD bought for 92 EUR.
    await insertEntry([
      ["USD", 100],
      ["EUR", -92, -100],
    ]);
    expect(await refusal(insertEntry([]))).toMatch(/at least two lines/);
    expect(
      await refusal(
        insertEntry([
          ["USD", 0],
          ["USD", 0],
        ]),
      ),
    ).toMatch(/amount_check/);
    const id = await insertEntry([
      ["USD", 100],
      ["USD", -100],
    ]);

    // Never changed or deleted, not even by the tables' owner.
    expect(
      await refusal(
        database.db.update(journalLine).set({ amountMinor: 5 }).where(eq(journalLine.entryId, id)),
      ),
    ).toMatch(/never changed/);
    expect(await refusal(database.db.delete(journalEntry).where(eq(journalEntry.id, id)))).toMatch(
      /never changed/,
    );
    // And the app role has no right to try.
    expect(
      await refusal(
        database.withWorkspace(ws.id, (tx) =>
          tx.delete(journalLine).where(eq(journalLine.entryId, id)),
        ),
      ),
    ).toMatch(/permission denied/);
    // Nor can lines be added to an entry once it is posted, even lines that balance.
    const [line] = await database.db.select().from(journalLine).where(eq(journalLine.entryId, id));
    expect(
      await refusal(
        database.withWorkspace(ws.id, (tx) =>
          tx.insert(journalLine).values([
            { ...line, id: undefined, amountMinor: 500, baseMinor: 500 },
            { ...line, id: undefined, amountMinor: -500, baseMinor: -500 },
          ]),
        ),
      ),
    ).toMatch(/already posted/);
    const after = await database.db.select().from(journalLine).where(eq(journalLine.entryId, id));
    expect(after).toHaveLength(2);
  });
});

describe("invoices", () => {
  it("drafts, sends with a number, and posts the receivable", async () => {
    const { owner, oro, ws, ownerId, admin, staff } = await books();
    const before = events.length;
    const draft = await owner.invoice.create({ companyId: oro.id, lines, notes: "Thanks!" });
    expect(draft).toMatchObject({
      state: "draft",
      number: null,
      totalMinor: 20_000,
      dueMinor: 0,
      entries: [],
    });
    expect(draft.lines.map((one) => one.amountMinor)).toEqual([15_000, 5000]);
    // Owners and admins hear about it; staff do not.
    const heard = events.slice(before).find((one) => one.type === "invoice.changed");
    expect(heard).toMatchObject({ workspaceId: ws.id, invoiceId: draft.id });
    expect(heard && "to" in heard ? [...heard.to].sort() : []).toEqual([ownerId, admin.id].sort());
    expect(heard && "to" in heard ? heard.to : []).not.toContain(staff.id);

    const edited = await owner.invoice.update({ id: draft.id, lines: [lines[0]] });
    expect(edited.totalMinor).toBe(15_000);
    await owner.invoice.update({ id: draft.id, lines });

    const sent = await owner.invoice.send({ id: draft.id });
    expect(sent).toMatchObject({
      state: "sent",
      number: 1,
      issuedOn: day(0),
      dueOn: day(14),
      dueMinor: 20_000,
      paidMinor: 0,
      overdue: false,
    });
    expect(sent.entries).toHaveLength(1);
    expect(sent.entries[0].lines).toEqual([
      { account: "Receivable · Oro Coffee", currency: "USD", amountMinor: 20_000 },
      { account: "Sales", currency: "USD", amountMinor: -20_000 },
    ]);

    // Sent is final: no edits through the API or straight to the database, and no second send.
    expect(await errorCode(owner.invoice.update({ id: draft.id, notes: "x" }))).toBe("CONFLICT");
    expect(await errorCode(owner.invoice.send({ id: draft.id }))).toBe("CONFLICT");
    expect(
      await refusal(
        database.db.update(invoice).set({ totalMinor: 1 }).where(eq(invoice.id, draft.id)),
      ),
    ).toMatch(/voided and cloned/);

    const summary = await owner.money.summary();
    expect(summary.invoicedThisMonth).toEqual([{ currency: "USD", minor: 20_000 }]);
    expect(summary.owed).toEqual([{ currency: "USD", minor: 20_000 }]);
    expect(summary.paidThisMonth).toEqual([]);
  });

  it("reuses a retried draft creation for the same caller and details", async () => {
    const { owner, oro, admin } = await books();
    const another = await books();
    const requestId = crypto.randomUUID();
    const input = { requestId, companyId: oro.id, issuedOn: day(0), dueOn: day(14), lines };
    const [first, retried] = await Promise.all([
      owner.invoice.create(input),
      owner.invoice.create({ ...input, requestId: requestId.toUpperCase() }),
    ]);
    expect(first).toMatchObject({ state: "draft", number: null });
    expect(first.id).not.toBe(requestId);
    expect(retried).toEqual(first);
    expect((await owner.invoice.list()).invoices).toHaveLength(1);
    expect(await errorCode(owner.invoice.create({ ...input, lines: [lines[0]] }))).toBe("CONFLICT");
    const adminDraft = await admin.api.invoice.create(input);
    const otherDraft = await another.owner.invoice.create({ ...input, companyId: another.oro.id });
    expect(new Set([first.id, adminDraft.id, otherDraft.id]).size).toBe(3);
    expect(await errorCode(another.owner.invoice.get({ id: first.id }))).toBe("NOT_FOUND");
    expect(await owner.invoice.get({ id: first.id })).toEqual(first);
  });

  it("rejects stale review details and numbers the retried draft once", async () => {
    const { owner, oro } = await books();
    const other = await owner.company.create({ name: "Other client" });
    const { id } = await owner.invoice.create({ companyId: oro.id, lines });
    const reviewed = { companyId: oro.id, currency: "USD", totalMinor: 20_000 };
    for (const changed of [{ companyId: other.id }, { currency: "EUR" }, { totalMinor: 19_999 }]) {
      expect(
        await errorCode(owner.invoice.send({ id, reviewed: { ...reviewed, ...changed } })),
      ).toBe("CONFLICT");
    }
    expect(await owner.invoice.get({ id })).toMatchObject({ state: "draft", number: null });
    const [sent, repeated] = await Promise.allSettled([
      owner.invoice.send({ id, reviewed }),
      owner.invoice.send({ id, reviewed }),
    ]);
    expect([sent.status, repeated.status].sort()).toEqual(["fulfilled", "rejected"]);
    const issued = await owner.invoice.get({ id });
    expect(issued).toMatchObject({ state: "sent", number: 1 });
    expect(issued.entries).toHaveLength(1);
    expect((await owner.invoice.list()).invoices).toHaveLength(1);
    const next = await owner.invoice.create({ companyId: oro.id, lines });
    expect((await owner.invoice.send({ id: next.id })).number).toBe(2);
  });

  it("takes partial payments, never more than is owed, and ends paid", async () => {
    const { owner, oro } = await books();
    const { id } = await owner.invoice.create({ companyId: oro.id, lines });
    expect(await errorCode(owner.payment.record({ invoiceId: id, amountMinor: 100 }))).toBe(
      "CONFLICT",
    );
    await owner.invoice.send({ id });

    const part = await owner.payment.record({
      invoiceId: id,
      amountMinor: 5000,
      method: "bank_transfer",
      reference: "TRX-1",
    });
    expect(part).toMatchObject({ state: "partly_paid", paidMinor: 5000, dueMinor: 15_000 });
    expect(part.payments).toMatchObject([{ amountMinor: 5000, reference: "TRX-1" }]);
    expect(part.entries[1].lines).toEqual([
      { account: "Bank", currency: "USD", amountMinor: 5000 },
      { account: "Receivable · Oro Coffee", currency: "USD", amountMinor: -5000 },
    ]);
    expect(await errorCode(owner.payment.record({ invoiceId: id, amountMinor: 15_001 }))).toBe(
      "BAD_REQUEST",
    );
    const paid = await owner.payment.record({ invoiceId: id, amountMinor: 15_000, method: "cash" });
    expect(paid).toMatchObject({ state: "paid", paidMinor: 20_000, dueMinor: 0 });
    expect(await errorCode(owner.payment.record({ invoiceId: id, amountMinor: 1 }))).toBe(
      "BAD_REQUEST",
    );
    // A paid invoice is not voided.
    expect(await errorCode(owner.invoice.void({ id, reason: "Oops" }))).toBe("CONFLICT");

    const summary = await owner.money.summary();
    expect(summary.paidThisMonth).toEqual([{ currency: "USD", minor: 20_000 }]);
    expect(summary.owed).toEqual([]);
    expect(summary.invoicedThisMonth).toEqual([{ currency: "USD", minor: 20_000 }]);

    // Payments are a record: never changed.
    expect(
      await refusal(
        database.db.update(payment).set({ amountMinor: 1 }).where(eq(payment.invoiceId, id)),
      ),
    ).toMatch(/never changed/);
  });

  it("voids with a reversing entry, keeping its number", async () => {
    const { owner, oro } = await books();
    const draft = await owner.invoice.create({ companyId: oro.id, lines });
    const voidDraft = await owner.invoice.void({ id: draft.id, reason: "Wrong client" });
    expect(voidDraft).toMatchObject({ state: "void", number: null, entries: [] });

    const { id } = await owner.invoice.create({ companyId: oro.id, lines });
    const sent = await owner.invoice.send({ id });
    const voided = await owner.invoice.void({ id, reason: "Wrong amount" });
    expect(voided).toMatchObject({
      state: "void",
      number: sent.number,
      dueMinor: 0,
      voidReason: "Wrong amount",
    });
    expect(voided.entries).toHaveLength(2);
    expect(voided.entries[1].reversesId).toBe(voided.entries[0].id);
    expect(voided.entries[1].lines).toEqual([
      { account: "Sales", currency: "USD", amountMinor: 20_000 },
      { account: "Receivable · Oro Coffee", currency: "USD", amountMinor: -20_000 },
    ]);
    expect(await errorCode(owner.invoice.void({ id, reason: "Again" }))).toBe("CONFLICT");
    expect(await errorCode(owner.payment.record({ invoiceId: id, amountMinor: 1 }))).toBe(
      "CONFLICT",
    );
    const summary = await owner.money.summary();
    expect(summary.owed).toEqual([]);
    expect(summary.invoicedThisMonth).toEqual([]);
    // The next one still gets the next number.
    const next = await owner.invoice.create({ companyId: oro.id, lines });
    expect((await owner.invoice.send({ id: next.id })).number).toBe((sent.number ?? 0) + 1);
  });

  it("numbers concurrent sends one apart with no gaps, and a failed send gives its number back", async () => {
    const { owner, oro } = await books();
    const drafts = await Promise.all(
      Array.from({ length: 8 }, () => owner.invoice.create({ companyId: oro.id, lines })),
    );
    const empty = await owner.invoice.create({ companyId: oro.id });
    const results = await Promise.all([
      ...drafts.map((one) => owner.invoice.send({ id: one.id })),
      errorCode(owner.invoice.send({ id: empty.id })),
    ]);
    expect(results.at(-1)).toBe("BAD_REQUEST");
    const numbers = drafts
      .map((_draft, index) => results[index])
      .map((one) => (typeof one === "string" ? 0 : (one.number ?? 0)))
      .sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("keeps amounts in their own currency, never adding them up", async () => {
    const { owner, oro } = await books();
    // The books are in USD; a EUR invoice is valued in USD at the day's rate.
    await owner.fx.set({ currency: "EUR", on: day(-90), rate: "1.08" });
    const eur = await owner.invoice.create({ companyId: oro.id, currency: "eur", lines });
    const usd = await owner.invoice.create({ companyId: oro.id, lines: [lines[1]] });
    await owner.invoice.send({ id: eur.id });
    await owner.invoice.send({ id: usd.id });
    expect((await owner.money.summary()).owed).toEqual([
      { currency: "EUR", minor: 20_000 },
      { currency: "USD", minor: 5000 },
    ]);
  });

  it("puts overdue invoices in owners' and admins' Needs you, highlighted in the figures", async () => {
    const { owner, oro, admin, staff } = await books();
    const late = await owner.invoice.create({ companyId: oro.id, lines });
    await owner.invoice.send({ id: late.id, issuedOn: day(-30), dueOn: day(-10) });
    const onTime = await owner.invoice.create({ companyId: oro.id, lines });
    await owner.invoice.send({ id: onTime.id });
    const paidLate = await owner.invoice.create({ companyId: oro.id, lines: [lines[1]] });
    await owner.invoice.send({ id: paidLate.id, issuedOn: day(-30), dueOn: day(-10) });
    await owner.payment.record({ invoiceId: paidLate.id, amountMinor: 5000 });

    expect((await owner.inbox.list()).invoices.map((one) => one.id)).toEqual([late.id]);
    expect((await admin.api.inbox.list()).invoices.map((one) => one.id)).toEqual([late.id]);
    expect((await staff.api.inbox.list()).invoices).toEqual([]);
    const summary = await owner.money.summary();
    expect(summary.overdue).toEqual([{ currency: "USD", minor: 20_000 }]);
    expect(summary.overdueCount).toBe(1);
    expect((await owner.invoice.list({ state: "overdue" })).invoices.map((one) => one.id)).toEqual([
      late.id,
    ]);
    expect((await owner.invoice.list({ state: "paid" })).invoices.map((one) => one.id)).toEqual([
      paidLate.id,
    ]);
    expect((await owner.invoice.list({ state: "open" })).invoices.length).toBe(2);
  });

  it("sums what each client owes and the late part, for the clients list", async () => {
    const { owner, oro, client } = await books();
    const acme = await owner.company.create({ name: "Acme" });
    const late = await owner.invoice.create({ companyId: oro.id, lines });
    await owner.invoice.send({ id: late.id, issuedOn: day(-30), dueOn: day(-10) });
    const onTime = await owner.invoice.create({ companyId: oro.id, lines: [lines[1]] });
    await owner.invoice.send({ id: onTime.id });
    const part = await owner.invoice.create({ companyId: acme.id, lines });
    await owner.invoice.send({ id: part.id });
    await owner.payment.record({ invoiceId: part.id, amountMinor: 5000 });
    // Drafts are not owed.
    await owner.invoice.create({ companyId: acme.id, lines });

    const owed = await owner.company.owed();
    expect([...owed].sort((a, b) => b.owedMinor - a.owedMinor)).toEqual([
      { companyId: oro.id, currency: "USD", owedMinor: 25_000, lateMinor: 20_000, lateCount: 1 },
      { companyId: acme.id, currency: "USD", owedMinor: 15_000, lateMinor: 0, lateCount: 0 },
    ]);
    expect(await errorCode(client.api.company.owed())).toBe("FORBIDDEN");
  });

  it("reminds a client of what is still owed, keeps it, and shows it in Receivables", async () => {
    const { owner, oro, join, staff } = await books();
    const draft = await owner.invoice.create({ companyId: oro.id, lines });
    // Not sent yet: nothing to chase.
    expect(await errorCode(owner.invoice.remind({ id: draft.id }))).toBe("NOT_FOUND");
    await owner.invoice.send({ id: draft.id, issuedOn: day(-40), dueOn: day(-20) });
    // No address and no portal member: nobody to remind.
    expect(await errorCode(owner.invoice.remind({ id: draft.id }))).toBe("BAD_REQUEST");

    const member = await join("oro-client", "client", oro.id);
    await owner.party.update({ id: oro.id, email: "accounts@oro.example" });
    const sent = await owner.invoice.remind({ id: draft.id });
    expect(sent.sentTo.sort()).toEqual(["accounts@oro.example", member.email.toLowerCase()].sort());
    expect(sent.count).toBe(1);
    const mail = reminders.at(-1)!;
    expect(mail).toMatchObject({
      invoiceId: draft.id,
      companyName: "Oro Coffee",
      dueMinor: 20_000,
    });
    expect(mail.label).toMatch(/^INV-\d{4}$/);

    const page = await owner.invoice.get({ id: draft.id });
    expect(page.reminders).toHaveLength(1);
    expect(page.reminders[0].sentTo).toEqual(sent.sentTo);
    const aging = await owner.report.aging();
    const row = aging.invoices.find((one) => one.id === draft.id)!;
    expect(row).toMatchObject({ remindedCount: 1, companyId: oro.id, project: null });
    expect(row.lastRemindedAt).toBeInstanceOf(Date);

    // Staff who cannot send invoices cannot chase them, and clients never see reminders.
    expect(await errorCode(staff.api.invoice.remind({ id: draft.id }))).toBe("FORBIDDEN");
    expect(await errorCode(member.api.invoice.remind({ id: draft.id }))).toBe("FORBIDDEN");

    // Paid in full: nothing left to chase.
    await owner.payment.record({ invoiceId: draft.id, amountMinor: 20_000 });
    expect(await errorCode(owner.invoice.remind({ id: draft.id }))).toBe("CONFLICT");
  });

  it("reads the figures from monthly balances that always equal the ledger's sums", async () => {
    const { owner, oro, ws } = await books();
    await owner.fx.set({ currency: "EUR", on: day(-90), rate: "1.08" });
    const lastMonth = new Date();
    lastMonth.setUTCDate(1);
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
    const early = lastMonth.toISOString().slice(0, 10);
    const old = await owner.invoice.create({ companyId: oro.id, lines });
    await owner.invoice.send({ id: old.id, issuedOn: early, dueOn: early });
    await owner.payment.record({ invoiceId: old.id, amountMinor: 1000, receivedOn: early });
    const now = await owner.invoice.create({ companyId: oro.id, currency: "EUR", lines });
    await owner.invoice.send({ id: now.id });
    await owner.payment.record({ invoiceId: now.id, amountMinor: 2500, method: "cash" });

    const summary = await owner.money.summary();
    // Last month's invoice and payment count towards what is owed, not this month's figures.
    expect(summary.invoicedThisMonth).toEqual([{ currency: "EUR", minor: 20_000 }]);
    expect(summary.paidThisMonth).toEqual([{ currency: "EUR", minor: 2500 }]);
    expect(summary.owed).toEqual([
      { currency: "EUR", minor: 17_500 },
      { currency: "USD", minor: 19_000 },
    ]);

    // The balances are the ledger's own sums, account by account and month by month.
    type Sum = {
      account_id: string;
      currency: string;
      month: string;
      amount: string;
    };
    const sums = (rows: Array<Sum>) =>
      rows.map((row) => `${row.account_id} ${row.currency} ${row.month} ${row.amount}`).sort();
    const fromLedger = await database.db.execute<Sum>(
      sql`select l.account_id, l.currency, date_trunc('month', e.posted_on)::date::text as month, sum(l.amount_minor)::text as amount
          from journal_line l join journal_entry e on e.id = l.entry_id
          where l.workspace_id = ${ws.id} group by 1, 2, 3`,
    );
    const kept = await database.db.execute<Sum>(
      sql`select account_id, currency, month::text as month, amount_minor::text as amount
          from ledger_balance where workspace_id = ${ws.id}`,
    );
    expect(sums(kept)).toEqual(sums(fromLedger));
    expect(kept.length).toBeGreaterThan(0);

    // The app reads them but cannot write them.
    expect(
      await refusal(
        database.withWorkspace(ws.id, (tx) =>
          tx.execute(sql`update ledger_balance set amount_minor = 0`),
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it("lists invoices a page at a time, drafts first then newest number first", async () => {
    const { owner, oro } = await books();
    const made: Array<string> = [];
    for (let i = 0; i < 5; i++) {
      const draft = await owner.invoice.create({ companyId: oro.id, lines });
      if (i < 3) {
        await owner.invoice.send({ id: draft.id });
      }
      made.push(draft.id);
    }
    await owner.payment.record({ invoiceId: made[0], amountMinor: 20_000 });
    const all = (await owner.invoice.list({})).invoices.map((one) => one.id);
    // The two drafts, newest first, then the sent ones by number, newest first.
    expect(all).toEqual([made[4], made[3], made[2], made[1], made[0]]);

    const paged: Array<string> = [];
    let after: string | undefined;
    for (let pages = 0; pages < 10; pages++) {
      const page = await owner.invoice.list({ limit: 2, after });
      paged.push(...page.invoices.map((one) => one.id));
      expect(page.invoices.length).toBeLessThanOrEqual(2);
      if (!page.nextCursor) {
        break;
      }
      after = page.nextCursor;
    }
    expect(paged).toEqual(all);

    // A state filter pages too, and works from the ledger.
    const open = await owner.invoice.list({ state: "open", limit: 1 });
    expect(open.invoices.map((one) => one.id)).toEqual([made[2]]);
    const rest = await owner.invoice.list({ state: "open", limit: 1, after: open.nextCursor! });
    expect(rest.invoices.map((one) => one.id)).toEqual([made[1]]);
    expect(rest.nextCursor).toBeNull();
    expect((await owner.invoice.list({ state: "paid" })).invoices.map((one) => one.id)).toEqual([
      made[0],
    ]);
    expect(await errorCode(owner.invoice.list({ after: crypto.randomUUID() }))).toBe("BAD_REQUEST");
  });

  it("refuses amounts too big to add up exactly, rather than rounding them", async () => {
    const { owner, oro } = await books();
    const huge = { description: "Huge", quantity: 1_000_000, unitPriceMinor: 10_000_000_000_000 };
    expect(await errorCode(owner.invoice.create({ companyId: oro.id, lines: [huge] }))).toBe(
      "BAD_REQUEST",
    );
    // Each line fits, but together they would pass what a number holds exactly.
    const big = { description: "Big", quantity: 1000, unitPriceMinor: 900_000_000_000 };
    expect(
      await errorCode(owner.invoice.create({ companyId: oro.id, lines: [big, big, big] })),
    ).toBe("BAD_REQUEST");
    const draft = await owner.invoice.create({ companyId: oro.id, lines: [big] });
    expect(await errorCode(owner.invoice.update({ id: draft.id, lines: [big, big, big] }))).toBe(
      "BAD_REQUEST",
    );
    expect((await owner.invoice.get({ id: draft.id })).totalMinor).toBe(900_000_000_000_000);
  });

  it("refuses a due date before the issue date as a bad request, on drafts too", async () => {
    const { owner, oro } = await books();
    expect(
      await errorCode(
        owner.invoice.create({ companyId: oro.id, lines, issuedOn: day(5), dueOn: day(1) }),
      ),
    ).toBe("BAD_REQUEST");
    const draft = await owner.invoice.create({ companyId: oro.id, lines, issuedOn: day(5) });
    expect(await errorCode(owner.invoice.update({ id: draft.id, dueOn: day(1) }))).toBe(
      "BAD_REQUEST",
    );
    const dated = await owner.invoice.update({ id: draft.id, dueOn: day(9) });
    expect(await errorCode(owner.invoice.update({ id: dated.id, issuedOn: day(10) }))).toBe(
      "BAD_REQUEST",
    );
    // Clearing one of them is always fine.
    expect(await errorCode(owner.invoice.update({ id: dated.id, issuedOn: null }))).toBe(
      "no error",
    );
  });

  it("links a project only of the invoice's own company", async () => {
    const { owner, oro } = await books();
    const other = await owner.company.create({ name: "Acme" });
    const mine = await owner.project.create({ name: "Site", companyId: oro.id });
    const theirs = await owner.project.create({ name: "App", companyId: other.id });
    expect(await errorCode(owner.invoice.create({ companyId: oro.id, projectId: theirs.id }))).toBe(
      "BAD_REQUEST",
    );
    const made = await owner.invoice.create({ companyId: oro.id, projectId: mine.id, lines });
    expect(made.project).toEqual({ id: mine.id, name: "Site" });
    expect(
      (await owner.invoice.list({ projectId: mine.id })).invoices.map((one) => one.id),
    ).toEqual([made.id]);
  });

  it("keeps draft deal choices within the company and clears a previous choice on company change", async () => {
    const { owner, oro } = await books();
    const other = await owner.company.create({ name: "Acme" });
    const shop = await owner.deal.create({ companyId: oro.id, title: "Shop" });
    const app = await owner.deal.create({ companyId: other.id, title: "App" });
    const { deals } = await owner.invoice.dealOptions({ companyId: oro.id });
    expect(deals).toEqual([{ id: shop.id, title: shop.title, number: shop.number }]);
    expect(await errorCode(owner.invoice.create({ companyId: oro.id, dealId: app.id }))).toBe(
      "BAD_REQUEST",
    );

    const draft = await owner.invoice.create({ companyId: oro.id, dealId: shop.id });
    expect(draft.deal).toEqual(deals[0]);
    expect((await owner.invoice.update({ id: draft.id, notes: "Keep the deal" })).deal).toEqual(
      deals[0],
    );
    expect(
      await errorCode(owner.invoice.update({ id: draft.id, companyId: other.id, dealId: shop.id })),
    ).toBe("BAD_REQUEST");
    expect((await owner.invoice.update({ id: draft.id, companyId: other.id })).deal).toBeNull();
    expect((await owner.invoice.update({ id: draft.id, dealId: app.id })).deal?.id).toBe(app.id);
    expect((await owner.invoice.update({ id: draft.id, dealId: null })).deal).toBeNull();
    expect((await owner.invoice.get({ id: draft.id })).deal).toBeNull();
  });

  it("applies deal visibility and invoice permissions when reading or selecting a deal", async () => {
    const { owner, join, oro } = await books();
    const manager = await join("account-manager", ["account_manager"]);
    const bookkeeper = await join("bookkeeper", ["bookkeeper"]);
    const client = await join("client", "client", oro.id);
    const shop = await owner.deal.create({ companyId: oro.id, title: "Shop" });
    const app = await manager.api.deal.create({ companyId: oro.id, title: "App" });
    const project = await owner.project.create({
      name: "Website",
      companyId: oro.id,
    });
    await owner.project.addMember({ projectId: project.id, membershipId: manager.id });
    const { deals } = await manager.api.invoice.dealOptions({ companyId: oro.id });
    expect(deals.map((one) => one.id)).toEqual([app.id]);
    expect((await bookkeeper.api.invoice.dealOptions({ companyId: oro.id })).deals).toEqual([]);
    expect(await errorCode(client.api.invoice.dealOptions({ companyId: oro.id }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(
        manager.api.invoice.create({ companyId: oro.id, projectId: project.id, dealId: shop.id }),
      ),
    ).toBe("BAD_REQUEST");
    const draft = await manager.api.invoice.create({
      companyId: oro.id,
      projectId: project.id,
      dealId: app.id,
    });
    expect(draft.deal?.id).toBe(app.id);
    expect(await errorCode(manager.api.invoice.update({ id: draft.id, dealId: shop.id }))).toBe(
      "BAD_REQUEST",
    );
    expect((await bookkeeper.api.invoice.get({ id: draft.id })).deal).toBeNull();
    await bookkeeper.api.invoice.update({ id: draft.id, notes: "Keep the assigned deal" });
    expect(await errorCode(bookkeeper.api.invoice.update({ id: draft.id, dealId: null }))).toBe(
      "BAD_REQUEST",
    );
    const hidden = await owner.invoice.update({ id: draft.id, dealId: shop.id });
    expect(await errorCode(manager.api.invoice.update({ id: draft.id, dealId: app.id }))).toBe(
      "BAD_REQUEST",
    );
    expect(hidden.deal?.id).toBe(shop.id);
    await owner.invoice.update({ id: draft.id, dealId: app.id });
    expect((await owner.invoice.get({ id: draft.id })).deal?.id).toBe(app.id);
  });

  it("rejects a stale send review when the billed deal changed outside the sender's visibility", async () => {
    const { owner, join, oro } = await books();
    const bookkeeper = await join("bookkeeper", ["bookkeeper"]);
    const shop = await owner.deal.create({ companyId: oro.id, title: "Shop" });
    const app = await owner.deal.create({ companyId: oro.id, title: "App" });
    const draft = await owner.invoice.create({ companyId: oro.id, dealId: shop.id, lines });
    const before = await bookkeeper.api.invoice.get({ id: draft.id });
    const reviewed = {
      companyId: before.company.id,
      currency: before.currency,
      totalMinor: before.totalMinor,
      dealRevision: before.dealRevision,
    };
    await owner.invoice.update({ id: draft.id, dealId: app.id });
    expect(await errorCode(bookkeeper.api.invoice.send({ id: draft.id, reviewed }))).toBe(
      "CONFLICT",
    );
    const after = await bookkeeper.api.invoice.get({ id: draft.id });
    expect(after.state).toBe("draft");
    expect(after.deal).toBeNull();
    expect(after.dealRevision).not.toBe(before.dealRevision);
    const sent = await bookkeeper.api.invoice.send({
      id: draft.id,
      reviewed: { ...reviewed, dealRevision: after.dealRevision },
    });
    expect(sent.number).not.toBeNull();
    expect(sent.dealRevision).toBe(after.dealRevision);
  });

  it("rejects a stale send review when a project change switches the inherited billed deal", async () => {
    const { owner, join, oro } = await books();
    const bookkeeper = await join("bookkeeper", ["bookkeeper"]);
    const shop = await owner.deal.create({ companyId: oro.id, title: "Shop" });
    const app = await owner.deal.create({ companyId: oro.id, title: "App" });
    const first = await owner.deal.win({ id: shop.id, project: { mode: "create" } });
    const second = await owner.deal.win({ id: app.id, project: { mode: "create" } });
    const draft = await owner.invoice.create({
      companyId: oro.id,
      projectId: first.project!.id,
      lines,
    });
    const before = await bookkeeper.api.invoice.get({ id: draft.id });
    const reviewed = {
      companyId: before.company.id,
      currency: before.currency,
      totalMinor: before.totalMinor,
      dealRevision: before.dealRevision,
    };
    await owner.invoice.update({ id: draft.id, projectId: second.project!.id });
    expect(await errorCode(bookkeeper.api.invoice.send({ id: draft.id, reviewed }))).toBe(
      "CONFLICT",
    );
    const after = await bookkeeper.api.invoice.get({ id: draft.id });
    expect(after.state).toBe("draft");
    expect(after.deal).toBeNull();
    expect(after.dealRevision).not.toBe(before.dealRevision);
  });
});

describe("who handles money", () => {
  it("is owners and admins; staff and clients see none of it", async () => {
    const { owner, oro, admin, staff, client } = await books();
    const { id } = await owner.invoice.create({ companyId: oro.id, lines });
    expect(await errorCode(admin.api.invoice.send({ id }))).toBe("no error");
    for (const who of [staff, client]) {
      expect(await errorCode(who.api.invoice.list())).toBe("FORBIDDEN");
      expect(await errorCode(who.api.invoice.get({ id }))).toBe("FORBIDDEN");
      expect(await errorCode(who.api.money.summary())).toBe("FORBIDDEN");
      expect(await errorCode(who.api.invoice.create({ companyId: oro.id }))).toBe("FORBIDDEN");
      expect(await errorCode(who.api.payment.record({ invoiceId: id, amountMinor: 1 }))).toBe(
        "FORBIDDEN",
      );
    }
  });

  it("keeps each workspace's money to itself", async () => {
    const one = await books();
    const two = await books();
    const { id } = await one.owner.invoice.create({ companyId: one.oro.id, lines });
    await one.owner.invoice.send({ id });
    expect(await errorCode(two.owner.invoice.get({ id }))).toBe("NOT_FOUND");
    expect(await errorCode(two.owner.payment.record({ invoiceId: id, amountMinor: 1 }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(two.owner.invoice.create({ companyId: one.oro.id }))).toBe(
      "BAD_REQUEST",
    );
    const deal = await one.owner.deal.create({ companyId: one.oro.id, title: "Agency work" });
    expect((await two.owner.invoice.dealOptions({ companyId: one.oro.id })).deals).toEqual([]);
    expect(
      await errorCode(two.owner.invoice.create({ companyId: two.oro.id, dealId: deal.id })),
    ).toBe("BAD_REQUEST");
    expect((await two.owner.money.summary()).owed).toEqual([]);
    // Row-level security: the other workspace's ledger is not there at all.
    const seen = await database.withWorkspace(two.ws.id, (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(journalLine)
        .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
        .where(eq(journalEntry.invoiceId, id)),
    );
    expect(seen).toEqual([{ n: 0 }]);
  });
});
