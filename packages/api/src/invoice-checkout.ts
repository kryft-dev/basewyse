import { types } from "node:util";

import type { Transaction } from "@basewyse/db";
import {
  company,
  invoice,
  invoiceCheckout,
  invoiceCheckoutRefund,
  journalLine,
  ledgerAccount,
} from "@basewyse/db/schema";
import { proportion } from "@basewyse/db/currencies";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, isNotNull, isNull, or, sum } from "drizzle-orm";
import { z } from "zod";

import { clientResourceReaders } from "./client-resource.ts";
import type { ApiContext } from "./context.ts";
import {
  checkSession,
  checkoutRecoveryDue,
  failUncreatedCheckout,
  lockCheckoutInvoice,
  pendingCheckout,
} from "./invoice-checkout-reservation.ts";
import { invoicePortalPath } from "./invoice-delivery.ts";
import { accountFor, baseOf, post, settingsOf } from "./ledger.ts";
import {
  announceInvoice,
  invoiceLabel,
  lockInvoice,
  moneyReaders,
  owedOn,
  recordInvoicePayment,
  settledBase,
} from "./money.ts";
import type { LegInput } from "./routes.ts";
import {
  CHECKOUT_METADATA,
  createStripeSession,
  fetchStripeCharge,
  fetchStripePayment,
  fetchStripeRefund,
  fetchStripeSession,
  findStripeSession,
  fromStripeAmount,
  stripeAmount,
  stripeCheckoutIncrement,
  stripeCheckoutSettings,
  stripeHostedUrl,
  StripeRequestError,
  verifyStripeEvent,
} from "./stripe-checkout.ts";
import type { StripeCharge, StripeCheckoutSettings, StripeRefund } from "./stripe-checkout.ts";

type Checkout = typeof invoiceCheckout.$inferSelect;
type CheckoutDeps = Pick<ApiContext, "database" | "realtime">;
type Session = Awaited<ReturnType<typeof fetchStripeSession>>;
type Intent = Awaited<ReturnType<typeof fetchStripePayment>>;

export const CheckoutStatus = z.object({
  canPay: z.boolean(),
  canResume: z.boolean(),
  status: z.enum(["pending", "failed", "paid", "partly_refunded", "refunded"]).nullable(),
  amountMinor: z.number().int().nullable(),
  refundedMinor: z.number().int(),
  receiptUrl: z.url().nullable(),
});

export const CheckoutLink = z.object({
  url: z.url().nullable(),
  status: z.enum(["pending", "failed", "paid"]),
});

export async function invoiceCheckoutStatus(
  tx: Transaction,
  workspaceId: string,
  page: { id: string; dueMinor: number; currency: string; state: string },
  mayPay: boolean,
) {
  const attempts = await tx
    .select({
      paymentId: invoiceCheckout.paymentId,
      status: invoiceCheckout.status,
      amountMinor: invoiceCheckout.amountMinor,
      refundedMinor: invoiceCheckout.refundedMinor,
      customerCreditMinor: invoiceCheckout.customerCreditMinor,
      receiptUrl: invoiceCheckout.receiptUrl,
      expiresAt: invoiceCheckout.expiresAt,
    })
    .from(invoiceCheckout)
    .where(eq(invoiceCheckout.invoiceId, page.id))
    .orderBy(desc(invoiceCheckout.createdAt), desc(invoiceCheckout.id));
  const current = attempts[0];
  const enabled = mayPay && stripeCheckoutSettings()?.workspaceId === workspaceId;
  const pending = current?.status === "pending";
  const increment = stripeCheckoutIncrement(page.currency);
  const payable = page.state === "sent" || page.state === "partly_paid";
  const receipts = new Map(attempts.map((one) => [one.paymentId, one]));
  const status: z.infer<typeof CheckoutStatus> = {
    canPay: enabled && !pending && payable && increment !== null && page.dueMinor >= increment,
    canResume: enabled && pending && payable && page.dueMinor >= current.amountMinor,
    status: current?.refundedMinor
      ? current.refundedMinor === current.amountMinor
        ? "refunded"
        : "partly_refunded"
      : (current?.status ?? null),
    amountMinor: current?.amountMinor ?? null,
    refundedMinor: current?.refundedMinor ?? 0,
    receiptUrl: current?.receiptUrl ?? null,
  };
  return { status, receipts };
}

