import { createHmac } from "node:crypto";

import {
  invoiceCheckout,
  invoiceCheckoutRefund,
  journalEntry,
  journalLine,
  ledgerAccount,
} from "@basewyse/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, afterEach, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { stripeCheckoutWebhook } from "../src/index.ts";
import { fromStripeAmount, stripeAmount, stripeCheckoutIncrement } from "../src/stripe-checkout.ts";
import { agency, closeAll, database, errorCode, events } from "./harness.ts";

afterAll(closeAll);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const secret = "whsec_invoice_test";
const sessionUrl = "https://checkout.stripe.com/c/pay/test";
const receiptUrl = "https://pay.stripe.com/receipts/payment/test";
const checkoutMetadata = "basewyse_invoice_checkout";
const lines = [{ description: "Website", quantity: 1, unitPriceMinor: 10_000 }];
it("preserves Stripe minor units and rejects amounts off the currency grid", () => {
  for (const currency of ["BHD", "JOD", "KWD", "OMR", "TND"]) {
    expect(stripeAmount(12_340, currency)).toBe(12_340);
    expect(fromStripeAmount(12_340, currency)).toBe(12_340);
    expect(stripeAmount(12_345, currency)).toBeNull();
    expect(stripeCheckoutIncrement(currency)).toBe(10);
  }
  expect(stripeAmount(1000, "IQD")).toBeNull();
  expect(stripeCheckoutIncrement("IQD")).toBeNull();
  expect(stripeAmount(1200, "JPY")).toBe(1200);
  expect(stripeAmount(1200, "ISK")).toBe(120_000);
  expect(fromStripeAmount(120_000, "ISK")).toBe(1200);
});

function notify(
  type: string,
  id: string,
  options: { invalid?: boolean; age?: number; livemode?: boolean } = {},
) {
  const body = JSON.stringify({
    type,
    livemode: options.livemode ?? false,
    data: { object: { id } },
  });
  const timestamp = Math.floor(Date.now() / 1000) - (options.age ?? 0);
  const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const request = new Request("http://localhost/api/webhooks/stripe", {
    method: "POST",
    headers: {
      "Stripe-Signature": `t=${timestamp},v1=${options.invalid ? "0".repeat(64) : signature}`,
    },
    body,
  });
  return stripeCheckoutWebhook(request, {
    database,
    realtime: {
      publish: async (event) => {
        events.push(event);
      },
    },
  });
}

