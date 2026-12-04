import { CLIENT_IP_HEADER } from "@basewyse/auth";
import { createFileRoute } from "@tanstack/react-router";

import { callerAddress } from "#/server/address.ts";
import { getAuth } from "#/server/auth.ts";

/** Passes the request to Better Auth with the caller's address, which it rate-limits by. */
async function handle({ request }: { request: Request }) {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  const ip = callerAddress(request);
  if (ip) {
    headers.set(CLIENT_IP_HEADER, ip);
  }
  // A fresh Request: in production the incoming one is the server's own Request-like object.
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return getAuth().handler(
    new Request(request.url, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
    }),
  );
}

// Better Auth's endpoints: magic links, sessions and workspaces. Docs: https://better-auth.com
export const Route = createFileRoute("/api/auth/$")({
  server: { handlers: { GET: handle, POST: handle } },
});