export async function reserveInvoiceCheckout(
  tx: Transaction,
  context: { workspaceId: string; membership: { id: string; companyId: string | null } },
  id: string,
  amountMinor?: number,
) {
  await lockCheckoutInvoice(tx, id);
  const [row] = context.membership.companyId
    ? await tx
        .select()
        .from(invoice)
        .where(
          and(
            eq(invoice.id, id),
            eq(invoice.companyId, context.membership.companyId),
            isNotNull(invoice.number),
          ),
        )
    : [];
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such invoice in this portal." });
  }
  const config = stripeCheckoutSettings();
  if (config?.workspaceId !== context.workspaceId) {
    throw new ORPCError("PRECONDITION_FAILED", { message: "Online payments are unavailable." });
  }
  const pending = await pendingCheckout(tx, row.id);
  if (pending) {
    const { due } = await owedOn(tx, row.id);
    if (pending.amountMinor > due) {
      throw new ORPCError("CONFLICT", {
        message: "The invoice balance changed. This checkout can no longer be resumed.",
      });
    }
    if (amountMinor !== undefined && amountMinor !== pending.amountMinor) {
      throw new ORPCError("CONFLICT", {
        message: "A different amount is already reserved by checkout.",
      });
    }
    return { checkout: pending, config };
  }
  const { due } = await owedOn(tx, row.id);
  if (row.status !== "sent" || due <= 0) {
    throw new ORPCError("CONFLICT", { message: "This invoice has no payable balance." });
  }
  const amount = amountMinor ?? due;
  if (amount > due || stripeAmount(amount, row.currency) === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a valid online payment amount up to the balance due.",
    });
  }
  const [clearing] = await tx
    .select({ id: ledgerAccount.id })
    .from(ledgerAccount)
    .where(
      and(
        eq(ledgerAccount.id, config.clearingAccountId),
        eq(ledgerAccount.kind, "asset"),
        eq(ledgerAccount.cash, true),
        eq(ledgerAccount.receiptRequired, false),
        isNull(ledgerAccount.companyId),
        isNull(ledgerAccount.archivedAt),
      ),
    );
  if (!clearing) {
    throw new ORPCError("PRECONDITION_FAILED", { message: "Online payments are unavailable." });
  }
  const [checkout] = await tx
    .insert(invoiceCheckout)
    .values({
      workspaceId: context.workspaceId,
      invoiceId: row.id,
      startedById: context.membership.id,
      clearingAccountId: config.clearingAccountId,
      currency: row.currency,
      amountMinor: amount,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      returnUrl: new URL(invoicePortalPath(row.id, context.workspaceId), config.baseUrl).href,
    })
    .returning();
  return { checkout, config };
}

const providerUnavailable = (cause: unknown) =>
  new ORPCError("SERVICE_UNAVAILABLE", {
    message: "Stripe could not be reached. Try to resume the online payment in a moment.",
    cause,
  });

async function updateSession(deps: CheckoutDeps, checkout: Checkout, session: Session) {
  return deps.database.withWorkspace(checkout.workspaceId, async (tx) => {
    await lockCheckoutInvoice(tx, checkout.invoiceId);
    const [current] = await tx
      .select()
      .from(invoiceCheckout)
      .where(eq(invoiceCheckout.id, checkout.id));
    if (!current || (current.sessionId && current.sessionId !== session.id)) {
      throw new Error("Stripe Checkout session changed.");
    }
    if (current.status !== "pending") {
      return { status: current.status, url: null };
    }
    const status = session.status === "expired" ? "failed" : "pending";
    const url =
      session.status === "open" ? stripeHostedUrl(session.url, "checkout.stripe.com") : null;
    await tx
      .update(invoiceCheckout)
      .set({ sessionId: session.id, sessionUrl: url, status })
      .where(eq(invoiceCheckout.id, checkout.id));
    return { status, url } satisfies z.infer<typeof CheckoutLink>;
  });
}

