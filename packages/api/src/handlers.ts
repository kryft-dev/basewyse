import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { OpenAPIReferencePlugin } from "@orpc/openapi/plugins";
import { onError, ORPCError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";

import type { ApiContext } from "./context.ts";
import { router } from "./router.ts";

// Expected errors (not signed in, not found, bad input) are answers, not faults; log only the rest.
function logServerErrors(error: unknown) {
  if (!(error instanceof ORPCError) || error.status >= 500) {
    console.error(error);
  }
}

/** oRPC's own protocol, for the web app and the phone app. Mounted at /api/rpc. */
export const rpcHandler = new RPCHandler<ApiContext>(router, {
  interceptors: [onError(logServerErrors)],
});

/**
 * The same procedures as a REST API with an OpenAPI document, for everyone else.
 * Mounted at /api/v1: the document is /api/v1/spec.json and the reference is /api/v1/docs.
 */
export const openApiHandler = new OpenAPIHandler<ApiContext>(router, {
  interceptors: [
    onError(logServerErrors),
    // The reference page loads Scalar from a CDN. Sandboxing it gives the page an opaque origin,
    // so that script can never act as the instance: no cookies, no same-origin calls to the API.
    // The OpenAPI document is embedded in the page, so it renders the same.
    async (options) => {
      const result = await options.next();
      const path = options.request.url.pathname.replace(/\/$/, "");
      if (result.matched && path.endsWith("/docs")) {
        result.response.headers["content-security-policy"] = "sandbox allow-scripts allow-popups";
      }
      if (
        result.matched &&
        options.request.method === "GET" &&
        /\/project-files\/[^/]+$/.test(path)
      ) {
        result.response.headers["cache-control"] = "private, no-store";
      }
      return result;
    },
  ],
  plugins: [
    new OpenAPIReferencePlugin({
      docsPath: "/docs",
      specPath: "/spec.json",
      schemaConverters: [new ZodToJsonSchemaConverter()],
      specGenerateOptions: {
        info: { title: "Basewyse API", version: "0.0.0" },
        servers: [{ url: "/api/v1" }],
      },
    }),
  ],
});
