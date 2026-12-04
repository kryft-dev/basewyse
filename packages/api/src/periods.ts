// Months of the books: closing, reopening and the entry codes numbered within them.
import type { Transaction } from "@basewyse/db";

import type { Caller } from "./work.ts";

/** Refuses posting into a closed month. Months cannot be closed yet. */
export async function assertOpen(_tx: Transaction, _day: string) {}

/** The next entry code in the month of `day`. Entries have no codes yet. */
export async function nextEntryCode(
  _tx: Transaction,
  _caller: Pick<Caller, "workspaceId">,
  _day: string,
): Promise<string | null> {
  return null;
}
