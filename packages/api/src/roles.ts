// Roles and who holds them (docs/adr/0014-roles-and-permissions.md; CONTEXT.md: Role, Permission,
// Owner).
//
// - Every team member sees the roles and what they allow. roles.manage changes a role's
//   permissions, puts a preset back as it was, and says which roles a member holds.
// - Nobody hands out more than they hold: without the owner flag, a permission can be added to a
//   role, and a role given to someone, only if the caller holds every permission it adds.
// - Client roles hold only portal permissions and go only to client members; team roles never
//   hold portal permissions and never go to clients. The database checks both as well.
// - Owners make and unmake owners. A workspace always keeps one (a trigger in migration 0014).
// - Creating brand-new roles is in the paid edition (extensions.ts).
// Every change forgets the workspace's cached permissions and closes the sockets of the people it
// touches, so they reconnect with what they may do now.
import type { Transaction } from "@basewyse/db";
import {
  AREAS,
  can as allows,
  CLIENT_PERMISSIONS,
  isPermission,
  PERMISSIONS,
  preset,
  PRESET_ROLES,
  TEAM_PERMISSIONS,
} from "@basewyse/db/permissions";
import type { Permission } from "@basewyse/db/permissions";
import { membership, membershipRole, role } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { forgetAccess } from "./access.ts";
import type { ApiContext } from "./context.ts";
import { accessExtension, paidFeature } from "./extensions.ts";
import { activeMember, requirePermission, teamProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { announce } from "./work.ts";

const PRESET_ORDER = new Map(PRESET_ROLES.map((one, index) => [one.key, index]));

/** Where a role goes in lists: team roles first, presets in catalogue order, then the rest. */
const place = (row: { client: boolean; preset: string | null }) =>
  (row.client ? 1000 : 0) + (row.preset ? (PRESET_ORDER.get(row.preset) ?? 500) : 500);

const PermissionKey = z.string().refine(isPermission, "No such permission.");

export const Role = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  /** A client role: portal permissions only, for client members only. */
  client: z.boolean(),
  /** The preset it started as, or null for a role made in the paid edition. */
  preset: z.string().nullable(),
  permissions: z.array(z.string()),
  /** Its permissions differ from its preset's. */
  changed: z.boolean(),
  /** Active members holding it. */
  memberCount: z.number().int(),
});

const RoleName = z.string().trim().min(1).max(60);
const Description = z.string().trim().max(300);

async function loadRoles(tx: Transaction, where?: ReturnType<typeof eq>) {
  const held = tx
    .select({ roleId: membershipRole.roleId, members: count().as("members") })
    .from(membershipRole)
    .innerJoin(membership, eq(membership.id, membershipRole.membershipId))
    .where(activeMember)
    .groupBy(membershipRole.roleId)
    .as("held");
  const rows = await tx
    .select({
      id: role.id,
      name: role.name,
      description: role.description,
      client: role.client,
      preset: role.preset,
      permissions: role.permissions,
      memberCount: sql<number>`coalesce(${held.members}, 0)::int`,
    })
    .from(role)
    .leftJoin(held, eq(held.roleId, role.id))
    .where(where)
    .orderBy(asc(role.client), asc(role.name));
  rows.sort((a, b) => place(a) - place(b));
  return rows.map((row) => {
    const original = row.preset ? preset(row.preset) : undefined;
    const changed = original
      ? original.permissions.length !== row.permissions.length ||
        original.permissions.some((one) => !row.permissions.includes(one))
      : false;
    return { ...row, changed };
  });
}

async function oneRole(tx: Transaction, id: string) {
  const [found] = await loadRoles(tx, eq(role.id, id));
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such role in this workspace." });
  }
  return found;
}

/**
 * Checks a set of permissions fits a role of its kind, and that the caller may hand out the ones
 * it adds to `before`. Returns them in catalogue order, each once.
 */
function checkPermissions(
  caller: Caller,
  client: boolean,
  wanted: ReadonlyArray<string>,
  before: ReadonlyArray<string> = [],
): Array<Permission> {
  const allowed = new Set<string>(client ? CLIENT_PERMISSIONS : TEAM_PERMISSIONS);
  const wrong = wanted.find((one) => !allowed.has(one));
  if (wrong) {
    throw new ORPCError("BAD_REQUEST", {
      message: client
        ? `A client role holds only portal permissions, not ${wrong}.`
        : `A team role cannot hold ${wrong}.`,
    });
  }
  checkCanGrant(caller, client, wanted, before);
  const set = new Set(wanted);
  return PERMISSIONS.filter((one) => set.has(one.key)).map((one) => one.key);
}

/**
 * Nobody hands out more than they hold: without the owner flag, every team permission added must be
 * one the caller has. Client permissions are never the caller's own, so roles.manage is enough.
 */
