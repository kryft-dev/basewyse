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
