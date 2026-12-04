// Records (CONTEXT.md: Legal profile, Company fact). Templates read the agency's facts from here.
import type { Transaction } from "@basewyse/db";
import { countryCode } from "@basewyse/db/countries";
import type { JsonObject } from "@basewyse/db/documents";
import { workspace } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";

import { factAt } from "./render.ts";

/**
 * The agency's legal profile as it stood on `day` (YYYY-MM-DD), as nested facts: what a template
 * reads as `/data/company.yaml`. Until the profile names it, the agency is called by its
 * workspace's name.
 */
export async function companyFacts(
  tx: Transaction,
  workspaceId: string,
  _day: string,
): Promise<JsonObject> {
  const [row] = await tx
    .select({ name: workspace.name })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  return { name: row?.name ?? "" };
}

/** The agency's own country, from its legal profile: `country`, or its registered office's. */
export async function agencyCountry(tx: Transaction, workspaceId: string) {
  const facts = await companyFacts(tx, workspaceId, new Date().toISOString().slice(0, 10));
  const named = factAt(facts, "country") ?? factAt(facts, "registered_office.country");
  return countryCode(typeof named === "string" ? named : null);
}
