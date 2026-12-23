import { can as allows, visibilityOf } from "@basewyse/db/permissions";
import type { Access, Permission } from "@basewyse/db/permissions";
import { membership, user } from "@basewyse/db/schema";
import { ORPCError, os } from "@orpc/server";
import { and, eq, isNull } from "drizzle-orm";

import { rolePermissions } from "./access.ts";
import type { ApiContext } from "./context.ts";

export const base = os.$context<ApiContext>();

/**
 * Memberships that have not been removed. Removal is soft (ADR 0002): a removed member's row stays
 * for history, so anything that picks people, or lets someone in, must leave removed ones out.
 */
export const activeMember = isNull(membership.removedAt);

/**
 * The user's membership in a workspace, or undefined if they are not a member or were removed.
 * `owner` and `client` are the membership's flags; what else they may do comes from their roles.
 */
export async function findMembership(
  database: ApiContext["database"],
  workspaceId: string,
  userId: string,
) {
  const [row] = await database.db
    .select({
      id: membership.id,
      owner: membership.owner,
      client: membership.client,
      name: user.name,
      companyId: membership.companyId,
      programmeIds: membership.programmeIds,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      and(eq(membership.workspaceId, workspaceId), eq(membership.userId, userId), activeMember),
    );
  return row;
}

/** A member as the API knows them for one request. */
export type Member = NonNullable<Awaited<ReturnType<typeof findMembership>>>;

/** What a member may do: their flags and their roles' permissions. */
export async function accessFor(
  context: Parameters<typeof rolePermissions>[0],
  workspaceId: string,
  member: Pick<Member, "id" | "owner" | "client">,
): Promise<Access> {
  return {
    owner: member.owner,
    client: member.client,
    permissions: await rolePermissions(context, workspaceId, member.id),
  };
}

/** How a member's transactions are scoped by row-level security (docs/database-roles.md). */
export function scopeFor(member: Pick<Member, "id" | "client" | "companyId">, access: Access) {
  return member.client
    ? { membershipId: member.id, client: true, clientCompanyId: member.companyId }
    : { membershipId: member.id, visibility: visibilityOf(access) };
}

/** A number of calls allowed in a fixed window. */
interface Rate {
  max: number;
  windowSeconds: number;
}

/**
 * How often the API may be called (docs/api.md, Rate limits). `default` counts every call per
 * member: per user in their active workspace, which is one membership. `unsigned` counts calls
 * without a session per address. The others are procedures people could use to flood a channel,
 * the pipeline or the books; they count per member on top of `default`.
 */
export const API_LIMITS: Readonly<Record<string, Rate>> & {
  default: Rate;
  unsigned: Rate;
} = {
  default: { max: 300, windowSeconds: 60 },
  unsigned: { max: 120, windowSeconds: 60 },
  "message.send": { max: 30, windowSeconds: 60 },
  "deal.create": { max: 60, windowSeconds: 60 },
  "deal.update": { max: 60, windowSeconds: 60 },
  "deal.move": { max: 60, windowSeconds: 60 },
  "deal.win": { max: 60, windowSeconds: 60 },
  "deal.lose": { max: 60, windowSeconds: 60 },
  "invoice.create": { max: 60, windowSeconds: 60 },
  "invoice.update": { max: 60, windowSeconds: 60 },
  "invoice.send": { max: 60, windowSeconds: 60 },
  "invoice.void": { max: 60, windowSeconds: 60 },
  "invoice.remind": { max: 60, windowSeconds: 60 },
  "invoice.retryDelivery": { max: 60, windowSeconds: 60 },
  "invoice.printLink": { max: 60, windowSeconds: 60 },
  "portal.printLink": { max: 60, windowSeconds: 60 },
  "clientRequest.create": { max: 60, windowSeconds: 60 },
  "clientRequest.remind": { max: 60, windowSeconds: 60 },
  "document.remind": { max: 60, windowSeconds: 60 },
  "payment.record": { max: 60, windowSeconds: 60 },
};

/** Counts one call under `key`, and refuses it past the rate. */
async function within(context: ApiContext, key: string, rate: Rate) {
  if (!(await context.limiter.allow(`api:${key}`, rate.max, rate.windowSeconds))) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: "Too many requests. Wait a minute and try again.",
    });
  }
}