async function sessionForCheckout(config: StripeCheckoutSettings, checkout: Checkout) {
  if (checkout.sessionId) {
    return fetchStripeSession(config, checkout.sessionId);
  }
  // Stripe requires expiry to be at least 30 minutes from session creation. Search its session
  // history once this attempt can no longer be created with the original idempotent request.
  if (checkout.expiresAt.getTime() - Date.now() < 31 * 60 * 1000) {
    return findStripeSession(config, checkout);
  }
  const amount = stripeAmount(checkout.amountMinor, checkout.currency);
  if (amount === null) {
    throw new Error("The reserved amount could no longer be converted to Stripe's currency.");
  }
  return createStripeSession(config, { ...checkout, amount });
}

export async function openInvoiceCheckout(
  deps: CheckoutDeps,
  config: StripeCheckoutSettings,
  checkout: Checkout,
) {
  if (checkout.sessionId && checkout.expiresAt.getTime() > Date.now() && checkout.sessionUrl) {
    return { status: "pending" as const, url: checkout.sessionUrl };
  }
  try {
    const session = await sessionForCheckout(config, checkout);
    if (!session) {
      // The fixed expiry prevents another request creating this attempt during recovery.
      return checkoutRecoveryDue(checkout)
        ? await failUncreatedCheckout(deps, checkout)
        : { status: "pending" as const, url: null };
    }
    checkSession(checkout, session);
    if (session.payment_status === "paid") {
      await syncSession(deps, config, session);
    }
    return await updateSession(deps, checkout, session);
  } catch (error) {
    // Stripe rejected the invoice amount or currency before it created a session.
    if (
      error instanceof StripeRequestError &&
      error.status === 400 &&
      error.kind === "invalid_request_error" &&
      ["amount_too_small", "amount_too_large", "currency_not_supported"].includes(error.code ?? "")
    ) {
      await failUncreatedCheckout(deps, checkout);
      throw new ORPCError("BAD_REQUEST", {
        message: "Stripe cannot accept this amount or currency.",
      });
    }
    throw providerUnavailable(error);
  }
}

function stripeBalance(balance: NonNullable<StripeCharge["balance_transaction"]>) {
  const currency = balance.currency.toUpperCase();
  const amount = fromStripeAmount(balance.amount, currency);
  const fee = fromStripeAmount(balance.fee, currency);
  const net = fromStripeAmount(balance.net, currency);
  if (amount - fee !== net) {
    throw new Error("The Stripe balance transaction does not reconcile.");
  }
  return {
    currency,
    amount,
    fee,
    net,
    day: new Date(balance.created * 1000).toISOString().slice(0, 10),
  };
}

