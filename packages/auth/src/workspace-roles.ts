// Every new workspace starts with the preset roles (PRESET_ROLES in @basewyse/db/permissions),
// and its creator, its first owner, also holds CEO (docs/adr/0014-roles-and-permissions.md).
import { withWorkspace } from "@basewyse/db";
import type { Database } from "@basewyse/db";
import { PRESET_ROLES } from "@basewyse/db/permissions";
import { membershipRole, role } from "@basewyse/db/schema";
import { and, eq } from "drizzle-orm";

/** Adds the preset roles a workspace lacks, and gives `ownerId`, if any, the CEO role. */
export async function seedPresetRoles(db: Database, workspaceId: string, ownerId?: string) {
  await withWorkspace(db, workspaceId, async (tx) => {
    await tx
      .insert(role)
      .values(
        PRESET_ROLES.map((one) => ({
          workspaceId,
          preset: one.key,
          name: one.name,
          description: one.description,
          client: one.client,
          permissions: [...one.permissions],
        })),
      )
      .onConflictDoNothing();
    if (ownerId) {
      const [ceo] = await tx
        .select({ id: role.id })
        .from(role)
        .where(and(eq(role.workspaceId, workspaceId), eq(role.preset, "ceo")));
      if (ceo) {
        await tx
          .insert(membershipRole)
          .values({ workspaceId, membershipId: ownerId, roleId: ceo.id, client: false })
          .onConflictDoNothing();
      }
    }
  });
}