function checkCanGrant(
  caller: Caller,
  client: boolean,
  wanted: ReadonlyArray<string>,
  before: ReadonlyArray<string> = [],
) {
  if (client || caller.access.owner) {
    return;
  }
  const beyond = wanted.find(
    (one) => !before.includes(one) && isPermission(one) && !allows(caller.access, one),
  );
  if (beyond) {
    throw new ORPCError("FORBIDDEN", {
      message: `You cannot hand out ${beyond}: you do not have it yourself.`,
      data: { permission: beyond },
    });
  }
}

/** The active members holding a role. */
async function holdersOf(tx: Transaction, roleId: string) {
  const rows = await tx
    .select({ id: membershipRole.membershipId })
    .from(membershipRole)
    .innerJoin(membership, eq(membership.id, membershipRole.membershipId))
    .where(and(eq(membershipRole.roleId, roleId), activeMember));
  return rows.map((one) => one.id);
}

/**
 * After a change to roles: forgets the workspace's cached permissions, and tells the sockets, which
 * close those of `membershipIds` so they reconnect with what they may do now.
 */
async function accessChanged(
  context: ApiContext & { workspaceId: string },
  membershipIds: Array<string>,
) {
  await forgetAccess(context, context.workspaceId);
  await announce(context, {
    type: "access.changed",
    workspaceId: context.workspaceId,
    membershipIds,
  });
}

export const roleProcedures = {
  /** The permission catalogue: every permission by area, and the preset roles. */
  catalogue: teamProcedure
    .route({ method: "GET", path: "/roles/catalogue", summary: "Every permission there is" })
    .output(
      z.object({
        areas: z.array(z.object({ key: z.string(), label: z.string(), soon: z.boolean() })),
        permissions: z.array(
          z.object({
            key: z.string(),
            area: z.string(),
            label: z.string(),
            /** Named now for a module still to come; nothing checks it yet. */
            reserved: z.boolean(),
            client: z.boolean(),
          }),
        ),
      }),
    )
    .handler(() => ({
      areas: AREAS.map((one) => ({ key: one.key, label: one.label, soon: "soon" in one })),
      permissions: PERMISSIONS.filter((one) => !one.ownerOnly).map((one) => ({
        key: one.key,
        area: one.area,
        label: one.label,
        reserved: one.reserved === true,
        client: one.area === "portal",
      })),
    })),

  /** The workspace's roles: team roles first, then client roles. */
  list: teamProcedure
    .route({ method: "GET", path: "/roles", summary: "List roles" })
    .output(z.array(Role))
    .handler(({ context }) => context.inWorkspace((tx) => loadRoles(tx))),

  /** Changes a role's permissions, name or description. Needs roles.manage. */
  update: teamProcedure
    .route({ method: "POST", path: "/roles/{id}", summary: "Change a role" })
    .input(
      z.object({
        id: z.uuid(),
        name: RoleName.optional(),
        description: Description.optional(),
        permissions: z.array(PermissionKey).max(PERMISSIONS.length).optional(),
      }),
    )
    .output(Role)
    .handler(async ({ input, context }) => {
      requirePermission(context, "roles.manage");
      const { changed, holders } = await context.inWorkspace(async (tx) => {
        const before = await oneRole(tx, input.id);
        const permissions = input.permissions
          ? checkPermissions(context, before.client, input.permissions, before.permissions)
          : undefined;
        try {
          await tx
            .update(role)
            .set({ name: input.name, description: input.description, permissions })
            .where(eq(role.id, input.id));
        } catch (error) {
          throw nameTaken(error);
        }
        return { changed: await oneRole(tx, input.id), holders: await holdersOf(tx, input.id) };
      });
      await accessChanged(context, holders);
      return changed;
    }),

  /** Puts a preset role's permissions back as they come. Needs roles.manage. */
  reset: teamProcedure
    .route({ method: "POST", path: "/roles/{id}/reset", summary: "Put a preset back" })
    .input(z.object({ id: z.uuid() }))
    .output(Role)
    .handler(async ({ input, context }) => {
      requirePermission(context, "roles.manage");
      const { changed, holders } = await context.inWorkspace(async (tx) => {
        const before = await oneRole(tx, input.id);
        const original = before.preset ? preset(before.preset) : undefined;
        if (!original) {
          throw new ORPCError("BAD_REQUEST", { message: "Only a preset role can be put back." });
        }
        const permissions = checkPermissions(
          context,
          before.client,
          original.permissions,
          before.permissions,
        );
        await tx.update(role).set({ permissions }).where(eq(role.id, input.id));
        return { changed: await oneRole(tx, input.id), holders: await holdersOf(tx, input.id) };
      });
      await accessChanged(context, holders);
      return changed;
    }),

  /** Makes a brand-new role. In the paid edition (ADR 0004); the core has the presets. */
  create: teamProcedure
    .route({ method: "POST", path: "/roles", summary: "Make a new role (paid edition)" })
    .input(
      z.object({
        name: RoleName,
        description: Description.default(""),
        client: z.boolean().default(false),
        permissions: z.array(PermissionKey).max(PERMISSIONS.length).default([]),
      }),
    )
    .output(Role)
    .handler(async ({ input, context }) => {
      requirePermission(context, "roles.manage");
      const createRole = accessExtension().createRole;
      if (!createRole) {
        throw paidFeature("Making new roles");
      }
      return context.inWorkspace(async (tx) => {
        const permissions = checkPermissions(context, input.client, input.permissions);
        try {
          const id = await createRole(tx, {
            workspaceId: context.workspaceId,
            name: input.name,
            description: input.description,
            client: input.client,
            permissions,
          });
          return await oneRole(tx, id);
        } catch (error) {
          throw nameTaken(error);
        }
      });
    }),
};

