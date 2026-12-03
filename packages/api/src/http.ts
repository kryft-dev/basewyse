// Small checks every HTTP entry point to the API shares: who is calling, and from where.

/**
 * How many reverse proxies stand in front of the app, from TRUST_PROXY: unset or "false" is
 * none, "true" is one, and a number is that many.
 */
export function trustedProxyCount(value: string | undefined): number {
  if (!value || value === "false") {
    return 0;
  }
  if (value === "true") {
    return 1;
  }
  const count = Number(value);
  return Number.isInteger(count) && count > 0 ? count : 0;
}

/**
 * The caller's address, for rate limits. Each proxy appends the address it got the request from
 * to X-Forwarded-For, so only the entries the trusted proxies wrote, counted from the right, can
 * be believed. Anything to their left came from the caller and may be made up.
 */
export function clientAddress(options: {
  forwardedFor: string | null | undefined;
  remoteAddress: string | undefined;
  trustedProxies: number;
}): string | undefined {
  const { forwardedFor, remoteAddress, trustedProxies } = options;
  if (trustedProxies <= 0 || !forwardedFor) {
    return remoteAddress;
  }
  const hops = forwardedFor
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (hops.length === 0) {
    return remoteAddress;
  }
  return hops[Math.max(0, hops.length - trustedProxies)];
}
