// A typed client for the API, for the web app and the phone app. Import types only from the server side.
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";

import type { RealtimeEvent } from "./realtime.ts";
import type { Router } from "./router.ts";

export type ApiClient = RouterClient<Router>;
export type { RealtimeEvent };

export interface ApiClientOptions {
  /** Where the RPC endpoint is: `https://<instance>/api/rpc`. */
  url: string;
  /** Extra headers per request, such as the phone app's session cookie. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** `include` on the web so the session cookie goes along. */
  credentials?: "include" | "same-origin" | "omit";
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const link = new RPCLink({
    url: options.url,
    headers: options.headers ?? {},
    fetch: (request, init) =>
      fetch(request, { ...init, credentials: options.credentials ?? "same-origin" }),
  });
  return createORPCClient(link);
}