/** The Postgres error code under a database error, if any. */
function pgCode(error: unknown): string | undefined {
  const cause =
    typeof error === "object" && error !== null && "cause" in error ? error.cause : error;
  return typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : undefined;
}

/** A clash on the role's name, as a clear error. */
function nameTaken(error: unknown) {
  return pgCode(error) === "23505" || String(error).includes("role_name_key")
    ? new ORPCError("CONFLICT", { message: "Another role already has that name." })
    : error;
}

export const memberAccessProcedures = {
  /**
   * Says which roles a member holds, replacing the ones they had: client roles for a client
   * member, team roles for a team member. Needs roles.manage.
   */
  setRoles: teamProcedure
    .route({ method: "POST", path: "/members/{id}/roles", summary: "Set someone's roles" })
    .input(z.object({ id: z.uuid(), roleIds: z.array(z.uuid()).max(20) }))
    .output(z.object({ id: z.uuid(), roleIds: z.array(z.uuid()) }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "roles.manage");
      const ids = [...new Set(input.roleIds)];
      await context.inWorkspace(async (tx) => {
        const [target] = await tx
          .select({ id: membership.id, client: membership.client })
          .from(membership)
          .where(and(eq(membership.id, input.id), activeMember));
        if (!target) {
          throw new ORPCError("NOT_FOUND", { message: "No such member in this workspace." });
        }
        const wanted =
          ids.length === 0
            ? []
            : await tx
                .select({ id: role.id, client: role.client, permissions: role.permissions })
                .from(role)
                .where(inArray(role.id, ids));
        if (wanted.length !== ids.length) {
          throw new ORPCError("BAD_REQUEST", { message: "No such role in this workspace." });
        }
        if (wanted.some((one) => one.client !== target.client)) {
          throw new ORPCError("BAD_REQUEST", {
            message: target.client
              ? "A client member holds only client roles."
              : "Client roles are for client members only.",
          });
        }
        const current = await tx
          .select({ id: membershipRole.roleId })
          .from(membershipRole)
          .where(eq(membershipRole.membershipId, input.id));
        const had = new Set(current.map((one) => one.id));
        for (const one of wanted.filter((each) => !had.has(each.id))) {
          checkCanGrant(context, one.client, one.permissions);
        }
        await tx.delete(membershipRole).where(eq(membershipRole.membershipId, input.id));
        if (wanted.length > 0) {
          await tx.insert(membershipRole).values(
            wanted.map((one) => ({
              workspaceId: context.workspaceId,
              membershipId: input.id,
              roleId: one.id,
              client: target.client,
            })),
          );
        }
      });
      await accessChanged(context, [input.id]);
      return { id: input.id, roleIds: ids };
    }),

  /**
   * Makes a team member an owner, or stops them being one. Only owners may, and a workspace always
   * keeps at least one owner.
   */
  setOwner: teamProcedure
    .route({ method: "POST", path: "/members/{id}/owner", summary: "Make or unmake an owner" })
    .input(z.object({ id: z.uuid(), owner: z.boolean() }))
    .output(z.object({ id: z.uuid(), owner: z.boolean() }))
    .handler(async ({ input, context }) => {
      if (!context.access.owner) {
        throw new ORPCError("FORBIDDEN", { message: "Only owners make or unmake owners." });
      }
      // As basewyse_server: memberships are Better Auth's table (docs/database-roles.md).
      await context.database.db.transaction(async (tx) => {
        const [target] = await tx
          .select({ client: membership.client })
          .from(membership)
          .where(
            and(
              eq(membership.workspaceId, context.workspaceId),
              eq(membership.id, input.id),
              activeMember,
            ),
          )
          .for("update");
        if (!target) {
          throw new ORPCError("NOT_FOUND", { message: "No such member in this workspace." });
        }
        if (target.client && input.owner) {
          throw new ORPCError("BAD_REQUEST", { message: "A client member cannot be an owner." });
        }
        try {
          await tx
            .update(membership)
            .set({ owner: input.owner })
            .where(eq(membership.id, input.id));
        } catch (error) {
          if (String(error).includes("keeps at least one owner") || pgCode(error) === "23514") {
            throw new ORPCError("CONFLICT", {
              message: "A workspace always keeps at least one owner. Make someone else one first.",
            });
          }
          throw error;
        }
      });
      await accessChanged(context, [input.id]);
      return input;
    }),
};
