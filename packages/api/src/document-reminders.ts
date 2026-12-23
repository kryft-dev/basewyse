import { enterWorkspace } from "@basewyse/db";
import type { Transaction } from "@basewyse/db";
import { document, documentReminder, membership, user, workspace } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";

import { holds } from "./access.ts";
import { clientResourceAccess } from "./client-resource.ts";
import type { DocumentRow } from "./documents.ts";
import { documentEventLine, signersOf, signingOpen, utcDay } from "./documents.ts";
import { accessFor, scopeFor } from "./procedures.ts";

export interface DocumentReminderMail {
  workspaceId: string;
  workspaceName: string;
  documentId: string;
  deliveryId: string;
  to: string;
  client: boolean;
}

export type SendDocumentReminder = (mail: DocumentReminderMail) => Promise<void | "unconfirmed">;

async function reminderRecipients(tx: Transaction, row: DocumentRow, recipientId?: string) {
  const signers = (await signersOf(tx, row)).filter((one) => !one.signature);
  const agency = signers.filter((one) => one.side === "agency");
  const party = signers.filter((one) => one.side === "party" && one.companyId === row.companyId);
  const recipients = await tx
    .select({
      id: membership.id,
      owner: membership.owner,
      client: membership.client,
      companyId: membership.companyId,
      to: user.email,
      workspaceName: workspace.name,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
    .where(
      and(
        eq(membership.workspaceId, row.workspaceId),
        isNull(membership.removedAt),
        eq(user.emailVerified, true),
        recipientId ? eq(membership.id, recipientId) : undefined,
        or(
          agency.length
            ? and(
                eq(membership.client, false),
                holds(membership.id, "document.sign_on_behalf"),
                holds(membership.id, "document.view.own"),
              )
            : undefined,
          party.length && row.companyId
            ? and(
                eq(membership.client, true),
                eq(membership.companyId, row.companyId),
                clientResourceAccess(row),
                holds(membership.id, "portal.documents.view"),
                holds(membership.id, "portal.documents.sign"),
              )
            : undefined,
        ) ?? sql`false`,
      ),
    );
  return recipients.filter((member) =>
    (member.client ? party : agency).some((line) => {
      if (line.membershipId) {
        return line.membershipId === member.id;
      }
      return !line.contactId || line.email === member.to.trim().toLowerCase();
    }),
  );
}

export async function queueDocumentReminder(
  tx: Transaction,
  context: { workspaceId: string; membership: { id: string }; clientAddress?: string },
  row: DocumentRow,
) {
  if (!signingOpen(row) || !row.currentVersionId || !row.sentAt || row.review === "red") {
    throw new ORPCError("CONFLICT", {
      message: "Only a document out for signing can be reminded.",
    });
  }
  const recipients = await reminderRecipients(tx, row);
  if (!recipients.length) {
    throw new ORPCError("CONFLICT", { message: "No eligible signers are waiting for a reminder." });
  }
  const versionId = row.currentVersionId;
  const signingStartedAt = row.sentAt;
  const sentDay = utcDay();
  const queued = await tx
    .insert(documentReminder)
    .values(
      recipients.map(({ id: recipientId }) => ({
        workspaceId: row.workspaceId,
        documentId: row.id,
        versionId,
        signingStartedAt,
        recipientId,
        sentDay,
      })),
    )
    .onConflictDoNothing({
      target: [documentReminder.versionId, documentReminder.recipientId, documentReminder.sentDay],
    })
    .returning({ id: documentReminder.id });
  if (queued.length > 0) {
    await documentEventLine(tx, context, row.id, "reminder_queued", {
      version: versionId,
      recipients: queued.length,
    });
  }
  return queued.length;
}

export async function claimDocumentReminder(tx: Transaction) {
  const [row] = await tx
    .select()
    .from(documentReminder)
    .where(
      sql`${documentReminder.status} in ('queued', 'sending')
        and ${documentReminder.nextAttemptAt} <= now()`,
    )
    .orderBy(asc(documentReminder.nextAttemptAt), asc(documentReminder.id))
    .limit(1)
    .for("update", { skipLocked: true });
  if (row) {
    await tx
      .update(documentReminder)
      .set({
        status: row.status === "queued" ? "sending" : "unconfirmed",
        nextAttemptAt: sql`now() + interval '5 minutes'`,
      })
      .where(eq(documentReminder.id, row.id));
    if (row.status === "sending") {
      await reminderEvent(tx, row, "unconfirmed");
    }
  }
  return row;
}

type Reminder = typeof documentReminder.$inferSelect;
type Outcome = "sent" | "skipped" | "failed" | "unconfirmed";

function reminderEvent(tx: Transaction, reminder: Reminder, status: Outcome) {
  return documentEventLine(tx, reminder, reminder.documentId, `reminder_${status}`, {
    version: reminder.versionId,
    delivery: reminder.id,
  });
}

/** Recheck the recipient and the signing round after the claim and before contacting SMTP. */
export async function deliverDocumentReminder(
  tx: Transaction,
  reminder: Reminder,
  send: SendDocumentReminder,
) {
  const [row] = await tx
    .select()
    .from(document)
    .where(eq(document.id, reminder.documentId))
    .for("update");
  const [delivery] = await tx
    .select({ id: documentReminder.id })
    .from(documentReminder)
    .where(and(eq(documentReminder.id, reminder.id), eq(documentReminder.status, "sending")))
    .for("update");
  if (!row || !delivery) {
    return;
  }
  let status: Outcome = "skipped";
  if (
    signingOpen(row) &&
    row.review !== "red" &&
    row.currentVersionId === reminder.versionId &&
    row.sentAt?.getTime() === reminder.signingStartedAt.getTime()
  ) {
    const [member] = await reminderRecipients(tx, row, reminder.recipientId);
    if (member) {
      // Match the recipient's actual document scope, including restrictions on private projects.
      const access = await accessFor({ database: { db: tx } }, reminder.workspaceId, member);
      await enterWorkspace(tx, reminder.workspaceId, scopeFor(member, access));
      const [visible] = await tx
        .select({ id: document.id })
        .from(document)
        .where(eq(document.id, row.id));
      await enterWorkspace(tx, reminder.workspaceId);
      if (visible) {
        try {
          status =
            (await send({
              workspaceId: reminder.workspaceId,
              workspaceName: member.workspaceName,
              documentId: row.id,
              deliveryId: reminder.id,
              to: member.to,
              client: member.client,
            })) ?? "sent";
        } catch {
          status = "failed";
        }
      }
    }
  }
  await tx.update(documentReminder).set({ status }).where(eq(documentReminder.id, reminder.id));
  await reminderEvent(tx, reminder, status);
}