it("checks access and reconciles Stripe partial payments, fees, refunds and delivery retries", async () => {
  const { owner, ownerId, ws, join } = await agency("Checkout");
  const client = await owner.company.create({ name: "Client" });
  const other = await owner.company.create({ name: "Other client" });
  const deal = await owner.deal.create({
    companyId: client.id,
    title: "Website",
    valueMinor: 10_000,
  });
  await owner.deal.win({ id: deal.id });
  await owner.commission.setRule({
    memberId: ownerId,
    startsOn: "2020-01-01",
    tiers: [{ upToMinor: null, basisPoints: 1000 }],
  });
  const issued = await owner.invoice.create({ companyId: client.id, dealId: deal.id, lines });
  await owner.invoice.send({ id: issued.id });
  const draft = await owner.invoice.create({ companyId: client.id, lines });
  const payer = await join("payer", ["client_admin"], client.id);
  const reader = await join("reader", ["client_viewer"], client.id);
  const wrong = await join("wrong", ["client_admin"], other.id);

  const [clearing] = await database.withWorkspace(ws.id, (tx) =>
    tx
      .insert(ledgerAccount)
      .values({
        workspaceId: ws.id,
        name: "Stripe",
        code: "stripe_test",
        path: "Assets:Stripe",
        kind: "asset",
        cash: true,
      })
      .returning({ id: ledgerAccount.id }),
  );

  const input = { id: issued.id };
  vi.stubEnv("STRIPE_SECRET_KEY", "");
  expect(await errorCode(payer.api.portal.pay(input))).toBe("PRECONDITION_FAILED");
  expect((await payer.api.portal.invoice(input)).checkout.canPay).toBe(false);

  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_invoice");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
  vi.stubEnv("STRIPE_CHECKOUT_WORKSPACE_ID", ws.id);
  vi.stubEnv("STRIPE_CLEARING_ACCOUNT_ID", clearing.id);
  vi.stubEnv("BETTER_AUTH_URL", "https://agency.example.com");

  const sessionIdFor = (sequence: number) => `cs_${ws.id}_${sequence}`;
  const chargeId = `ch_${ws.id}`;
  const attempts = new Map<
    string,
    { id: string; amount: number; status: "open" | "complete" | "expired" }
  >();
  const now = Math.floor(Date.now() / 1000);
  const paid = { amount: 4000, fee: 120, net: 3880, currency: "usd", created: now };
  let chargeHasBalance = false;
  let stripeCanCreateSession = true;
  let firstRefundFailed = false;

  function session(
    attempt: { id: string; amount: number; status: "open" | "complete" | "expired" },
    id: string,
  ) {
    return {
      id,
      status: attempt.status,
      currency: "usd",
      amount_total: attempt.amount,
      payment_status: attempt.status === "complete" ? "paid" : "unpaid",
      payment_intent: attempt.status === "complete" ? "pi_partial" : null,
      url: attempt.status === "open" ? sessionUrl : null,
      metadata: { [checkoutMetadata]: attempt.id },
    };
  }
  function charge() {
    return {
      id: chargeId,
      amount_captured: 4000,
      currency: "usd",
      paid: true,
      captured: true,
      created: now,
      receipt_url: receiptUrl,
      balance_transaction: chargeHasBalance ? paid : null,
      payment_intent: "pi_partial",
    };
  }

  const provider = vi.fn(async (url: string, request: RequestInit) => {
    expect(new URL(url).origin).toBe("https://api.stripe.com");
    const path = new URL(url).pathname;
    if (path === "/v1/checkout/sessions") {
      if (request.method === "GET") {
        return Response.json({ data: [{ id: "cs_unrelated", metadata: null }], has_more: false });
      }
      if (!stripeCanCreateSession) {
        throw new Error("Stripe Checkout timed out");
      }
      const form = z.instanceof(URLSearchParams).parse(request.body);
      const id = form.get(`metadata[${checkoutMetadata}]`)!;
      const key = new Headers(request.headers).get("Idempotency-Key");
      expect(key).toBe(`basewyse-checkout:${id}`);
      const returnUrl = new URL(form.get("success_url")!);
      expect(returnUrl.origin).toBe("https://agency.example.com");
      expect(returnUrl.pathname).toBe(`/portal/invoices/${issued.id}`);
      expect(returnUrl.searchParams.get("workspaceId")).toBe(ws.id);
      const existing = [...attempts].find(([, attempt]) => attempt.id === id);
      const sessionId = existing?.[0] ?? sessionIdFor(attempts.size + 1);
      const attempt = existing?.[1] ?? {
        id,
        amount: Number(form.get("line_items[0][price_data][unit_amount]")),
        status: "open" as const,
      };
      attempts.set(sessionId, attempt);
      return Response.json(session(attempt, sessionId));
    }
    if (path.startsWith("/v1/checkout/sessions/")) {
      const id = path.split("/").pop()!;
      return Response.json(session(attempts.get(id)!, id));
    }
    if (path === "/v1/payment_intents/pi_partial") {
      return Response.json({
        id: "pi_partial",
        status: "succeeded",
        latest_charge: charge(),
        metadata: { [checkoutMetadata]: attempts.get(sessionIdFor(1))!.id },
      });
    }
    if (path === `/v1/charges/${chargeId}`) {
      return Response.json(charge());
    }
    if (path.startsWith("/v1/refunds/")) {
      const id = path.split("/").pop()!;
      const amount = id === "re_last" ? 2500 : 1500;
      const fee = id === "re_first" ? -20 : 0;
      const failed = id === "re_first" && firstRefundFailed;
      return Response.json({
        id,
        status: failed ? "failed" : "succeeded",
        charge: chargeId,
        amount,
        currency: "usd",
        balance_transaction: { ...paid, amount: -amount, fee, net: -amount - fee },
        failure_balance_transaction: failed ? { ...paid, amount, fee: 0, net: amount } : null,
      });
    }
    throw new Error("Unexpected Stripe request");
  });
  vi.stubGlobal("fetch", provider);

  expect((await payer.api.portal.invoice(input)).checkout.canPay).toBe(true);
  expect((await reader.api.portal.invoice(input)).checkout.canPay).toBe(false);
  expect(await errorCode(owner.portal.pay(input))).toBe("FORBIDDEN");
  expect(await errorCode(reader.api.portal.pay(input))).toBe("FORBIDDEN");
  expect(await errorCode(wrong.api.portal.pay(input))).toBe("NOT_FOUND");
  expect(await errorCode(payer.api.portal.pay({ id: draft.id }))).toBe("NOT_FOUND");
  expect(await errorCode(payer.api.portal.pay({ ...input, amountMinor: 11_000 }))).toBe(
    "BAD_REQUEST",
  );
  expect(provider).not.toHaveBeenCalled();

  const pay = () => payer.api.portal.pay({ ...input, amountMinor: 4000 });
  expect(await Promise.all([pay(), pay()])).toEqual([
    { status: "pending", url: sessionUrl },
    { status: "pending", url: sessionUrl },
  ]);
  expect(attempts.size).toBe(1);
  expect((await payer.api.portal.invoice(input)).checkout).toMatchObject({
    status: "pending",
    amountMinor: 4000,
    canPay: false,
    canResume: true,
  });
  expect(await errorCode(payer.api.portal.pay({ ...input, amountMinor: 5000 }))).toBe("CONFLICT");
  expect(await errorCode(owner.payment.record({ invoiceId: issued.id, amountMinor: 6001 }))).toBe(
    "CONFLICT",
  );
  await owner.payment.record({ invoiceId: issued.id, amountMinor: 1000 });

  attempts.get(sessionIdFor(1))!.status = "complete";
  expect(
    (await notify("checkout.session.completed", sessionIdFor(1), { invalid: true })).status,
  ).toBe(400);
  expect((await notify("checkout.session.completed", sessionIdFor(1), { age: 600 })).status).toBe(
    400,
  );
  expect(
    (await notify("checkout.session.completed", sessionIdFor(1), { livemode: true })).status,
  ).toBe(400);
  expect((await notify("checkout.session.completed", sessionIdFor(1))).status).toBe(503);
  expect((await payer.api.portal.invoice(input)).paidMinor).toBe(1000);
  chargeHasBalance = true;
  expect((await notify("checkout.session.completed", sessionIdFor(1))).status).toBe(204);
  expect((await notify("checkout.session.completed", sessionIdFor(1))).status).toBe(204);
  expect(await payer.api.portal.invoice(input)).toMatchObject({
    state: "partly_paid",
    dueMinor: 5000,
    paidMinor: 5000,
    checkout: { status: "paid", receiptUrl, canPay: true },
  });
  expect((await reader.api.portal.invoice(input)).payments).toHaveLength(2);
  expect((await reader.api.portal.invoice(input)).payments).toContainEqual(
    expect.objectContaining({
      method: "stripe",
      amountMinor: 4000,
      receiptUrl,
      refundedMinor: 0,
    }),
  );
  expect(await errorCode(wrong.api.portal.invoice(input))).toBe("NOT_FOUND");
  const stripePayment = (await reader.api.portal.invoice(input)).payments.find(
    (one) => one.method === "stripe",
  )!;
  const assertCommission = async (netBaseMinor: number, amountMinor: number, remaining: number) => {
    const statement = await owner.commission.statement({ paymentId: stripePayment.id });
    expect(statement.lines).toMatchObject([{ netBaseMinor, amountMinor }]);
    const overview = await owner.commission.overview();
    expect(overview.expected).toMatchObject(
      remaining === 0 ? [] : [{ deal: { id: deal.id }, basisMinor: remaining }],
    );
    return overview;
  };
  await assertCommission(3880, 388, 5000);

  expect((await notify("refund.created", "re_first")).status).toBe(204);
  expect((await notify("refund.updated", "re_first")).status).toBe(204);
  expect(await payer.api.portal.invoice(input)).toMatchObject({
    dueMinor: 6500,
    paidMinor: 3500,
    checkout: { status: "partly_refunded", refundedMinor: 1500 },
  });
  await assertCommission(2400, 240, 6500);
  expect((await notify("refund.created", "re_last")).status).toBe(204);
  expect(await payer.api.portal.invoice(input)).toMatchObject({
    dueMinor: 9000,
    paidMinor: 1000,
    checkout: { status: "refunded", refundedMinor: 4000 },
  });
  await assertCommission(0, 0, 9000);

  firstRefundFailed = true;
  expect((await notify("refund.failed", "re_first")).status).toBe(204);
  expect((await notify("refund.updated", "re_first")).status).toBe(204);
  expect(await payer.api.portal.invoice(input)).toMatchObject({
    dueMinor: 7500,
    paidMinor: 2500,
    checkout: { status: "partly_refunded", refundedMinor: 2500 },
  });
  await assertCommission(1400, 140, 7500);
  expect((await notify("refund.created", "re_replacement")).status).toBe(204);

  await database.withWorkspace(ws.id, async (tx) => {
    const posted = await tx
      .select({
        reference: journalEntry.reference,
        code: ledgerAccount.code,
        accountId: ledgerAccount.id,
        amount: journalLine.amountMinor,
        base: journalLine.baseMinor,
      })
      .from(journalEntry)
      .innerJoin(journalLine, eq(journalLine.entryId, journalEntry.id))
      .innerJoin(ledgerAccount, eq(ledgerAccount.id, journalLine.accountId))
      .where(eq(journalEntry.invoiceId, issued.id));

    const breakdown = (reference: string) => posted.filter((one) => one.reference === reference);
    expect(breakdown(chargeId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "receivable", amount: -4000, base: -4000 }),
        expect.objectContaining({ code: "fees_platform", amount: 120, base: 120 }),
        expect.objectContaining({ accountId: clearing.id, amount: 3880, base: 3880 }),
      ]),
    );
    expect(breakdown(chargeId)).toHaveLength(3);
    expect(breakdown("re_first")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "receivable", amount: 1500, base: 1500 }),
        expect.objectContaining({ code: "fees_platform", amount: -20, base: -20 }),
        expect.objectContaining({ accountId: clearing.id, amount: -1480, base: -1480 }),
      ]),
    );
    expect(breakdown("re_first")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "receivable", amount: -1500, base: -1500 }),
        expect.objectContaining({ accountId: clearing.id, amount: 1500, base: 1500 }),
      ]),
    );
    expect(breakdown("re_first")).toHaveLength(5);
    const refunds = await tx.select().from(invoiceCheckoutRefund);
    expect(refunds).toHaveLength(3);
    expect(refunds.find((one) => one.refundId === "re_first")?.failureEntryId).toEqual(
      expect.any(String),
    );
  });

  expect(await payer.api.portal.pay(input)).toEqual({ status: "pending", url: sessionUrl });
  expect(attempts.get(sessionIdFor(2))?.amount).toBe(9000);
  attempts.get(sessionIdFor(2))!.status = "expired";
  expect((await notify("checkout.session.expired", sessionIdFor(2))).status).toBe(204);
  expect(await payer.api.portal.invoice(input)).toMatchObject({
    checkout: { status: "failed", canPay: true },
  });
  // A timeout can also happen before Stripe has created a session. The reservation holds until
  // a search confirms no provider session exists after the last possible completion time.
  stripeCanCreateSession = false;
  expect(await errorCode(payer.api.portal.pay(input))).toBe("SERVICE_UNAVAILABLE");
  expect((await payer.api.portal.invoice(input)).checkout.status).toBe("pending");
  await database.withWorkspace(ws.id, (tx) =>
    tx
      .update(invoiceCheckout)
      .set({ expiresAt: new Date(Date.now() - 6 * 60 * 1000) })
      .where(and(eq(invoiceCheckout.invoiceId, issued.id), isNull(invoiceCheckout.sessionId))),
  );
  const manual = await owner.payment.record({ invoiceId: issued.id, amountMinor: 9000 });
  expect(manual.state).toBe("paid");
  expect((await assertCommission(0, 0, 0)).members).toMatchObject([{ earnedMinor: 1000 }]);
  expect((await payer.api.portal.invoice(input)).checkout.status).toBe("failed");
  expect(await errorCode(payer.api.portal.pay(input))).toBe("CONFLICT");

  await database.withWorkspace(
    ws.id,
    async (tx) => {
      expect(await tx.select().from(invoiceCheckout)).toHaveLength(3);
    },
    { client: true, clientCompanyId: client.id, membershipId: payer.id },
  );
  await database.withWorkspace(
    ws.id,
    async (tx) => {
      expect(await tx.select().from(invoiceCheckout)).toEqual([]);
    },
    { client: true, clientCompanyId: other.id, membershipId: wrong.id },
  );
});
