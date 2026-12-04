// Tax as data (CONTEXT.md, Tax pack). Not tax advice. The country packs come next; until then no
// workspace has one.
import type { Transaction } from "@basewyse/db";

export interface TaxPackRef {
  cashLimit: { currency: string; minor: number } | null;
}

/** The workspace's country pack, if it chose one. */
export async function taxPackFor(_tx: Transaction): Promise<TaxPackRef | null> {
  return null;
}

/** A warning when a cash payment is over the pack's limit. */
export function cashLimitWarning(
  pack: TaxPackRef | null,
  spent: { cash: boolean; currency: string; amountMinor: number },
): string | null {
  if (!pack?.cashLimit || !spent.cash || spent.currency !== pack.cashLimit.currency) {
    return null;
  }
  return spent.amountMinor > pack.cashLimit.minor
    ? "Paid in cash above the limit the tax rules allow for a business expense."
    : null;
}
