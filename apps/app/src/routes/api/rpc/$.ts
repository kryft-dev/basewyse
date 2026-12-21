import { rpcHandler, refuseForeignWrite } from "@basewyse/api";
import { createFileRoute } from "@tanstack/react-router";

import { callerAddress } from "#/server/address.ts";
import { getAuth } from "#/server/auth.ts";
import { apiContext, trustedOrigins } from "#/server/core.ts";

// The one API (ADR 0007), in oRPC's protocol, for the web app and the phone app.
async function handle({ request }: { request: Request }) {
  const refused = refuseForeignWrite(request, trustedOrigins());
  if (refused) {
    return refused;
  }
  const { matched, response } = await rpcHandler.handle(request, {
    prefix: "/api/rpc",
    context: { ...apiContext(request.headers, getAuth()), clientAddress: callerAddress(request) },
  });
  return matched ? response : new Response("Not found", { status: 404 });
}

export const Route = createFileRoute("/api/rpc/$")({
  server: { handlers: { ANY: handle } },
});
