import type { Transaction } from "@basewyse/db";
import { project } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";

import type { ClientResource } from "./client-resource.ts";
import type { ApiContext } from "./context.ts";

/** Programme-owned resources and a restricted portal membership require the issuer's session. */
export function linkRequiresSession(
  issuer: { client: boolean; programmeIds: Array<string> | null },
  programmeOwned: boolean,
) {
  return programmeOwned || (issuer.client && issuer.programmeIds !== null);
}

export async function hasLinkIssuerSession(
  context: Pick<ApiContext, "auth" | "headers">,
  userId: string,
) {
  if (!context.headers.has("cookie") && !context.headers.has("authorization")) {
    return false;
  }
  const session = await context.auth.api.getSession({ headers: context.headers });
  return session?.user.id === userId;
}

/** Check current ownership so even an older token follows a project's new scope. */
export async function resourceLinkRequiresSession(tx: Transaction, scope: ClientResource) {
  if (scope.programmeId !== null) {
    return true;
  }
  if (scope.projectId === null) {
    return false;
  }
  const [parent] = await tx
    .select({ programmeId: project.programmeId })
    .from(project)
    .where(eq(project.id, scope.projectId))
    .for("share");
  // A viewer of the resource may lack access to its project. A sessionless link requires a known direct project.
  return parent?.programmeId !== null;
}
