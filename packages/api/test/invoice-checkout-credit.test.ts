import { createHmac } from "node:crypto";

import { journalEntry, journalLine, ledgerAccount } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { stripeCheckoutWebhook } from "../src/index.ts";
import { agency, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const secret = "whsec_credit_test";
const chargeId = (id: string) => `ch_${id}`;
const intentId = (id: string) => `pi_${id}`;

async function notify(type: string, id: string) {
  const body = JSON.stringify({ type, livemode: false, data: { object: { id } } });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const response = await stripeCheckoutWebhook(
    new Request("http://localhost/api/webhooks/stripe", {
      method: "POST",
      headers: { "Stripe-Signature": `t=${timestamp},v1=${signature}` },
      body,
    }),
    { database, realtime: { publish: async () => {} } },
  );
  expect(response.status).toBe(204);
}

const scenarios = [
  "manual repayment",
  "replacement captured",
  "replacement expires",
  "FX partial repayment",
] as const;

it.each(scenarios)(
  "preserves the invoice balance and cash after a failed refund with %s",
  async (scenario) => {
    const { owner, ownerId, ws, join } = await agency("Stripe credit");
    const foreign = scenario === "FX partial repayment";
    const totalMinor = foreign ? 300 : 10_000;
    const now = Math.floor(Date.now() / 1000);
    const day = new Date(now * 1000).toISOString().slice(0, 10);
    if (foreign) {
      await owner.finance.setup({ baseCurrency: "JPY", reportingCurrency: "JPY" });
      await owner.fx.set({ currency: "USD", on: day, rate: "149" });
    }
    const client = await owner.company.create({ name: "Client" });
    const deal = await owner.deal.create({
      companyId: client.id,
      title: "Retainer",
      valueMinor: totalMinor,
      currency: "USD",
    });
    await owner.deal.win({ id: deal.id });
    await owner.commission.setRule({
      memberId: ownerId,
      startsOn: "2020-01-01",
      tiers: [{ upToMinor: null, basisPoints: 1000 }],
    });
    const draft = await owner.invoice.create({
      companyId: client.id,
      dealId: deal.id,
      lines: [{ description: "Retainer", quantity: 1, unitPriceMinor: totalMinor }],
    });
    await owner.invoice.send({ id: draft.id });
    const payer = await join("payer", ["client_admin"], client.id);
    const input = { id: draft.id };
    const [clearing] = await database.withWorkspace(ws.id, (tx) =>
      tx
        .insert(ledgerAccount)
        .values({
          workspaceId: ws.id,
          code: "stripe_test",
          name: "Stripe",
          path: "Assets:Stripe",
          kind: "asset",
          cash: true,
        })
        .returning({ id: ledgerAccount.id }),
    );
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_credit");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
    vi.stubEnv("STRIPE_CHECKOUT_WORKSPACE_ID", ws.id);
    vi.stubEnv("STRIPE_CLEARING_ACCOUNT_ID", clearing.id);
    vi.stubEnv("BETTER_AUTH_URL", "https://agency.example.com");

    const balance = (amount: number, fee = 0) => ({
      amount,
      fee,
      net: amount - fee,
      currency: "usd",
      created: now,
    });
    const marker = "basewyse_invoice_checkout";
    const sessionId = (number: number) => `cs_${ws.id}_${number}`;
    const attempts = new Map<
      string,
      { checkoutId: string; status: "open" | "complete" | "expired" }
    >();
    let failed = false;
    let refundCreditCharge: string | null = null;
    const charge = (idOfSession: string) => ({
      id: chargeId(idOfSession),
      amount_captured: totalMinor,
      currency: "usd",
      paid: true,
      captured: true,
      created: now,
      receipt_url: null,
      balance_transaction: balance(totalMinor, foreign ? 0 : 300),
      payment_intent: intentId(idOfSession),
    });
    const session = (idOfSession: string) => {
      const attempt = attempts.get(idOfSession)!;
      return {
        id: idOfSession,
        status: attempt.status,
        currency: "usd",
        amount_total: totalMinor,
        payment_status: attempt.status === "complete" ? "paid" : "unpaid",
        payment_intent: attempt.status === "complete" ? intentId(idOfSession) : null,
        url: attempt.status === "open" ? "https://checkout.stripe.com/c/pay/test" : null,
        metadata: { [marker]: attempt.checkoutId },
      };
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, request: RequestInit) => {
        const path = new URL(url).pathname;
        const id = path.split("/").pop()!;
        if (path === "/v1/checkout/sessions") {
          const form = z.instanceof(URLSearchParams).parse(request.body);
          const checkoutId = form.get(`metadata[${marker}]`)!;
          const next = sessionId(attempts.size + 1);
          attempts.set(next, { checkoutId, status: "open" });
          return Response.json(session(next));
        }
        if (path.startsWith("/v1/checkout/sessions/")) {
          return Response.json(session(id));
        }
        if (path.startsWith("/v1/payment_intents/")) {
          const idOfSession = id.slice(3);
          return Response.json({
            id,
            status: "succeeded",
            latest_charge: charge(idOfSession),
            metadata: { [marker]: attempts.get(idOfSession)!.checkoutId },
          });
        }
        if (path.startsWith("/v1/charges/")) {
          return Response.json(charge(id.slice(3)));
        }
        if (path.startsWith("/v1/refunds/")) {
          const creditRefund = id === "re_credit";
          const foreignRefund = id === "re_small" ? 50 : 250;
          const amount = foreign ? foreignRefund : totalMinor;
          const refundFailed = id === "re_original" && failed;
          return Response.json({
            id,
            status: refundFailed ? "failed" : "succeeded",
            charge: creditRefund ? refundCreditCharge : chargeId(sessionId(1)),
            amount,
            currency: "usd",
            balance_transaction: balance(-amount),
            failure_balance_transaction: refundFailed ? balance(amount) : null,
          });
        }
        throw new Error("Unexpected Stripe request");
      }),
    );

    await payer.api.portal.pay(input);
    attempts.get(sessionId(1))!.status = "complete";
    await notify("checkout.session.completed", sessionId(1));
    if (foreign) {
      await notify("refund.created", "re_small");
    }
    await notify("refund.created", "re_original");
    if (foreign) {
      await owner.payment.record({ invoiceId: draft.id, amountMinor: 52 });
      expect((await payer.api.portal.invoice(input)).dueMinor).toBe(248);
      await owner.fx.set({ currency: "USD", on: day, rate: "150" });
      failed = true;
      await notify("refund.failed", "re_original");

      const page = await payer.api.portal.invoice(input);
      expect(page).toMatchObject({ dueMinor: 0, paidMinor: 300, state: "paid" });
      expect(page.payments.find((one) => one.method === "stripe")).toMatchObject({
        customerCreditMinor: 2,
        refundedMinor: 50,
      });
      const posted = await database.withWorkspace(ws.id, (tx) =>
        tx
          .select({
            code: ledgerAccount.code,
            amount: journalLine.amountMinor,
            base: journalLine.baseMinor,
            memo: journalEntry.memo,
          })
          .from(journalEntry)
          .innerJoin(journalLine, eq(journalEntry.id, journalLine.entryId))
          .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
          .where(eq(journalEntry.invoiceId, draft.id)),
      );
      expect(
        posted.filter((one) => one.code === "receivable").reduce((sum, line) => sum + line.base, 0),
      ).toBe(0);
      const failure = posted.filter((one) => one.memo.startsWith("Stripe failed refund"));
      expect(failure).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "receivable", amount: -248, base: -370 }),
          expect.objectContaining({ code: "customer_credit", amount: -2, base: -3 }),
          expect.objectContaining({ code: "stripe_test", amount: 250, base: 375 }),
          expect.objectContaining({ code: "fx", amount: -2, base: -2 }),
        ]),
      );
      expect(await owner.commission.overview()).toMatchObject({
        members: [{ earnedMinor: 45 }],
        expected: [],
        lines: expect.arrayContaining([
          expect.objectContaining({ netBaseMinor: 371, amountMinor: 37 }),
          expect.objectContaining({ netBaseMinor: 77, amountMinor: 8 }),
        ]),
      });
      return;
    }

    expect((await payer.api.portal.invoice(input)).dueMinor).toBe(10_000);
    expect(await owner.commission.overview()).toMatchObject({
      members: [{ earnedMinor: 0 }],
      expected: [{ deal: { id: deal.id }, basisMinor: 10_000 }],
    });
    if (scenario === "manual repayment") {
      await owner.payment.record({ invoiceId: draft.id, amountMinor: 10_000 });
    } else {
      await payer.api.portal.pay(input);
    }

    failed = true;
    await notify("refund.failed", "re_original");
    await notify("refund.updated", "re_original");
    const beforeReplacement = await payer.api.portal.invoice(input);
    expect(beforeReplacement).toMatchObject({ dueMinor: 0, paidMinor: 10_000, state: "paid" });
    if (scenario !== "manual repayment") {
      expect(beforeReplacement.checkout.canResume).toBe(false);
      expect(await errorCode(payer.api.portal.pay(input))).toBe("CONFLICT");
      attempts.get(sessionId(2))!.status =
        scenario === "replacement expires" ? "expired" : "complete";
      const event =
        scenario === "replacement expires"
          ? "checkout.session.expired"
          : "checkout.session.completed";
      await notify(event, sessionId(2));
      await notify(event, sessionId(2));
    }
    const issuedCredit = scenario === "replacement expires" ? 0 : 10_000;
    const final = await payer.api.portal.invoice(input);
    expect(final).toMatchObject({ dueMinor: 0, paidMinor: 10_000, state: "paid" });
    expect(final.payments.reduce((total, one) => total + one.customerCreditMinor, 0)).toBe(
      issuedCredit,
    );
    expect(await errorCode(payer.api.portal.pay(input))).toBe("CONFLICT");
    const expectedEarned = scenario === "manual repayment" ? 1000 : 970;
    expect(await owner.commission.overview()).toMatchObject({
      members: [{ earnedMinor: expectedEarned }],
      expected: [],
    });

    const entries = () =>
      database.withWorkspace(ws.id, (tx) =>
        tx
          .select({
            code: ledgerAccount.code,
            amount: journalLine.amountMinor,
            accountId: ledgerAccount.id,
          })
          .from(journalEntry)
          .innerJoin(journalLine, eq(journalEntry.id, journalLine.entryId))
          .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
          .where(eq(journalEntry.invoiceId, draft.id)),
      );
    const posted = await entries();
    expect(
      posted
        .filter((one) => one.code === "customer_credit")
        .reduce((sum, line) => sum + line.amount, 0),
    ).toBe(0 - issuedCredit);
    const stripeCash = scenario === "replacement captured" ? 19_400 : 9700;
    expect(
      posted
        .filter((one) => one.accountId === clearing.id)
        .reduce((sum, line) => sum + line.amount, 0),
    ).toBe(stripeCash);

    if (issuedCredit) {
      refundCreditCharge = chargeId(sessionId(scenario === "manual repayment" ? 1 : 2));
      await notify("refund.created", "re_credit");
      const page = await payer.api.portal.invoice(input);
      expect(page).toMatchObject({ dueMinor: 0, paidMinor: 10_000 });
      expect(page.payments.every((one) => one.customerCreditMinor === 0)).toBe(true);
      expect(
        (await entries())
          .filter((one) => one.code === "customer_credit")
          .reduce((sum, line) => sum + line.amount, 0),
      ).toBe(0);
      expect(await owner.commission.overview()).toMatchObject({
        members: [{ earnedMinor: expectedEarned }],
        expected: [],
      });
    }
  },
);
