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

/**
 * Whether a browser request comes from this instance's own pages. Browsers always send Origin on
 * a socket handshake and on a cross-site POST, so a foreign or null origin means another site is
 * making the request with the person's cookie. A missing origin means the caller is not a
 * browser (the phone app, a script), which cannot ride on someone else's cookie.
 */
export function fromAllowedOrigin(headers: Headers, trustedOrigins: ReadonlyArray<string>) {
  const origin = headers.get("origin");
  if (origin === null) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (
    trustedOrigins.some(
      (trusted) => URL.canParse(trusted) && new URL(trusted).origin === parsed.origin,
    )
  ) {
    return true;
  }
  // The page was served from the same host the request is going to, such as an instance opened
  // by its IP address. Another site cannot have the same host as the instance.
  const host = headers.get("host");
  return host !== null && parsed.host === host.toLowerCase();
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Refuses a cookie-signed write from another site (cross-site request forgery), before it reaches
 * a procedure. Reads are left alone: another site cannot see their answers. Requests signed with a
 * bearer token instead of a cookie cannot be forged by another site, so they pass.
 */
export function refuseForeignWrite(request: Request, trustedOrigins: ReadonlyArray<string>) {
  if (SAFE_METHODS.has(request.method) || !request.headers.has("cookie")) {
    return undefined;
  }
  if (fromAllowedOrigin(request.headers, trustedOrigins)) {
    return undefined;
  }
  return Response.json(
    { code: "FORBIDDEN", message: "This request came from another site." },
    { status: 403 },
  );
}
