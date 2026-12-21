import type { Transaction } from "@basewyse/db";
import type { Permission } from "@basewyse/db/permissions";
import { clientProgrammeAllows, clientProjectAllows, membership } from "@basewyse/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";

import { holds } from "./access.ts";

export interface ClientResource {
  companyId: string | null;
  projectId: string | null;
  programmeId: string | null;
}

type ScopeArgument = Parameters<typeof clientProgrammeAllows>[0];

export function clientResourceAccess(
  scope: { companyId: ScopeArgument; projectId: ScopeArgument; programmeId: ScopeArgument },
  memberId: ScopeArgument = membership.id,
) {
  const { companyId, projectId, programmeId } = scope;
  return sql<boolean>`case when ${projectId}::uuid is null
    then ${clientProgrammeAllows(memberId, companyId, programmeId)}
    else ${clientProjectAllows(memberId, companyId, projectId)}
  end`;
}

/** Active portal members who may read this resource's current scope. */
export async function clientResourceReaders(
  tx: Transaction,
  owner: ClientResource,
  permission: Permission,
) {
  if (!owner.companyId) {
    return [];
  }
  const found = await tx
    .select({ id: membership.id })
    .from(membership)
    .where(
      and(
        eq(membership.client, true),
        eq(membership.companyId, owner.companyId),
        isNull(membership.removedAt),
        clientResourceAccess(owner),
        holds(membership.id, permission),
      ),
    );
  return found.map(({ id }) => id);
}
