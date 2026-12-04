// Records (CONTEXT.md: Legal profile, Company fact). Templates read the agency's facts from here.
import type { Transaction } from "@basewyse/db";
import type { JsonObject } from "@basewyse/db/documents";
import { workspace } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";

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
