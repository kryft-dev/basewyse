import { withWorkspace } from "@basewyse/db";
import type { Database, Transaction } from "@basewyse/db";
import { invoice, invoiceDelivery, workspace } from "@basewyse/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";

import { invoiceRecipients } from "./invoice-delivery.ts";
import { announceInvoice, invoiceLabel, moneyReaders } from "./money.ts";
import type { Publisher } from "./realtime.ts";

export interface InvoiceDeliveryMail {
  workspaceId: string;
  invoiceId: string;
  deliveryId: string;
  to: string;
  label: string;
  workspaceName: string;
}

/** SMTP may have accepted the message. Automatically resending could send a second email. */
type SendInvoice = (mail: InvoiceDeliveryMail) => Promise<void | "unconfirmed">;

async function claimDelivery(tx: Transaction) {
  const [row] = await tx
    .select({
      deliveryId: invoiceDelivery.id,
      status: invoiceDelivery.status,
      recipient: invoiceDelivery.recipient,
      invoiceId: invoice.id,
      invoiceStatus: invoice.status,
      companyId: invoice.companyId,
      projectId: invoice.projectId,
      programmeId: invoice.programmeId,
      number: invoice.number,
      workspaceName: workspace.name,
    })
    .from(invoiceDelivery)
    .innerJoin(invoice, eq(invoice.id, invoiceDelivery.invoiceId))
    .innerJoin(workspace, eq(workspace.id, invoice.workspaceId))
    .where(sql`${invoiceDelivery.status} in ('queued', 'sending')
      and ${invoiceDelivery.nextAttemptAt} <= now()`)
    .orderBy(asc(invoiceDelivery.nextAttemptAt), asc(invoiceDelivery.id))
    .limit(1)
    .for("update", { of: invoiceDelivery, skipLocked: true });
  if (!row) {
    return null;
  }

  const shouldSend =
    row.status === "queued" &&
    row.invoiceStatus === "sent" &&
    row.number !== null &&
    row.recipient !== null &&
    (await invoiceRecipients(tx, row)).includes(row.recipient);
  const status = row.status === "sending" ? "unconfirmed" : shouldSend ? "sending" : "skipped";
  // Commit the claim before SMTP. A worker that dies with an in-flight message leaves it
  // unconfirmed when the lease expires, with no automatic attempt to send a duplicate.
  await tx
    .update(invoiceDelivery)
    .set({ status, nextAttemptAt: sql`now() + interval '5 minutes'` })
    .where(eq(invoiceDelivery.id, row.deliveryId));
  return { ...row, shouldSend };
}

/** Drains one committed job per runnable workspace. Work and recipient resolution stay scoped. */
export async function processInvoiceDeliveries(
  database: Database,
  send: SendInvoice,
  realtime?: Publisher,
  signal?: AbortSignal,
) {
  if (signal?.aborted) {
    return;
  }
  const workspaces = await database.execute<{ workspaceId: string }>(
    sql`select workspace_id as "workspaceId" from public.invoice_delivery_workspaces()`,
  );
  for (const { workspaceId } of workspaces) {
    if (signal?.aborted) {
      return;
    }
    const row = await withWorkspace(database, workspaceId, claimDelivery);
    if (!row) {
      continue;
    }
    if (row.shouldSend && row.recipient !== null && row.number !== null) {
      let status: "sent" | "failed" | "unconfirmed" = "sent";
      try {
        const result = await send({
          workspaceId,
          invoiceId: row.invoiceId,
          deliveryId: row.deliveryId,
          to: row.recipient,
          label: invoiceLabel(row.number),
          workspaceName: row.workspaceName,
        });
        if (result === "unconfirmed") {
          status = result;
        }
      } catch {
        status = "failed";
      }
      await withWorkspace(database, workspaceId, (tx) =>
        tx
          .update(invoiceDelivery)
          .set({ status, sentAt: status === "sent" ? new Date() : null })
          .where(
            and(eq(invoiceDelivery.id, row.deliveryId), eq(invoiceDelivery.status, "sending")),
          ),
      );
    }
    if (realtime) {
      const to = await withWorkspace(database, workspaceId, (tx) =>
        moneyReaders(tx, row.projectId),
      );
      await announceInvoice({ realtime, workspaceId }, row.invoiceId, to);
    }
  }
}

export function startInvoiceDeliveryWorker(
  database: Database,
  send: SendInvoice,
  realtime: Publisher,
) {
  const stop = new AbortController();
  let running: Promise<void> | undefined;
  const poll = () => {
    running ??= processInvoiceDeliveries(database, send, realtime, stop.signal)
      .catch(() => console.error("Invoice delivery worker could not process the outbox"))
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