async function recordStripeCharge(
  tx: Transaction,
  checkout: Checkout,
  row: Awaited<ReturnType<typeof lockInvoice>>,
  charge: StripeCharge,
  sessionId?: string,
) {
  if (
    checkout.status === "failed" ||
    (checkout.chargeId && checkout.chargeId !== charge.id) ||
    (checkout.sessionId && sessionId && checkout.sessionId !== sessionId) ||
    !charge.paid ||
    !charge.captured ||
    charge.currency !== checkout.currency.toLowerCase() ||
    charge.amount_captured !== stripeAmount(checkout.amountMinor, checkout.currency)
  ) {
    throw new Error("Stripe charge did not match its invoice.");
  }
  if (checkout.status === "paid") {
    return checkout;
  }
  if (!charge.balance_transaction) {
    throw new Error("Stripe hasn't issued a balance transaction yet.");
  }
  const balance = stripeBalance(charge.balance_transaction);
  const sameCurrency = balance.currency === checkout.currency;
  if (
    balance.amount <= 0 ||
    balance.fee < 0 ||
    (sameCurrency && balance.amount !== checkout.amountMinor)
  ) {
    throw new Error("Stripe returned unexpected settlement amounts.");
  }
  const legs: Array<LegInput> = [];
  if (!sameCurrency) {
    legs.push({
      kind: "conversion",
      toCurrency: balance.currency,
      toMinor: balance.amount,
      note: "Stripe conversion",
    });
  }
  if (balance.fee) {
    legs.push({
      kind: "platform_fee",
      currency: balance.currency,
      amountMinor: balance.fee,
      note: "Stripe processing fee",
    });
  }
  const caller = { workspaceId: checkout.workspaceId, membership: { id: checkout.startedById } };
  const made = await recordInvoicePayment(
    tx,
    caller,
    row,
    {
      invoiceId: row.id,
      amountMinor: checkout.amountMinor,
      accountId: checkout.clearingAccountId,
      method: "stripe",
      reference: charge.id,
      receivedOn: balance.day,
      route: "Stripe Checkout",
      legs,
      net: { currency: balance.currency, amountMinor: balance.net },
    },
    await owedOn(tx, row.id),
    true,
  );
  const [settled] = await tx
    .update(invoiceCheckout)
    .set({
      status: "paid",
      sessionId: sessionId ?? checkout.sessionId,
      sessionUrl: null,
      chargeId: charge.id,
      paymentId: made.id,
      receivableBaseMinor: made.receivableBaseMinor,
      customerCreditMinor: made.customerCreditMinor,
      customerCreditBaseMinor: made.customerCreditBaseMinor,
      receiptUrl: stripeHostedUrl(charge.receipt_url, "pay.stripe.com"),
    })
    .where(eq(invoiceCheckout.id, checkout.id))
    .returning();
  return settled;
}

async function postRefundMovement(
  tx: Transaction,
  checkout: Checkout,
  row: Awaited<ReturnType<typeof lockInvoice>>,
  refund: StripeRefund,
  allocations: Array<{ accountId: string; amountMinor: number; baseMinor: number }>,
  balance: ReturnType<typeof stripeBalance>,
) {
  const caller = { workspaceId: checkout.workspaceId, membership: { id: checkout.startedById } };
  const settings = await settingsOf(tx, caller, checkout.currency);
  const [who] = await tx
    .select({ id: company.id, name: company.name })
    .from(company)
    .where(eq(company.id, row.companyId));
  const cashBase = await baseOf(tx, settings, balance.net, balance.currency, balance.day);
  const grossBase = await baseOf(tx, settings, balance.amount, balance.currency, balance.day);
  return post(tx, caller, {
    postedOn: balance.day,
    memo: `Stripe ${balance.amount < 0 ? "refund" : "failed refund"} for ${invoiceLabel(row.number ?? 0)}`,
    reference: refund.id,
    payee: who.name,
    notes: "Stripe Checkout",
    source: "reversal",
    invoiceId: row.id,
    paymentId: checkout.paymentId,
    settle: true,
    lines: [
      ...allocations.map((line) => ({ ...line, currency: checkout.currency })),
      {
        accountId: checkout.clearingAccountId,
        currency: balance.currency,
        amountMinor: balance.net,
        baseMinor: cashBase,
      },
      ...(balance.fee
        ? [
            {
              accountId: await accountFor(tx, caller, "fees_platform"),
              currency: balance.currency,
              amountMinor: balance.fee,
              baseMinor: grossBase - cashBase,
            },
          ]
        : []),
    ],
  });
}

