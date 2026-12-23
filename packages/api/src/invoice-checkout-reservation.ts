import type { Transaction } from "@basewyse/db";
import { invoiceCheckout } from "@basewyse/db/schema";
import { and, eq, sql } from "drizzle-orm";

import type { ApiContext } from "./context.ts";
import {
  CHECKOUT_METADATA,
  fetchStripeSession,
  findStripeSession,
  stripeAmount,
  stripeCheckoutSettings,
} from "./stripe-checkout.ts";

type DatabaseDeps = Pick<ApiContext, "database">;
type Checkout = typeof invoiceCheckout.$inferSelect;
type Session = Awaited<ReturnType<typeof fetchStripeSession>>;

/** The portal can reserve a payable balance without the right to update the invoice row. */
export async function lockCheckoutInvoice(tx: Transaction, invoiceId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${invoiceId}, 41711))`);
}

export async function pendingCheckout(tx: Transaction, invoiceId: string) {
  const [checkout] = await tx
    .select()
    .from(invoiceCheckout)
    .where(and(eq(invoiceCheckout.invoiceId, invoiceId), eq(invoiceCheckout.status, "pending")));
  return checkout;
}

export function checkSession(checkout: Checkout, session: Session) {
  if (
    session.metadata[CHECKOUT_METADATA] !== checkout.id ||
    (checkout.sessionId && checkout.sessionId !== session.id) ||
    session.currency !== checkout.currency.toLowerCase() ||
    session.amount_total !== stripeAmount(checkout.amountMinor, checkout.currency)
  ) {
    throw new Error("Stripe Checkout session did not match its invoice.");
  }
}

export async function failUncreatedCheckout(deps: DatabaseDeps, checkout: Checkout) {
  return deps.database.withWorkspace(checkout.workspaceId, async (tx) => {
    await lockCheckoutInvoice(tx, checkout.invoiceId);
    const [current] = await tx
      .select()
      .from(invoiceCheckout)
      .where(eq(invoiceCheckout.id, checkout.id));
    if (current.status !== "pending" || current.sessionId) {
      return { status: current.status, url: null };
    }
    await tx
      .update(invoiceCheckout)
      .set({ status: "failed" })
      .where(eq(invoiceCheckout.id, checkout.id));
    return { status: "failed" as const, url: null };
  });
}

/** Stripe has had time to report any session created before the fixed expiry. */
export function checkoutRecoveryDue(checkout: Checkout) {
  return Date.now() > checkout.expiresAt.getTime() + 5 * 60 * 1000;
}

/** Allows authorized staff mutations to clear stale reservations without a client's return. */
export async function recoverExpiredCheckout(
  context: DatabaseDeps & {
    workspaceId: string;
    inWorkspace: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
  },
  invoiceId: string,
) {
  const config = stripeCheckoutSettings();
  if (config?.workspaceId !== context.workspaceId) {
    return;
  }
  const checkout = await context.inWorkspace((tx) => pendingCheckout(tx, invoiceId));
  if (!checkout || !checkoutRecoveryDue(checkout)) {
    return;
  }
  try {
    const session = checkout.sessionId
      ? await fetchStripeSession(config, checkout.sessionId)
      : await findStripeSession(config, checkout);
    if (!session) {
      await failUncreatedCheckout(context, checkout);
      return;
    }
    checkSession(checkout, session);
    if (session.status !== "expired" || session.payment_status !== "unpaid") {
      return;
    }
    await context.database.withWorkspace(context.workspaceId, async (tx) => {
      await lockCheckoutInvoice(tx, invoiceId);
      const current = await pendingCheckout(tx, invoiceId);
      if (current?.id === checkout.id && (!current.sessionId || current.sessionId === session.id)) {
        await tx
          .update(invoiceCheckout)
          .set({ status: "failed", sessionId: session.id, sessionUrl: null })
          .where(eq(invoiceCheckout.id, current.id));
      }
    });
  } catch (error) {
    // The mutation still applies its usual reservation rules if Stripe can't confirm the outcome.
    console.error("Could not recover expired Stripe checkout", checkout.id, error);
  }
}
