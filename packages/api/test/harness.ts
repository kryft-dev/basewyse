import { createAuth } from "@basewyse/auth";
import { createDatabase } from "@basewyse/db";
import { createRouterClient } from "@orpc/server";
import { Redis } from "ioredis";

import type { RealtimeEvent } from "../src/index.ts";
import { router } from "../src/index.ts";

const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
if (!databaseUrl || !redisUrl) {
  throw new Error(
    "The API tests need DATABASE_URL and REDIS_URL. Start the services with " +
      "`docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres valkey mailpit` " +
      "and run `vp run @basewyse/db#migrate` first.",
  );
}

export const database = createDatabase(databaseUrl);
export const redis = new Redis(redisUrl);
export const events: Array<RealtimeEvent> = [];

export const auth = createAuth({
  db: database.db,
  redis,
  baseURL: "http://localhost:3000",
  secret: "test-only-secret-that-is-long-enough-for-better-auth",
  sendMagicLink: async () => {},
});

/** A fresh user with a session. Addresses are on example.com. */
export async function newSession(label: string) {
  const ctx = await auth.$context;
  const email = `${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const user = await ctx.internalAdapter.createUser(
    { email, name: label, emailVerified: true },
    { method: "magic-link" },
  );
  const session = await ctx.internalAdapter.createSession(user.id);
  return {
    user,
    token: session.token,
    headers: new Headers({ authorization: `Bearer ${session.token}` }),
  };
}

/** A fresh user with a session, and an API client acting as them. */
export async function signIn(label: string) {
  return clientFor((await newSession(label)).headers);
}

export function clientFor(headers: Headers) {
  return createRouterClient(router, {
    context: {
      headers,
      auth,
      database,
      realtime: {
        publish: async (event) => {
          events.push(event);
        },
      },
    },
  });
}

export async function closeAll() {
  await database.close();
  redis.disconnect();
}
