import { ORPCError } from "@orpc/client";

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

/** Owners and admins run the whole workspace; staff see the projects they are on. */
export const leadsWorkspace = (role: string) =>
  role.split(",").some((one) => ["owner", "admin"].includes(one.trim()));

/** Client members see the portal only (CONTEXT.md, Client member). */
export const isClient = (role: string) =>
  !role.split(",").some((one) => ["owner", "admin", "staff"].includes(one.trim()));
