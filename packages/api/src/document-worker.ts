import { canMove, SIGNING_STATUSES } from "@basewyse/db/documents";
import { document } from "@basewyse/db/schema";
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";

import { clientResourceReaders } from "./client-resource.ts";
import type { ApiContext } from "./context.ts";
import { claimDocumentReminder, deliverDocumentReminder } from "./document-reminders.ts";
import type { SendDocumentReminder } from "./document-reminders.ts";
import {
  announceDocument,
  documentEventLine,
  executeIfSigned,
  signedToCompletion,
  utcDay,
} from "./documents.ts";

type WorkerContext = Pick<ApiContext, "database" | "realtime">;

const due = (day: string) =>
  and(inArray(document.status, [...SIGNING_STATUSES, "executed"]), lt(document.expiresOn, day));

export async function expireDueDocument(
  context: WorkerContext,
  workspaceId: string,
  id: string,
  day: string,
) {
  const result = await context.database.withWorkspace(workspaceId, async (tx) => {
    const [row] = await tx
      .select()
      .from(document)
      .where(and(eq(document.id, id), due(day)))
      .for("update", { skipLocked: true });
    if (!row || !canMove(row.status, "expired")) {
      return null;
    }
    const signer = await signedToCompletion(tx, row);
    if (signer) {
      return { signer };
    }
    await tx.update(document).set({ status: "expired" }).where(eq(document.id, id));
    await documentEventLine(tx, { workspaceId }, id, "expired", {
      automatic: true,
      expiresOn: row.expiresOn,
    });
    return { clients: await clientResourceReaders(tx, row, "portal.documents.view") };
  });
  if (result?.signer) {
    // Recording the last signature and sealing use separate transactions. Recover the seal if
    // the signer request stopped between them. Expiry may then proceed without discarding it.
    await executeIfSigned(context, workspaceId, id, result.signer);
    return;
  }
  if (result?.clients) {
    await announceDocument(context, workspaceId, id, result.clients);
  }
}

/** One batch of due documents and one queued mail per runnable workspace. */
export async function processDocumentFollowUp(
  context: WorkerContext,
  send: SendDocumentReminder,
  day = utcDay(),
  signal?: AbortSignal,
) {
  const workspaces = await context.database.db.execute<{ workspaceId: string }>(
    sql`select workspace_id as "workspaceId" from public.document_follow_up_workspaces(${day}::date)`,
  );
  const { withWorkspace } = context.database;
  for (const { workspaceId } of workspaces) {
    if (signal?.aborted) {
      return;
    }
    const dueDocuments = await withWorkspace(workspaceId, (tx) =>
      tx
        .select({ id: document.id })
        .from(document)
        .where(due(day))
        .orderBy(asc(document.expiresOn), asc(document.id))
        .limit(25),
    );
    for (const { id } of dueDocuments) {
      if (signal?.aborted) {
        return;
      }
      await expireDueDocument(context, workspaceId, id, day).catch(() =>
        console.error("Document follow-up could not expire a document", id),
      );
    }

    const reminder = await withWorkspace(workspaceId, claimDocumentReminder);
    if (reminder?.status === "queued") {
      await withWorkspace(workspaceId, (tx) => deliverDocumentReminder(tx, reminder, send));
    }
    if (reminder) {
      await announceDocument(context, workspaceId, reminder.documentId);
    }
  }
}

export function startDocumentFollowUpWorker(context: WorkerContext, send: SendDocumentReminder) {
  const stop = new AbortController();
  let running: Promise<void> | undefined;
  const poll = () => {
    running ??= processDocumentFollowUp(context, send, utcDay(), stop.signal)
      .catch(() => console.error("Document follow-up worker could not process its work"))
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
