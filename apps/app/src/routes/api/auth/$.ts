import { clientAddress, trustedProxyCount } from "@basewyse/api";
import { CLIENT_IP_HEADER } from "@basewyse/auth";
import { createFileRoute } from "@tanstack/react-router";
import { getRequestIP } from "@tanstack/react-start/server";

import { getAuth } from "#/server/auth.ts";

// Behind a reverse proxy, set TRUST_PROXY=true (or the number of proxies) so the address comes
// from the entry the proxy appended to X-Forwarded-For, never from one the caller wrote.
const trustedProxies = trustedProxyCount(process.env.TRUST_PROXY);

/** Passes the request to Better Auth with the caller's address, which it rate-limits by. */
async function handle({ request }: { request: Request }) {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  const ip = clientAddress({
    forwardedFor: request.headers.get("x-forwarded-for"),
    remoteAddress: getRequestIP(),
    trustedProxies,
  });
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
