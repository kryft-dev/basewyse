import { createAuth } from "@basewyse/auth";
import type { MagicLinkMail } from "@basewyse/auth";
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