async function recordStripeRefund(
  tx: Transaction,
  checkout: Checkout,
  row: Awaited<ReturnType<typeof lockInvoice>>,
  refund: StripeRefund,
) {
  const [existing] = await tx
    .select()
    .from(invoiceCheckoutRefund)
    .where(eq(invoiceCheckoutRefund.refundId, refund.id));
  const failed = refund.status === "failed";
  if (existing?.failureEntryId || (existing && !failed)) {
    return false;
  }
  const amount = fromStripeAmount(refund.amount, checkout.currency);
  if (
    refund.currency !== checkout.currency.toLowerCase() ||
    refund.charge !== checkout.chargeId ||
    amount <= 0 ||
    checkout.receivableBaseMinor === null ||
    (existing && (existing.checkoutId !== checkout.id || existing.amountMinor !== amount))
  ) {
    throw new Error("Stripe refund did not match its invoice.");
  }
  // A failed refund without any provider balance movements never affected cash or receivables.
  if (failed && !existing && !refund.balance_transaction && !refund.failure_balance_transaction) {
    return false;
  }

  const [receivable] = await tx
    .select({ id: ledgerAccount.id })
    .from(ledgerAccount)
    .where(and(eq(ledgerAccount.code, "receivable"), eq(ledgerAccount.companyId, row.companyId)));
  const [creditAccount] = await tx
    .select({ id: ledgerAccount.id })
    .from(ledgerAccount)
    .where(
      and(eq(ledgerAccount.code, "customer_credit"), eq(ledgerAccount.companyId, row.companyId)),
    );
  const caller = { workspaceId: checkout.workspaceId, membership: { id: checkout.startedById } };
  const getCreditAccount = async () => {
    if (creditAccount) {
      return creditAccount.id;
    }
    const [who] = await tx
      .select({ id: company.id, name: company.name })
      .from(company)
      .where(eq(company.id, row.companyId));
    return accountFor(tx, caller, "customer_credit", { company: who });
  };
  const allocations = async (
    arMinor: number,
    arBase: number,
    creditMinor: number,
    creditBase: number,
  ) => {
    const lines = [{ accountId: receivable.id, amountMinor: arMinor, baseMinor: arBase }];
    if (creditMinor) {
      lines.push({
        accountId: await getCreditAccount(),
        amountMinor: creditMinor,
        baseMinor: creditBase,
      });
    }
    return lines;
  };
  let total = checkout.refundedMinor;
  let credit = checkout.customerCreditMinor;
  let creditBase = checkout.customerCreditBaseMinor;
  let entryId = existing?.entryId;
  let refundAr: number;
  let refundArBase: number;
  let refundCreditBase: number;

  if (entryId) {
    const lines = await tx
      .select({
        accountId: journalLine.accountId,
        amountMinor: journalLine.amountMinor,
        baseMinor: journalLine.baseMinor,
      })
      .from(journalLine)
      .where(eq(journalLine.entryId, entryId));
    const arLine = lines.find((line) => line.accountId === receivable.id);
    const creditLine = lines.find((line) => line.accountId === creditAccount?.id);
    refundAr = arLine?.amountMinor ?? 0;
    refundArBase = arLine?.baseMinor ?? 0;
    refundCreditBase = creditLine?.baseMinor ?? 0;
  } else {
    if (
      !refund.balance_transaction ||
      amount > checkout.amountMinor ||
      (!failed && total + amount > checkout.amountMinor)
    ) {
      throw new Error("Stripe refund balance details did not match its invoice.");
    }
    const balance = stripeBalance(refund.balance_transaction);
    if (
      balance.amount >= 0 ||
      (balance.currency === checkout.currency && -balance.amount !== amount)
    ) {
      throw new Error("Stripe returned unexpected refund amounts.");
    }
    const [applied] = await tx
      .select({ base: sum(journalLine.baseMinor) })
      .from(invoiceCheckoutRefund)
      .innerJoin(
        journalLine,
        or(
          eq(journalLine.entryId, invoiceCheckoutRefund.entryId),
          eq(journalLine.entryId, invoiceCheckoutRefund.failureEntryId),
        ),
      )
      .where(
        and(
          eq(invoiceCheckoutRefund.checkoutId, checkout.id),
          eq(journalLine.accountId, receivable.id),
        ),
      );
    const refundCredit = Math.min(amount, credit);
    refundCreditBase = proportion(creditBase, refundCredit, credit);
    refundAr = amount - refundCredit;
    refundArBase = failed
      ? proportion(checkout.receivableBaseMinor, refundAr, checkout.amountMinor)
      : proportion(
          checkout.receivableBaseMinor - Number(applied.base ?? 0),
          refundAr,
          checkout.amountMinor - total - credit,
        );
    entryId = await postRefundMovement(
      tx,
      checkout,
      row,
      refund,
      await allocations(refundAr, refundArBase, refundCredit, refundCreditBase),
      balance,
    );
    total += amount;
    credit -= refundCredit;
    creditBase -= refundCreditBase;
  }

  let failureEntryId: string | null = null;
  if (failed) {
    if (!refund.failure_balance_transaction) {
      throw new Error("Stripe hasn't issued the refund failure balance transaction yet.");
    }
    const balance = stripeBalance(refund.failure_balance_transaction);
    if (
      balance.amount <= 0 ||
      (balance.currency === checkout.currency && balance.amount !== amount)
    ) {
      throw new Error("Stripe returned unexpected refund failure amounts.");
    }
    // A subsequent payment may have already settled this receivable. Apply returned funds only
    // against what is currently owed. An in-flight checkout can settle later into customer credit.
    const owed = await owedOn(tx, row.id);
    const restoredAr = Math.min(refundAr, Math.max(0, owed.due));
    const restoredArBase = restoredAr ? settledBase(owed, restoredAr) : 0;
    const restoredCredit = amount - restoredAr;
    // Return the original credit's carrying value and value the newly unapplied share separately.
    // Any difference from the returned funds posts to realised FX in postRefundMovement.
    const restoredCreditBase =
      refundCreditBase + proportion(refundArBase, refundAr - restoredAr, refundAr);
    failureEntryId = await postRefundMovement(
      tx,
      checkout,
      row,
      refund,
      await allocations(-restoredAr, -restoredArBase, -restoredCredit, -restoredCreditBase),
      balance,
    );
    total -= amount;
    credit += restoredCredit;
    creditBase += restoredCreditBase;
  }
  if (existing) {
    await tx
      .update(invoiceCheckoutRefund)
      .set({ failureEntryId })
      .where(eq(invoiceCheckoutRefund.id, existing.id));
  } else {
    await tx.insert(invoiceCheckoutRefund).values({
      workspaceId: checkout.workspaceId,
      checkoutId: checkout.id,
      refundId: refund.id,
      amountMinor: amount,
      entryId,
      failureEntryId,
    });
  }
  await tx
    .update(invoiceCheckout)
    .set({ refundedMinor: total, customerCreditMinor: credit, customerCreditBaseMinor: creditBase })
    .where(eq(invoiceCheckout.id, checkout.id));
  return true;
}

