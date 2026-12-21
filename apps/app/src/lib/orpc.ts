import type { ApiClient } from "@basewyse/api/client";
import { createApiClient } from "@basewyse/api/client";
import { router } from "@basewyse/api";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { getAuth } from "#/server/auth.ts";
import { apiContext } from "#/server/core.ts";

// On the server, procedures are called in-process with the incoming request's headers.
// In the browser, they go over HTTP to /api/rpc. Either way it is the same API (ADR 0007).
const getClient = createIsomorphicFn()
  .server((): ApiClient =>
    createRouterClient(router, {
      context: () => apiContext(new Headers(getRequestHeaders()), getAuth()),
    }),
  )
  .client((): ApiClient => createApiClient({ url: `${window.location.origin}/api/rpc` }));

export const client: ApiClient = getClient();
export const orpc = createTanstackQueryUtils(client);
