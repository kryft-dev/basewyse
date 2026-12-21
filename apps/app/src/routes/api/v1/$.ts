import { openApiHandler, refuseForeignWrite } from "@basewyse/api";
import { createFileRoute } from "@tanstack/react-router";

import { callerAddress } from "#/server/address.ts";
import { getAuth } from "#/server/auth.ts";
import { apiContext, trustedOrigins } from "#/server/core.ts";

// The same procedures as REST. The OpenAPI document is at /api/v1/spec.json, the reference at /api/v1/docs.
async function handle({ request }: { request: Request }) {
  const refused = refuseForeignWrite(request, trustedOrigins());
  if (refused) {
    return refused;
  }
  const { matched, response } = await openApiHandler.handle(request, {
    prefix: "/api/v1",
    context: { ...apiContext(request.headers, getAuth()), clientAddress: callerAddress(request) },
  });
  return matched ? response : new Response("Not found", { status: 404 });
}

export const Route = createFileRoute("/api/v1/$")({
  server: { handlers: { ANY: handle } },
});