/**
 * Procedures for a signed-in user. Every call counts against the caller's rate limits first
 * (`API_LIMITS`): a call without a session against its address, and stops there.
 */
export const authed = base.use(async ({ context, next, path }) => {
  const result = await context.auth.api.getSession({ headers: context.headers });
  if (!result) {
    if (context.clientAddress) {
      await within(context, `ip:${context.clientAddress}`, API_LIMITS.unsigned);
    }
    throw new ORPCError("UNAUTHORIZED", { message: "Sign in first." });
  }
  const caller = `${result.user.id}:${result.session.activeOrganizationId ?? "none"}`;
  await within(context, caller, API_LIMITS.default);
  const name = path.join(".");
  const strict = Object.hasOwn(API_LIMITS, name) ? API_LIMITS[name] : undefined;
  if (strict && name !== "default" && name !== "unsigned") {
    await within(context, `${name}:${caller}`, strict);
  }
  return next({ context: { session: result.session, user: result.user } });
});

/**
 * Procedures inside the caller's active workspace. Checks the caller is a member, works out what
 * they may do (`access`), and hands the procedure `inWorkspace`, which runs queries under
 * row-level security for that workspace, scoped to what the caller's roles reach.
 */
export const workspaceProcedure = authed.use(async ({ context, next }) => {
  const workspaceId = context.session.activeOrganizationId;
  if (!workspaceId) {
    throw new ORPCError("PRECONDITION_FAILED", { message: "Choose a workspace first." });
  }
  const row = await findMembership(context.database, workspaceId, context.user.id);
  if (!row) {
    throw new ORPCError("FORBIDDEN", { message: "You are not a member of this workspace." });
  }
  const access = await accessFor(context, workspaceId, row);
  // A client member's queries run scoped to their company (ADR 0003), and a team member's to what
  // their roles reach, so row-level security backs up the checks below (docs/database-roles.md).
  const scope = scopeFor(row, access);
  return next({
    context: {
      workspaceId,
      membership: row,
      access,
      inWorkspace: <T>(fn: Parameters<typeof context.database.withWorkspace<T>>[1]) =>
        context.database.withWorkspace(workspaceId, fn, scope),
    },
  });
});

/** Whether the caller may do `permission` (docs/adr/0014-roles-and-permissions.md). */
export const can = (caller: { access: Access }, permission: Permission) =>
  allows(caller.access, permission);

/**
 * Refuses the call unless the caller may do `permission`: the one check every procedure makes
 * before it acts. FORBIDDEN names the permission, so a client can say what is missing.
 */
export function requirePermission(
  caller: { access: Access },
  permission: Permission,
  message = `You need the ${permission} permission for that.`,
) {
  if (!allows(caller.access, permission)) {
    throw new ORPCError("FORBIDDEN", { message, data: { permission } });
  }
}

/** Refuses the call unless the caller may do at least one of `permissions`. */
export function requireAny(caller: { access: Access }, permissions: ReadonlyArray<Permission>) {
  if (!permissions.some((one) => allows(caller.access, one))) {
    throw new ORPCError("FORBIDDEN", {
      message: `You need the ${permissions.join(" or ")} permission for that.`,
      data: { permission: permissions[0] },
    });
  }
}

/**
 * Nobody approves their own claim (CONTEXT.md, Money): whatever their permissions, the member who
 * made a claim, such as an expense, cannot be the one who approves it. Every approval calls this.
 */
export function refuseOwnClaim(caller: { membership: { id: string } }, claimantId: string) {
  if (caller.membership.id === claimantId) {
    throw new ORPCError("FORBIDDEN", {
      message: "Someone else has to approve this: nobody approves their own claim.",
    });
  }
}

/** Procedures of the portal (CONTEXT.md, Portal): client members only. */
export const portalProcedure = workspaceProcedure.use(({ context, next }) => {
  if (!context.membership.client) {
    throw new ORPCError("FORBIDDEN", { message: "The portal is for client members." });
  }
  return next();
});

/** Procedures on the workspace's own work, such as tasks: team members, never clients. */
export const teamProcedure = workspaceProcedure.use(({ context, next }) => {
  if (context.membership.client) {
    throw new ORPCError("FORBIDDEN", { message: "Clients see the portal, not tasks." });
  }
  return next();
});
