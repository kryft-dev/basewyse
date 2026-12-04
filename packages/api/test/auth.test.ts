import {
  checkAuthSecret,
  checkMailFrom,
  createAuth,
  EXAMPLE_MAIL_FROM,
  EXAMPLE_SECRETS,
} from "@basewyse/auth";
import type { MagicLinkMail } from "@basewyse/auth";
import { isAndroid, isPhone, LINK_ERROR_PATH, linkHandoff } from "@basewyse/auth/sign-in-link";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { closeAll, database, redis } from "./harness.ts";

afterAll(closeAll);

const sent: Array<MagicLinkMail> = [];
const auth = createAuth({
  db: database.db,
  redis,
  baseURL: "http://localhost:3000",
  secret: "test-only-secret-that-is-long-enough-for-better-auth",
  sendMagicLink: async (mail) => {
    sent.push(mail);
  },
});

const ask = (email: string) =>
  auth.api.signInMagicLink({ body: { email, callbackURL: "/" }, headers: new Headers() });

async function status(promise: Promise<unknown>): Promise<number> {
  try {
    await promise;
    return 200;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
    ) {
      return error.statusCode;
    }
    return 500;
  }
}

describe("magic links", () => {
  it("sends only a few links to one address, from however many addresses they are asked for", async () => {
    const email = `target-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const statuses: Array<number> = [];
    for (let i = 0; i < 7; i++) {
      // Changing case does not make it a different inbox.
      statuses.push(await status(ask(i % 2 ? email.toUpperCase() : email)));
    }
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses.slice(5)).toEqual([429, 429]);
    expect(sent.filter((mail) => mail.email.toLowerCase() === email)).toHaveLength(5);
  });

  it("keeps only a hash of the token in Valkey, and the link still signs in", async () => {
    const email = `hashed-${crypto.randomUUID().slice(0, 8)}@example.com`;
    await ask(email);
    const mail = sent.findLast((one) => one.email === email);
    const token = new URL(mail!.url).searchParams.get("token")!;

    const keys = await redis.keys("auth:*");
    const values = await Promise.all(keys.map((key) => redis.get(key).catch(() => null)));
    expect(keys.some((key) => key.includes(token))).toBe(false);
    expect(values.some((value) => value?.includes(token))).toBe(false);

    const verified = await auth.api.magicLinkVerify({ query: { token }, headers: new Headers() });
    expect(verified).toMatchObject({ user: { email } });
  });
});

/** The token and callback the emailed link carries to /sign-in/link. */
async function emailedLink(callbackURL: string) {
  const email = `page-${crypto.randomUUID().slice(0, 8)}@example.com`;
  await auth.api.signInMagicLink({ body: { email, callbackURL }, headers: new Headers() });
  const url = new URL(sent.findLast((one) => one.email === email)!.url);
  return {
    email,
    token: url.searchParams.get("token") ?? undefined,
    callbackURL: url.searchParams.get("callbackURL") ?? undefined,
  };
}

/** What the page's form does without script: Better Auth's verify endpoint, by GET. */
function submit(handoff: ReturnType<typeof linkHandoff>) {
  if (handoff.kind !== "web") {
    throw new Error(`expected a web hand-off, got ${handoff.kind}`);
  }
  const url = new URL(handoff.action, "http://localhost:3000");
  for (const [name, value] of Object.entries(handoff.fields)) {
    url.searchParams.set(name, value);
  }
  return auth.handler(new Request(url));
}

describe("the emailed sign-in page", () => {
  it("hands a link the phone app asked for to the app, with the token unspent", async () => {
    const link = await emailedLink("basewyse://sign-in");
    const handoff = linkHandoff(link.token, link.callbackURL);
    expect(handoff.kind).toBe("phone");
    if (handoff.kind !== "phone") {
      return;
    }
    expect(handoff.appURL).toBe(`basewyse://sign-in?token=${link.token}`);
    const fallback = `http://localhost:3000/sign-in/link?token=${link.token}&app=missing`;
    expect(handoff.intentURL(fallback)).toBe(
      `intent://sign-in?token=${link.token}#Intent;scheme=basewyse;package=com.basewyse.app;` +
        `S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
    );

    // The app then spends it itself.
    const token = new URL(handoff.appURL).searchParams.get("token")!;
    const verified = await auth.api.magicLinkVerify({ query: { token }, headers: new Headers() });
    expect(verified).toMatchObject({ user: { email: link.email } });
  });

  it("signs a web link in through the page's form, without script, and refuses it twice", async () => {
    const link = await emailedLink("/");
    const handoff = linkHandoff(link.token, link.callbackURL);
    expect(handoff).toMatchObject({ kind: "web", callbackURL: "/" });

    const first = await submit(handoff);
    expect(first.status).toBe(302);
    expect(first.headers.get("location")).toBe("http://localhost:3000/");
    expect(first.headers.get("set-cookie")).toContain("better-auth.session_token=");

    const again = await submit(handoff);
    expect(again.status).toBe(302);
    expect(again.headers.get("location")).toBe(
      `http://localhost:3000${LINK_ERROR_PATH}?error=INVALID_TOKEN`,
    );
    expect(again.headers.get("set-cookie") ?? "").not.toContain("better-auth.session_token=");
  });

  it("keeps a web callback on this instance", () => {
    for (const callbackURL of [
      "https://evil.example/",
      "//evil.example/",
      String.raw`/\evil.example`,
      undefined,
    ]) {
      expect(linkHandoff("t", callbackURL)).toMatchObject({ kind: "web", callbackURL: "/" });
    }
    expect(linkHandoff("t", "/projects")).toMatchObject({ kind: "web", callbackURL: "/projects" });
    expect(linkHandoff(undefined, "basewyse://sign-in")).toEqual({ kind: "none" });
  });

  it("tells phones, which may have the app, from computers, which cannot", () => {
    const android =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
    const iphone =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    const mac =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    const linux =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
    expect([isPhone(android), isPhone(iphone), isPhone(mac), isPhone(linux)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
    // An iPad asks for the desktop site, but has a touch screen.
    expect(isPhone(mac, 5)).toBe(true);
    expect([isAndroid(android), isAndroid(iphone)]).toEqual([true, false]);
  });
});

describe("the auth secret", () => {
  it("refuses the example secrets, or none, in production", () => {
    for (const secret of [...EXAMPLE_SECRETS, "", undefined, "  "]) {
      expect(() => checkAuthSecret(secret, "production")).toThrow(/BETTER_AUTH_SECRET/);
    }
    expect(() => checkAuthSecret(EXAMPLE_SECRETS[0], "production")).toThrow(/example value/);
  });

  it("takes a real secret in production, and the examples in development", () => {
    expect(() =>
      checkAuthSecret("q3Zr9v0PpN1sYx4u7Kc2Lm8Hd5Tf6Gj0Wb3Ea1Rn", "production"),
    ).not.toThrow();
    expect(() => checkAuthSecret(EXAMPLE_SECRETS[1], "development")).not.toThrow();
    expect(() => checkAuthSecret(undefined, undefined)).not.toThrow();
  });
});

describe("the mail sender", () => {
  it("refuses no SMTP_FROM, or an example one, in production", () => {
    for (const from of [undefined, "", "  "]) {
      expect(() => checkMailFrom(from, "production")).toThrow(/SMTP_FROM is not set/);
    }
    expect(() => checkMailFrom("Basewyse", "production")).toThrow(/no email address/);
    for (const from of [EXAMPLE_MAIL_FROM, "hello@example.org", "Us <us@mail.EXAMPLE.net>"]) {
      expect(() => checkMailFrom(from, "production")).toThrow(/example address/);
    }
  });

  it("takes a real sender in production, and anything in development", () => {
    for (const from of ["Basewyse <basewyse@agency.studio>", "hello@agency.studio"]) {
      expect(() => checkMailFrom(from, "production")).not.toThrow();
    }
    // docker-compose.dev.yml sends the whole stack's mail to Mailpit from this address.
    expect(() => checkMailFrom("Basewyse <basewyse@localhost>", "production")).not.toThrow();
    expect(() => checkMailFrom(EXAMPLE_MAIL_FROM, "development")).not.toThrow();
    expect(() => checkMailFrom(undefined, undefined)).not.toThrow();
  });
});
