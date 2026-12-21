import { createApiClient } from "@basewyse/api/client";
import type { ApiClient } from "@basewyse/api/client";
import { ORPCError } from "@orpc/client";

import type { AuthClient } from "./auth";

export type { ApiClient };
export type Me = Awaited<ReturnType<ApiClient["me"]>>;
export type Workspace = Awaited<ReturnType<ApiClient["workspace"]["list"]>>[number];
export type PendingInvitation = Awaited<ReturnType<ApiClient["invitation"]["pending"]>>[number];
export type InboxItem = Awaited<ReturnType<ApiClient["inbox"]["list"]>>["items"][number];
export type MentionItem = Awaited<ReturnType<ApiClient["inbox"]["list"]>>["mentions"][number];
export type ChannelList = Awaited<ReturnType<ApiClient["channel"]["list"]>>;
export type Channel = ChannelList["channels"][number];
export type ChannelPage = Awaited<ReturnType<ApiClient["channel"]["get"]>>;
export type Message = Awaited<ReturnType<ApiClient["message"]["list"]>>["messages"][number];
export type MyWork = Awaited<ReturnType<ApiClient["myWork"]["list"]>>;
export type ProjectSummary = Awaited<ReturnType<ApiClient["project"]["list"]>>[number];
export type ProjectPage = Awaited<ReturnType<ApiClient["project"]["get"]>>;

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

export const isAccessDenied = (error: unknown) =>
  error instanceof ORPCError &&
  (error.code === "UNAUTHORIZED" || error.code === "FORBIDDEN" || error.code === "NOT_FOUND");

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
