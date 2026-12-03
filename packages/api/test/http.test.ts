import { describe, expect, it } from "vite-plus/test";

import { clientAddress, fromAllowedOrigin, refuseForeignWrite } from "../src/http.ts";

const trusted = ["https://bw.example.com"];
const headers = (init: Record<string, string>) => new Headers(init);
const request = (method: string, init: Record<string, string>) =>
  new Request("https://bw.example.com/api/rpc/task/create", { method, headers: init });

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

describe("fromAllowedOrigin", () => {
  it("allows the instance's own origin", () => {
    expect(fromAllowedOrigin(headers({ origin: "https://bw.example.com" }), trusted)).toBe(true);
  });

  it("allows an origin on the host the request was sent to", () => {
    const sameHost = headers({ origin: "http://10.0.0.7:3000", host: "10.0.0.7:3000" });
    expect(fromAllowedOrigin(sameHost, trusted)).toBe(true);
  });

  it("allows callers that send no origin, such as the phone app and scripts", () => {
    expect(fromAllowedOrigin(headers({}), trusted)).toBe(true);
  });

  it("refuses another site", () => {
    const evil = headers({ origin: "https://evil.example", host: "bw.example.com" });
    expect(fromAllowedOrigin(evil, trusted)).toBe(false);
  });

  it("refuses a sibling subdomain", () => {
    const sibling = headers({ origin: "https://other.example.com", host: "bw.example.com" });
    expect(fromAllowedOrigin(sibling, trusted)).toBe(false);
  });

  it("refuses the opaque null origin", () => {
    expect(fromAllowedOrigin(headers({ origin: "null" }), trusted)).toBe(false);
  });
});

describe("refuseForeignWrite", () => {
  it("refuses a cookie-signed write from another site", () => {
    const forged = request("POST", { cookie: "s=1", origin: "https://evil.example" });
    expect(refuseForeignWrite(forged, trusted)?.status).toBe(403);
  });

  it("lets the instance's own pages write", () => {
    const own = request("POST", { cookie: "s=1", origin: "https://bw.example.com" });
    expect(refuseForeignWrite(own, trusted)).toBeUndefined();
  });

  it("lets bearer-token callers write from anywhere", () => {
    const script = request("POST", { authorization: "Bearer t", origin: "https://evil.example" });
    expect(refuseForeignWrite(script, trusted)).toBeUndefined();
  });

  it("leaves reads alone", () => {
    const read = request("GET", { cookie: "s=1", origin: "https://evil.example" });
    expect(refuseForeignWrite(read, trusted)).toBeUndefined();
  });
});
