import { membership, user } from "@basewyse/db/schema";
import { ORPCError, os } from "@orpc/server";
import { and, eq } from "drizzle-orm";

import type { ApiContext } from "./context.ts";

export const base = os.$context<ApiContext>();

/** The user's membership in a workspace, or undefined if they are not a member. */
export async function findMembership(
  database: ApiContext["database"],
  workspaceId: string,
  userId: string,
) {
  const [row] = await database.db
    .select({ id: membership.id, role: membership.role, name: user.name })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(and(eq(membership.workspaceId, workspaceId), eq(membership.userId, userId)));
  return row;
}

/** Procedures for a signed-in user. */
export const authed = base.use(async ({ context, next }) => {
  const result = await context.auth.api.getSession({ headers: context.headers });
  if (!result) {
    throw new ORPCError("UNAUTHORIZED", { message: "Sign in first." });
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
  return next({
    context: {
      workspaceId,
      membership: row,
      inWorkspace: <T>(fn: Parameters<typeof context.database.withWorkspace<T>>[1]) =>
        context.database.withWorkspace(workspaceId, fn),
    },
  });
});

/** The roles that do the work. Client members see only the portal, never tasks (CONTEXT.md). */
const WORK_ROLES = new Set(["owner", "admin", "staff"]);

/** Better Auth keeps a membership's roles as one comma-separated string. */
export const doesTheWork = (role: string) =>
  role.split(",").some((one) => WORK_ROLES.has(one.trim()));

/** Procedures on the workspace's own work, such as tasks: owners, admins and staff, not clients. */
export const staffProcedure = workspaceProcedure.use(({ context, next }) => {
  if (!doesTheWork(context.membership.role)) {
    throw new ORPCError("FORBIDDEN", { message: "Clients see the portal, not tasks." });
  }
  return next();
});
