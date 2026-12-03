import { expo } from "@better-auth/expo";
import { APIError, betterAuth } from "better-auth";
import type { BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer, magicLink, organization } from "better-auth/plugins";
import type { Database } from "@basewyse/db";
import { schema } from "@basewyse/db/schema";
import type { Redis } from "ioredis";

import { ac, roles } from "./roles.ts";
import { valkeyStorage } from "./storage.ts";

export { ac, roles, type Role } from "./roles.ts";
export { checkAuthSecret, EXAMPLE_SECRETS } from "./secret.ts";

export interface MagicLinkMail {
  email: string;
  url: string;
}

export interface AuthDeps {
  db: Database;
  redis: Redis;
  /** Public URL of this instance, such as https://basewyse.example.com */
  baseURL: string;
  secret: string;
  sendMagicLink: (mail: MagicLinkMail) => Promise<void>;
  /** Framework plugins that must run last, such as tanstackStartCookies. */
  plugins?: Array<BetterAuthPlugin>;
}

/**
 * The header the app sets to the caller's address before a request reaches Better Auth, after
 * removing any copy the caller sent. Rate limits are kept per address.
 */
export const CLIENT_IP_HEADER = "x-basewyse-client-ip";

/** The scheme the phone app registers, so magic links and redirects can open it. */
export const PHONE_SCHEME = "basewyse://";

const THIRTY_DAYS = 60 * 60 * 24 * 30;

/** A sign-in link lasts this long, and an address gets at most MAX_LINKS_PER_ADDRESS of them in it. */
const LINK_LIFETIME = 60 * 15;
const MAX_LINKS_PER_ADDRESS = 5;

/**
 * Better Auth limits sign-in requests per caller address, but one inbox can still be flooded from
 * many addresses, which also burns the instance's mail reputation. Count links per recipient too.
 */
async function allowAnotherLink(redis: Redis, email: string) {
  const key = `auth:magic-link-sent:${email.trim().toLowerCase()}`;
  const result = await redis.multi().set(key, 0, "EX", LINK_LIFETIME, "NX").incr(key).exec();
  return Number(result?.[1]?.[1] ?? 1) <= MAX_LINKS_PER_ADDRESS;
}

export function createAuth(deps: AuthDeps) {
  return betterAuth({
    appName: "Basewyse",
    baseURL: deps.baseURL,
    basePath: "/api/auth",
    secret: deps.secret,
    telemetry: { enabled: false },
    trustedOrigins: [deps.baseURL, PHONE_SCHEME],
    database: drizzleAdapter(deps.db, { provider: "pg", schema }),
    // Sessions, verification tokens and rate limits live in Valkey (ADR 0006, ADR 0010).
    secondaryStorage: valkeyStorage(deps.redis),
    // A session is a signed-in device: thirty days, sliding (CONTEXT.md).
    session: { expiresIn: THIRTY_DAYS, updateAge: 60 * 60 * 24 },
    rateLimit: { storage: "secondary-storage" },
    advanced: {
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    plugins: [
      magicLink({
        expiresIn: LINK_LIFETIME,
        // Valkey holds a hash, so a copy of its data cannot be turned into sign-ins.
        storeToken: "hashed",
        sendMagicLink: async ({ email, url }) => {
          if (!(await allowAnotherLink(deps.redis, email))) {
            throw new APIError("TOO_MANY_REQUESTS", {
              message: "Too many sign-in links for this address. Try again later.",
            });
          }
          await deps.sendMagicLink({ email, url });
        },
      }),
      organization({
        ac,
        roles,
        creatorRole: "owner",
        // CONTEXT.md: an organization is a workspace, and a member is a membership.
        schema: {
          organization: { modelName: "workspace" },
          member: { modelName: "membership", fields: { organizationId: "workspaceId" } },
          invitation: { fields: { organizationId: "workspaceId" } },
        },
      }),
      // The phone app keeps its session cookie in secure storage and sends it back (docs/api.md).
      expo(),
      // Lets API clients send `Authorization: Bearer <session token>` instead of a cookie.
      bearer(),
      ...(deps.plugins ?? []),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type Session = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;
