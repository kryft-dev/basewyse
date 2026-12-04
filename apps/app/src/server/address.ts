import { clientAddress, trustedProxyCount } from "@basewyse/api";
import { getRequestIP } from "@tanstack/react-start/server";

// Behind a reverse proxy, set TRUST_PROXY=true (or the number of proxies) so the address comes
// from the entry the proxy appended to X-Forwarded-For, never from one the caller wrote.
const trustedProxies = trustedProxyCount(process.env.TRUST_PROXY);

/** The address of whoever made the request being handled, for rate limits. */
export function callerAddress(request: Request) {
  return clientAddress({
    forwardedFor: request.headers.get("x-forwarded-for"),
    remoteAddress: getRequestIP(),
    trustedProxies,
  });
}