async function withCheckout(
  deps: CheckoutDeps,
  config: StripeCheckoutSettings,
  checkoutId: string | undefined,
  change: (
    tx: Transaction,
    checkout: Checkout,
    row: Awaited<ReturnType<typeof lockInvoice>>,
  ) => Promise<boolean>,
) {
  if (!z.uuid().safeParse(checkoutId).success) {
    return;
  }
  const changed = await deps.database.withWorkspace(config.workspaceId, async (tx) => {
    const [found] = await tx
      .select({ invoiceId: invoiceCheckout.invoiceId })
      .from(invoiceCheckout)
      .where(eq(invoiceCheckout.id, checkoutId!));
    if (!found) {
      return null;
    }
    const row = await lockInvoice(tx, found.invoiceId);
    const [checkout] = await tx
      .select()
      .from(invoiceCheckout)
      .where(eq(invoiceCheckout.id, checkoutId!));
    if (!(await change(tx, checkout, row))) {
      return null;
    }
    const clients = await clientResourceReaders(tx, row, "portal.invoices.view");
    return { id: row.id, to: [...(await moneyReaders(tx, row.projectId)), ...clients] };
  });
  if (changed) {
    try {
      await announceInvoice(
        { realtime: deps.realtime, workspaceId: config.workspaceId },
        changed.id,
        changed.to,
      );
    } catch {
      console.error("Could not notify invoice readers about Stripe checkout");
    }
  }
}

