import { describe, expect, it } from "vite-plus/test";

import { clientAddress } from "../src/http.ts";

describe("clientAddress", () => {
  it("uses the socket address when no proxy is trusted, whatever the headers say", () => {
    expect(
      clientAddress({ forwardedFor: "1.1.1.1", remoteAddress: "10.0.0.5", trustedProxies: 0 }),
    ).toBe("10.0.0.5");
  });

  it("takes the address the trusted proxy appended, not one the caller wrote", () => {
    // The caller sent `X-Forwarded-For: 6.6.6.6`; the proxy appended the real address.
    expect(
      clientAddress({
        forwardedFor: "6.6.6.6, 203.0.113.9",
        remoteAddress: "172.18.0.2",
        trustedProxies: 1,
      }),
    ).toBe("203.0.113.9");
  });

  it("counts back one entry per trusted proxy", () => {
    expect(
      clientAddress({
        forwardedFor: "6.6.6.6, 203.0.113.9, 10.0.0.1",
        remoteAddress: "172.18.0.2",
        trustedProxies: 2,
      }),
    ).toBe("203.0.113.9");
  });

  it("falls back to the socket address when the proxy sent no header", () => {
    expect(
      clientAddress({ forwardedFor: null, remoteAddress: "172.18.0.2", trustedProxies: 1 }),
    ).toBe("172.18.0.2");
  });
});
