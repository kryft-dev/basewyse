import { withWorkspace } from "@basewyse/db";
import type { Database, Transaction } from "@basewyse/db";
import {
  clientRequest,
  clientRequestRecipientAllows,
  clientRequestReminder,
  membership,
  user,
  workspace,
} from "@basewyse/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";

import { announceClientRequest } from "./client-requests.ts";
import type { Publisher } from "./realtime.ts";

export interface ClientRequestReminderMail {
  workspaceId: string;
  workspaceName: string;
  deliveryId: string;
  to: string;
}

type SendReminder = (mail: ClientRequestReminderMail) => Promise<void | "unconfirmed">;

async function claimReminder(tx: Transaction) {
  const [row] = await tx
    .select({
      id: clientRequestReminder.id,
      requestId: clientRequestReminder.requestId,
      status: clientRequestReminder.status,
    })
    .from(clientRequestReminder)
    .where(sql`${clientRequestReminder.status} in ('queued', 'sending')
      and ${clientRequestReminder.nextAttemptAt} <= now()`)
    .orderBy(asc(clientRequestReminder.nextAttemptAt), asc(clientRequestReminder.id))
    .limit(1)
    .for("update", { skipLocked: true });

  if (row) {
    await tx
      .update(clientRequestReminder)
      .set({
        status: row.status === "queued" ? "sending" : "unconfirmed",
        nextAttemptAt: sql`now() + interval '5 minutes'`,
      })
      .where(eq(clientRequestReminder.id, row.id));
  }
  return row;
}

async function deliverReminder(
  tx: Transaction,
  workspaceId: string,
  reminder: { id: string; requestId: string },
  send: SendReminder,
) {
  // Serialize sending with resolution. If resolution took the lock first, this email is skipped.
  const [request] = await tx
    .select()
    .from(clientRequest)
    .where(eq(clientRequest.id, reminder.requestId))
    .for("update");
  const [delivery] = await tx
    .select({ id: clientRequestReminder.id })
    .from(clientRequestReminder)
    .where(
      and(eq(clientRequestReminder.id, reminder.id), eq(clientRequestReminder.status, "sending")),
    )
    .for("update");
  if (!request || !delivery) {
    return;
  }
  const [recipient] = request.resolvedAt
    ? []
    : await tx
        .select({ to: user.email, workspaceName: workspace.name })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
        .where(
          and(
            eq(membership.id, request.ownerId),
            clientRequestRecipientAllows(
              membership.id,
              request.companyId,
              request.projectId,
              request.contactId,
            ),
          ),
        );
  let status: "sent" | "skipped" | "failed" | "unconfirmed" = "skipped";
  if (recipient) {
    try {
      status = (await send({ ...recipient, workspaceId, deliveryId: reminder.id })) ?? "sent";
    } catch {
      status = "failed";
    }
  }
  await tx
    .update(clientRequestReminder)
    .set({ status, sentAt: status === "sent" ? new Date() : null })
    .where(eq(clientRequestReminder.id, reminder.id));
}

/** Run one queued delivery per runnable workspace, committing the claim before touching SMTP. */
export async function processClientRequestReminders(
  database: Database,
  send: SendReminder,
  realtime?: Publisher,
  signal?: AbortSignal,
) {
  if (signal?.aborted) {
    return;
  }
  const workspaces = await database.execute<{ workspaceId: string }>(
    sql`select workspace_id as "workspaceId" from public.client_request_reminder_workspaces()`,
  );
  for (const { workspaceId } of workspaces) {
    if (signal?.aborted) {
      return;
    }
    const row = await withWorkspace(database, workspaceId, claimReminder);
    if (row?.status === "queued") {
      await withWorkspace(database, workspaceId, (tx) =>
        deliverReminder(tx, workspaceId, row, send),
      );
    }
    if (row && realtime) {
      await announceClientRequest({ realtime, workspaceId });
    }
  }
}

export function startClientRequestReminderWorker(
  database: Database,
  send: SendReminder,
  realtime: Publisher,
) {
  const stop = new AbortController();
  let running: Promise<void> | undefined;
  const poll = () => {
    running ??= processClientRequestReminders(database, send, realtime, stop.signal)
      .catch(() => console.error("Client request reminder worker could not process the outbox"))
      .finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(poll, 1000);
  poll();
  return {
    async close() {
      stop.abort();
      clearInterval(timer);
      await running;
    },
  };
}