async function syncSession(deps: CheckoutDeps, config: StripeCheckoutSettings, session: Session) {
  const checkoutId = session.metadata[CHECKOUT_METADATA];
  if (!checkoutId) {
    return;
  }
  const intent =
    session.payment_status === "paid" && session.payment_intent
      ? await fetchStripePayment(config, session.payment_intent)
      : null;
  await withCheckout(deps, config, checkoutId, async (tx, checkout, row) => {
    checkSession(checkout, session);
    if (session.status === "expired" && checkout.status === "pending") {
      await tx
        .update(invoiceCheckout)
        .set({ status: "failed", sessionId: session.id, sessionUrl: null })
        .where(eq(invoiceCheckout.id, checkout.id));
      return true;
    }
    if (session.payment_status !== "paid") {
      return false;
    }
    if (
      intent?.status !== "succeeded" ||
      intent.metadata[CHECKOUT_METADATA] !== checkout.id ||
      !intent.latest_charge
    ) {
      throw new Error("Stripe has yet to confirm this invoice's charge.");
    }
    await recordStripeCharge(tx, checkout, row, intent.latest_charge, session.id);
    return checkout.status !== "paid";
  });
}

async function syncRefund(
  deps: CheckoutDeps,
  config: StripeCheckoutSettings,
  refund: StripeRefund,
) {
  if (!["succeeded", "failed"].includes(refund.status) || !refund.charge) {
    return;
  }
  const charge = await fetchStripeCharge(config, refund.charge);
  if (!charge.payment_intent) {
    return;
  }
  const intent: Intent = await fetchStripePayment(config, charge.payment_intent);
  await withCheckout(
    deps,
    config,
    intent.metadata[CHECKOUT_METADATA],
    async (tx, checkout, row) => {
      if (intent.status !== "succeeded" || intent.latest_charge?.id !== charge.id) {
        throw new Error("Stripe refund did not match its payment intent.");
      }
      const settled = await recordStripeCharge(tx, checkout, row, charge);
      return recordStripeRefund(tx, settled, row, refund);
    },
  );
}

const WEBHOOK_BODY_LIMIT = 256 * 1024;

async function readWebhook(request: Request) {
  const stream = request.body?.getReader();
  if (!stream) {
    return null;
  }
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for (;;) {
    const result = await stream.read();
    if (result.done) {
      return Buffer.concat(chunks, size);
    }
    const chunk: unknown = result.value;
    if (!types.isUint8Array(chunk)) {
      return null;
    }
    size += chunk.byteLength;
    if (size > WEBHOOK_BODY_LIMIT) {
      await stream.cancel();
      return null;
    }
    chunks.push(chunk);
  }
}

/** Incoming Stripe requests are authenticated by the raw body signature, independent of sessions. */
export async function stripeCheckoutWebhook(request: Request, deps: CheckoutDeps) {
  const config = stripeCheckoutSettings();
  if (!config) {
    return new Response(null, { status: 404 });
  }
  const body = await readWebhook(request);
  if (!body) {
    return new Response(null, { status: 413 });
  }
  const event = verifyStripeEvent(config, body, request.headers.get("stripe-signature"));
  if (!event) {
    return new Response(null, { status: 400 });
  }
  const { id } = event.data.object;
  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.expired":
        await syncSession(deps, config, await fetchStripeSession(config, id));
        break;
      case "refund.failed":
      case "refund.created":
      case "refund.updated":
        await syncRefund(deps, config, await fetchStripeRefund(config, id));
        break;
    }
  } catch {
    // Stripe will retry when provider balance details or a ledger prerequisite become available.
    console.error("Stripe webhook could not reconcile its event", event.type, id);
    return new Response(null, { status: 503 });
  }
  return new Response(null, { status: 204 });
}
