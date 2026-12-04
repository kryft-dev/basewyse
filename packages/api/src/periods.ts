// Months of the ledger (CONTEXT.md, Closed month): closing one locks it with a hash of its
// entries, reopening needs a reason, and entry codes are numbered within each month.
import type { Transaction } from "@basewyse/db";
import { entrySequence, periodLock } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { eq, sql } from "drizzle-orm";

import type { Caller } from "./work.ts";

/** The first day of the month `day` is in. */
export const monthOf = (day: string) => `${day.slice(0, 7)}-01`;

/** Whether the month of `day` is closed. */
export async function isClosed(tx: Transaction, day: string) {
  const [row] = await tx
    .select({ month: periodLock.month })
    .from(periodLock)
    .where(eq(periodLock.month, monthOf(day)));
  return Boolean(row);
}

/**
 * Refuses posting into a closed month with a message people can act on. The database refuses it
 * too (migration 0021), whoever posts.
 */
export async function assertOpen(tx: Transaction, day: string) {
  if (await isClosed(tx, day)) {
    throw new ORPCError("CONFLICT", {
      message: `${day.slice(0, 7)} is closed. Reopen it, with a reason, to post in it.`,
      data: { month: monthOf(day) },
    });
  }
}

/**
 * The next entry code in the month of `day`, such as `JE-2026-12-004`: taken under the month's
 * sequence row's lock, so codes have no gaps and a failed post gives its code back.
 */
export async function nextEntryCode(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId">,
  day: string,
): Promise<string> {
  const month = monthOf(day);
  const [next] = await tx
    .insert(entrySequence)
    .values({ workspaceId: caller.workspaceId, month, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [entrySequence.workspaceId, entrySequence.month],
      set: { lastNumber: sql`${entrySequence.lastNumber} + 1` },
    })
    .returning({ number: entrySequence.lastNumber });
  return `JE-${day.slice(0, 7)}-${String(next.number).padStart(3, "0")}`;
}

/** The month's fingerprint, as the database works it out (`period_hash`, migration 0021). */
export async function periodHash(
  tx: Transaction,
  caller: Pick<Caller, "workspaceId">,
  month: string,
) {
  const [row] = await tx.execute<{ hash: string }>(
    sql`select period_hash(${caller.workspaceId}::uuid, ${month}::date) as hash`,
  );
  return row.hash;
}
