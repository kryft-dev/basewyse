import type { Transaction } from "@basewyse/db";
import { invoiceCheckout } from "@basewyse/db/schema";
import { and, eq, sql } from "drizzle-orm";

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
