import { createAuth } from "@basewyse/auth";
import { createDatabase } from "@basewyse/db";
import { membership, membershipRole, role } from "@basewyse/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { createRouterClient, ORPCError } from "@orpc/server";
import { Redis } from "ioredis";

import type { InvitationMail, InvoiceReminderMail, RealtimeEvent } from "../src/index.ts";
import {
  localFileStore,
  router,
  s3FileStore,
  valkeyAccessCache,
  valkeyLimiter,
} from "../src/index.ts";
import { testS3Options } from "./s3.ts";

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
export const accessCache = valkeyAccessCache(redis);
export const events: Array<RealtimeEvent> = [];
/** Tests use their own local folder or the development S3 gateway. */
export const files = testS3Options
  ? s3FileStore(testS3Options)
  : localFileStore(`${process.env.TMPDIR ?? "/tmp"}/basewyse-test-files`);
/** Every invite the API emailed, newest last. */
export const invites: Array<InvitationMail> = [];
/** Every invoice reminder the API emailed, newest last. */
export const reminders: Array<InvoiceReminderMail> = [];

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
        sendInvoiceReminder: async (mail) => {
          reminders.push(mail);
        },
      },
      limiter,
      accessCache,
      files,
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

/**
 * What the old fixed roles became (migration 0014): `admin` holds COO and CFO, `staff` Developer
 * and Sales rep (as a staff member who owned deals does), `client` Client contributor.
 */
const LEGACY: Record<"admin" | "staff" | "client", Array<string>> = {
  admin: ["coo", "cfo"],
  staff: ["developer", "sales_rep"],
  client: ["client_contributor"],
};

/** Who joins: one of the old roles, or the preset roles they hold, by key. */
export type Joining = "admin" | "staff" | "client" | Array<string>;

/** Gives a member the preset roles `keys` in their workspace, replacing what they held. */
export async function givePresets(workspaceId: string, membershipId: string, keys: Array<string>) {
  await database.db.delete(membershipRole).where(eq(membershipRole.membershipId, membershipId));
  const roles = await database.db
    .select({ id: role.id, client: role.client })
    .from(role)
    .where(and(eq(role.workspaceId, workspaceId), inArray(role.preset, keys)));
  if (roles.length !== keys.length) {
    throw new Error(`No such presets: ${keys.join(", ")}`);
  }
  await database.db
    .insert(membershipRole)
    .values(
      roles.map((one) => ({ workspaceId, membershipId, roleId: one.id, client: one.client })),
    );
  await accessCache.forget(workspaceId);
}

/** An owner's new workspace, and a way to bring more people into it with roles. */
export async function agency(name = "Agency") {
  const ownerSession = await newSession("owner");
  const owner = clientFor(ownerSession.headers);
  const ws = await owner.workspace.create({ name });
  const ownerId = (await owner.inbox.list()).membershipId;
  /**
   * A new member: a client of `companyId` if given, as an accepted invite makes them, holding
   * the presets `joining` names, or what one of the old roles became.
   */
  async function join(label: string, joining: Joining, companyId?: string) {
    const keys = Array.isArray(joining) ? joining : LEGACY[joining];
    const client = joining === "client" || (Array.isArray(joining) && companyId !== undefined);
    const session = await newSession(label);
    const [row] = await database.db
      .insert(membership)
      .values({ workspaceId: ws.id, userId: session.user.id, client, companyId: companyId ?? null })
      .returning({ id: membership.id });
    await givePresets(ws.id, row.id, keys);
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

/** The ids of the presets `joining` names in the caller's workspace, as an invite takes them. */
export async function presetIds(api: ReturnType<typeof clientFor>, joining: Joining) {
  const keys = Array.isArray(joining) ? joining : LEGACY[joining];
  const roles = await api.role.list();
  return keys.map((key) => {
    const found = roles.find((one) => one.preset === key);
    if (!found) {
      throw new Error(`No preset ${key}`);
    }
    return found.id;
  });
}

/** The names of the roles the caller holds, sorted. */
export async function roleNames(api: ReturnType<typeof clientFor>) {
  const me = await api.me();
  return (me.membership?.roles ?? []).map((one) => one.name).toSorted();
}

/** The id of the stage called `name` on the caller's board. */
export async function stageNamed(api: ReturnType<typeof clientFor>, name: string) {
  const found = (await api.pipeline.get()).stages.find((one) => one.name === name);
  if (!found) {
    throw new Error(`No stage ${name}`);
  }
  return found.id;
}
