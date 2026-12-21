import type { Transaction } from "@basewyse/db";
import { company, invoiceDelivery, membership, project, user } from "@basewyse/db/schema";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { holds } from "./access.ts";
import { clientResourceAccess } from "./client-resource.ts";
import type { ClientResource } from "./client-resource.ts";

export const InvoiceDelivery = z.object({
  status: z.enum(["queued", "sent", "failed", "no_recipients"]),
  recipients: z.array(z.string()),
  sentAt: z.date().nullable(),
  canRetry: z.boolean(),
});

export const invoicePortalPath = (invoiceId: string, workspaceId: string) =>
  `/portal/invoices/${encodeURIComponent(invoiceId)}?workspaceId=${encodeURIComponent(workspaceId)}`;

/** A programme invoice goes only to members with access to it. */
export async function invoiceRecipients(
  tx: Transaction,
  scope: ClientResource & { companyId: string },
) {
  // Serialise billing fallback with changes to the linked project's programme. Reminders also
  // keep this lock until their mail request finishes inside the enclosing transaction.
  const [parent] = scope.projectId
    ? await tx
        .select({ programmeId: project.programmeId })
        .from(project)
        .where(and(eq(project.id, scope.projectId), eq(project.companyId, scope.companyId)))
        .for("share")
    : [{ programmeId: null }];
  const [own] =
    scope.programmeId === null && parent?.programmeId === null
      ? await tx
          .select({ email: company.email })
          .from(company)
          .where(eq(company.id, scope.companyId))
      : [];
  const billingAddress = own?.email.trim().toLowerCase() ?? "";
  const members = await tx
    .select({
      email: user.email,
      eligible: sql<boolean>`(${isNull(membership.removedAt)} and ${user.emailVerified}
        and ${holds(membership.id, "portal.invoices.view")} and ${clientResourceAccess(scope)})`,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      and(
        eq(membership.client, true),
        or(
          eq(membership.companyId, scope.companyId),
          billingAddress ? sql`lower(trim(${user.email})) = ${billingAddress}` : undefined,
        ),
      ),
    );
  const checked = new Set<string>();
  const allowed = new Set<string>();
  const email = z.email();
  for (const member of members) {
    const address = member.email.trim().toLowerCase();
    checked.add(address);
    if (member.eligible && email.safeParse(address).success) {
      allowed.add(address);
    }
  }
  // A billing mailbox cannot act as an alternate delivery path to a known excluded account.
  if (!checked.has(billingAddress) && email.safeParse(billingAddress).success) {
    allowed.add(billingAddress);
  }
  return [...allowed].sort();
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
