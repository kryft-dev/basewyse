import type { Transaction } from "@basewyse/db";
import { company, invoiceDelivery, membership, user } from "@basewyse/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import { holds } from "./access.ts";

export const InvoiceDelivery = z.object({
  status: z.enum(["queued", "sent", "failed", "no_recipients"]),
  recipients: z.array(z.string()),
  sentAt: z.date().nullable(),
  canRetry: z.boolean(),
});

export const invoicePortalPath = (invoiceId: string, workspaceId: string) =>
  `/portal/invoices/${encodeURIComponent(invoiceId)}?workspaceId=${encodeURIComponent(workspaceId)}`;

/** The company's billing address and verified client members who can open its invoices. */
export async function invoiceRecipients(tx: Transaction, companyId: string) {
  const [own] = await tx
    .select({ email: company.email })
    .from(company)
    .where(eq(company.id, companyId));
  const members = await tx
    .select({ email: user.email })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      and(
        isNull(membership.removedAt),
        eq(membership.client, true),
        eq(membership.companyId, companyId),
        eq(user.emailVerified, true),
        holds(membership.id, "portal.invoices.view"),
      ),
    );
  const email = z.email();
  const addresses = [own?.email, ...members.map((one) => one.email)].flatMap((value) => {
    const address = value?.trim().toLowerCase() ?? "";
    return email.safeParse(address).success ? [address] : [];
  });
  return [...new Set(addresses)].sort();
}

export async function deliveryOf(tx: Transaction, invoiceId: string) {
  const deliveries = await tx
    .select({
      recipient: invoiceDelivery.recipient,
      status: invoiceDelivery.status,
      sentAt: invoiceDelivery.sentAt,
    })
    .from(invoiceDelivery)
    .where(eq(invoiceDelivery.invoiceId, invoiceId))
    .orderBy(asc(invoiceDelivery.recipient));
  if (deliveries.length === 0) {
    return null;
  }
  const sentAt = deliveries.reduce<Date | null>(
    (latest, row) => (row.sentAt && (!latest || row.sentAt > latest) ? row.sentAt : latest),
    null,
  );
  const canRetry = deliveries.some((row) => row.status === "failed");
  let status: z.infer<typeof InvoiceDelivery>["status"] = "failed";
  if (deliveries.some((row) => row.status === "queued" || row.status === "sending")) {
    status = "queued";
  } else if (deliveries.every((row) => row.status === "sent")) {
    status = "sent";
  } else if (deliveries.every((row) => row.status === "no_recipients")) {
    status = "no_recipients";
  }
  return { status, recipients: deliveries.flatMap((row) => row.recipient ?? []), sentAt, canRetry };
}
