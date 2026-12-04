import { createAuth } from "@basewyse/auth";
import { createDatabase } from "@basewyse/db";
import { membership } from "@basewyse/db/schema";
import { createRouterClient, ORPCError } from "@orpc/server";
import { Redis } from "ioredis";

import type { InvitationMail, RealtimeEvent } from "../src/index.ts";
import { router, valkeyLimiter } from "../src/index.ts";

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
export const limiter = valkeyLimiter(redis);
export const events: Array<RealtimeEvent> = [];
/** Every invite the API emailed, newest last. */
export const invites: Array<InvitationMail> = [];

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
      mail: {
        sendInvitation: async (mail) => {
          invites.push(mail);
        },
      },
      limiter,
    },
  });
}

export async function closeAll() {
  await database.close();
  redis.disconnect();
}

/** The error code a call fails with, or "no error". */
export async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof ORPCError ? String(error.code) : String(error);
  }
  return "no error";
}

/** An owner's new workspace, and a way to bring more people into it with a role. */
export async function agency(name = "Agency") {
  const ownerSession = await newSession("owner");
  const owner = clientFor(ownerSession.headers);
  const ws = await owner.workspace.create({ name });
  const ownerId = (await owner.inbox.list()).membershipId;
  /** A new member with `role`; a client of `companyId` if given, as an accepted invite makes them. */
  async function join(label: string, role: "admin" | "staff" | "client", companyId?: string) {
    const session = await newSession(label);
    const [row] = await database.db
      .insert(membership)
      .values({ workspaceId: ws.id, userId: session.user.id, role, companyId: companyId ?? null })
      .returning({ id: membership.id });
    await auth.api.setActiveOrganization({
      body: { organizationId: ws.id },
      headers: session.headers,
    });
    return {
      api: clientFor(session.headers),
      id: row.id,
      headers: session.headers,
      email: session.user.email,
    };
  }
  return { owner, ownerId, ownerHeaders: ownerSession.headers, ws, join };
}
