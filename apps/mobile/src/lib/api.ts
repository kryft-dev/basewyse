import { createApiClient } from "@basewyse/api/client";
import type { ApiClient } from "@basewyse/api/client";
import { ORPCError } from "@orpc/client";

import type { AuthClient } from "./auth";

export type { ApiClient };
export type Me = Awaited<ReturnType<ApiClient["me"]>>;
export type Workspace = Awaited<ReturnType<ApiClient["workspace"]["list"]>>[number];
export type InboxItem = Awaited<ReturnType<ApiClient["inbox"]["list"]>>["items"][number];

/** The typed oRPC client, sending the session cookie the Expo client keeps in SecureStore. */
export function createApi(instance: string, auth: AuthClient): ApiClient {
  return createApiClient({
    url: `${instance}/api/rpc`,
    headers: async () => ({ cookie: await auth.getCookie() }),
    credentials: "omit",
  });
}

export const isUnauthorized = (error: unknown) =>
  error instanceof ORPCError && error.code === "UNAUTHORIZED";

/** Words for an error a person can act on. */
export function describeError(error: unknown): string {
  if (error instanceof ORPCError) {
    return error.message || "Something went wrong. Try again.";
  }
  if (error instanceof TypeError) {
    return "Could not reach Basewyse. Check your connection and the address.";
  }
  return "Something went wrong. Try again.";
}
