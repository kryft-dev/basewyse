// What a member may do (docs/adr/0014-roles-and-permissions.md): their roles' permissions, worked
// out on every request and cached in Valkey until a role or an assignment in the workspace changes.
import type { Database, Transaction } from "@basewyse/db";
import { grantersOf } from "@basewyse/db/permissions";
import type { Permission } from "@basewyse/db/permissions";
import { membershipRole, role } from "@basewyse/db/schema";
import { and, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Redis } from "ioredis";

import type { ApiContext } from "./context.ts";

/**
 * A member's roles' permissions, per workspace. A role's permissions or a member's roles change
 * rarely and are read on every call, so they are kept here and forgotten for the whole workspace
 * whenever anything about its roles changes (`forget`).
 */
export interface AccessCache {
  get: (workspaceId: string, membershipId: string) => Promise<Array<string> | undefined>;
  set: (workspaceId: string, membershipId: string, permissions: Array<string>) => Promise<void>;
  forget: (workspaceId: string) => Promise<void>;
}

/** How long a cached entry lives even if nothing forgets it. */
const CACHE_SECONDS = 600;

// Bump the key version when a migration changes stored permissions, so the next request
// reads the migrated database even if a previous release left the workspace's cache warm.
const key = (workspaceId: string) => `access:v3:${workspaceId}`;

/** The cache in Valkey: one hash per workspace, one field per member. */
export function valkeyAccessCache(redis: Redis): AccessCache {
  return {
    get: async (workspaceId, membershipId) => {
      const raw = await redis.hget(key(workspaceId), membershipId);
      if (!raw) {
        return undefined;
      }
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : undefined;
    },
    set: async (workspaceId, membershipId, permissions) => {
      await redis
        .multi()
        .hset(key(workspaceId), membershipId, JSON.stringify(permissions))
        .expire(key(workspaceId), CACHE_SECONDS)
        .exec();
    },
    forget: async (workspaceId) => {
      await redis.del(key(workspaceId));
    },
  };
}

/** A member's roles' permissions, from the cache or else the database. */
export async function rolePermissions(
  context: Pick<ApiContext, "accessCache"> & { database: { db: Pick<Database, "select"> } },
  workspaceId: string,
  membershipId: string,
): Promise<Array<string>> {
  const cached = await context.accessCache?.get(workspaceId, membershipId).catch(() => undefined);
  if (cached) {
    return cached;
  }
  const rows = await context.database.db
    .select({ permissions: role.permissions })
    .from(membershipRole)
    .innerJoin(role, eq(role.id, membershipRole.roleId))
    .where(
      and(
        eq(membershipRole.workspaceId, workspaceId),
        eq(membershipRole.membershipId, membershipId),
      ),
    );
  const permissions = [...new Set(rows.flatMap((one) => one.permissions))].sort();
  await context.accessCache?.set(workspaceId, membershipId, permissions).catch((error: unknown) => {
    console.error("Access: could not cache permissions", error);
  });
  return permissions;
}

/** Forgets every cached permission in a workspace, after its roles or who holds them changed. */
export async function forgetAccess(context: Pick<ApiContext, "accessCache">, workspaceId: string) {
  try {
    await context.accessCache?.forget(workspaceId);
  } catch (error) {
    // A stale entry would outlive the change: better to fail the call than to keep it.
    console.error("Access: could not forget cached permissions", error);
    throw error;
  }
}

/**
 * Whether the member in `membershipId` (a column or a value) holds `permission`, as a condition a
 * query can use about other people: who may read a channel, who sees every project. Answered by
 * `member_holds` in the database (migration 0014), which applies the same scope rules as `can`.
 */
export function holds(membershipId: SQL | string | { getSQL: () => SQL }, permission: Permission) {
  const granters = sql.join(
    grantersOf(permission).map((one) => sql`${one}`),
    sql`, `,
  );
  return sql<boolean>`member_holds(${membershipId}, array[${granters}]::text[])`;
}

/** The ids of the active members in the transaction's workspace who hold `permission`. */
export async function membersHolding(tx: Transaction, permission: Permission) {
  const rows = await tx.execute<{ id: string }>(
    sql`select m.id from membership m where m.removed_at is null and ${holds(sql`m.id`, permission)}`,
  );
  return [...rows].map((row) => row.id);
}
