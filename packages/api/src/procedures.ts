import { membership, user } from "@basewyse/db/schema";
import { ORPCError, os } from "@orpc/server";
import { and, eq, isNull } from "drizzle-orm";

import type { ApiContext } from "./context.ts";

export const base = os.$context<ApiContext>();

/**
 * Memberships that have not been removed. Removal is soft (ADR 0002): a removed member's row stays
 * for history, so anything that picks people, or lets someone in, must leave removed ones out.
 */
export const activeMember = isNull(membership.removedAt);

/** The user's membership in a workspace, or undefined if they are not a member or were removed. */
export async function findMembership(
  database: ApiContext["database"],
  workspaceId: string,
  userId: string,
) {
  const [row] = await database.db
    .select({
      id: membership.id,
      role: membership.role,
      name: user.name,
      companyId: membership.companyId,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      and(eq(membership.workspaceId, workspaceId), eq(membership.userId, userId), activeMember),
    );
  return row;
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
  "invoice.printLink": { max: 60, windowSeconds: 60 },
  "portal.printLink": { max: 60, windowSeconds: 60 },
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
 * Procedures inside the caller's active workspace. Checks the caller is a member, and hands
 * the procedure `inWorkspace`, which runs queries under row-level security for that workspace.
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
  // A client member's queries run scoped to their company too (ADR 0003), and a staff member's to
  // what is theirs, so row-level security backs up the checks below (docs/database-roles.md).
  const scope = isClient(row.role)
    ? { client: true, clientCompanyId: row.companyId }
    : isStaffOnly(row.role)
      ? { staffMembershipId: row.id }
      : {};
  return next({
    context: {
      workspaceId,
      membership: row,
      inWorkspace: <T>(fn: Parameters<typeof context.database.withWorkspace<T>>[1]) =>
        context.database.withWorkspace(workspaceId, fn, scope),
    },
  });
});

/** The roles that do the work. Client members see only the portal, never tasks (CONTEXT.md). */
const WORK_ROLES = new Set(["owner", "admin", "staff"]);

/** Better Auth keeps a membership's roles as one comma-separated string. */
export const doesTheWork = (role: string) =>
  role.split(",").some((one) => WORK_ROLES.has(one.trim()));

/**
 * Whether a membership's role makes it a client member: one who sees the portal only. Anyone who
 * also holds a role that does the work counts as doing the work.
 */
export const isClient = (role: string) => !doesTheWork(role);

/** Whether a membership does the work without leading the workspace: staff, not owner or admin. */
export const isStaffOnly = (role: string) =>
  doesTheWork(role) && !role.split(",").some((one) => ["owner", "admin"].includes(one.trim()));

/** Procedures of the portal (CONTEXT.md, Portal): client members only. */
export const portalProcedure = workspaceProcedure.use(({ context, next }) => {
  if (!isClient(context.membership.role)) {
    throw new ORPCError("FORBIDDEN", { message: "The portal is for client members." });
  }
  return next();
});

/** Procedures on the workspace's own work, such as tasks: owners, admins and staff, not clients. */
export const staffProcedure = workspaceProcedure.use(({ context, next }) => {
  if (!doesTheWork(context.membership.role)) {
    throw new ORPCError("FORBIDDEN", { message: "Clients see the portal, not tasks." });
  }
  return next();
});
