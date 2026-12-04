import { ORPCError } from "@orpc/client";
import type { Permission } from "@basewyse/db/permissions";

import { client } from "./orpc.ts";

/** The signed-in user, or null when nobody is. */
export async function getMe() {
  try {
    return await client.me();
  } catch (error) {
    if (error instanceof ORPCError && error.code === "UNAUTHORIZED") {
      return null;
    }
    throw error;
  }
}

type Me = NonNullable<Awaited<ReturnType<typeof getMe>>>;

/**
 * Whether the signed-in member may do `permission` in their active workspace, to show only what
 * they can use (docs/adr/0014-roles-and-permissions.md). The API checks again on every call.
 */
export const can = (me: Pick<Me, "membership">, permission: Permission) =>
  me.membership?.permissions.includes(permission) ?? false;

/** Whether they may do any of `permissions`. */
export const canAny = (me: Pick<Me, "membership">, permissions: ReadonlyArray<Permission>) =>
  permissions.some((one) => can(me, one));
