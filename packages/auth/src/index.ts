import { expo } from "@better-auth/expo";
import { APIError, betterAuth } from "better-auth";
import type { BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { bearer, magicLink, organization } from "better-auth/plugins";
import type { Database } from "@basewyse/db";
import { membership, schema } from "@basewyse/db/schema";
import { and, eq } from "drizzle-orm";
import type { Redis } from "ioredis";

import { invitationPlugin } from "./invitations.ts";
import type { MemberJoined } from "./invitations.ts";
import { ac, roles } from "./roles.ts";
import { valkeyStorage } from "./storage.ts";

export { ac, roles, type Role } from "./roles.ts";
export { checkAuthSecret, EXAMPLE_SECRETS } from "./secret.ts";
export {
  hashInviteToken,
  INVITE_LIFETIME_MS,
  inviteState,
  newInviteToken,
  type InviteState,
  type MemberJoined,
} from "./invitations.ts";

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
  /** Called when someone accepts an invite, so the app can tell the workspace's sockets. */
  onMemberJoined?: (joined: MemberJoined) => Promise<void>;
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

/**
 * Better Auth's workspace endpoints that Basewyse does its own way, refused to everyone:
 * - Removing and leaving would delete a membership row, which the messages, tasks and deals a
 *   member made point at. Removal is soft instead (ADR 0002), through the API's `member.remove`.
 * - Its invitations know nothing of a client's company, nor of bringing a removed member back.
 *   Invites go through the API's `invitation.*` and are accepted at `/invitation/accept`.
 * - Changing the workspace goes through the API's `workspace.update`, which checks the logo and
 *   accent colour the portal shows.
 */
const REFUSED = new Map<string, string>([
  [
    "/organization/remove-member",
    "Remove members through the API's member.remove, which keeps their history.",
  ],
  [
    "/organization/leave",
    "Remove members through the API's member.remove, which keeps their history.",
  ],
  ["/organization/invite-member", "Invite people through the API's invitation.create."],
  ["/organization/accept-invitation", "Accept an invite by following its link."],
  ["/organization/reject-invitation", "Ignore an invite you do not want; it expires on its own."],
  ["/organization/cancel-invitation", "Cancel invites through the API's invitation.cancel."],
  ["/organization/get-invitation", "Open the invite's link instead."],
  ["/organization/list-invitations", "List invites through the API's invitation.list."],
  ["/organization/list-user-invitations", "Open the invite's link instead."],
  ["/organization/update", "Change the workspace through the API's workspace.update."],
]);

/**
 * What a client member may call of Better Auth's workspace endpoints: only what concerns
 * themselves. The rest would list every member's email address, or the workspace's invitations,
 * and the portal shows a client none of that (CONTEXT.md, Portal).
 */
const CLIENT_ALLOWED = new Set([
  "/organization/create",
  "/organization/list",
  "/organization/set-active",
  "/organization/get-active-member",
  "/organization/get-active-member-role",
  "/organization/has-permission",
  "/organization/check-slug",
]);

const hasClientRole = (role: string) => role.split(",").some((one) => one.trim() === "client");
const doesWork = (role: string) =>
  role.split(",").some((one) => ["owner", "admin", "staff"].includes(one.trim()));

/** The user's membership row in a workspace, removed or not. */
async function membershipOf(db: Database, workspaceId: string, userId: string) {
  const [row] = await db
    .select({ role: membership.role, removedAt: membership.removedAt })
    .from(membership)
    .where(and(eq(membership.workspaceId, workspaceId), eq(membership.userId, userId)));
  return row;
}

/** A membership's role, by its id. */
async function roleOf(db: Database, membershipId: string) {
  const [row] = await db
    .select({ role: membership.role })
    .from(membership)
    .where(eq(membership.id, membershipId));
  return row?.role;
}

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/** The `organizationId` a request names in its body or query, if any. */
function workspaceIn(source: unknown) {
  return typeof source === "object" && source !== null && "organizationId" in source
    ? text(source.organizationId)
    : undefined;
}

export function createAuth(deps: AuthDeps) {
  const auth = betterAuth({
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
    hooks: {
      // Better Auth's workspace endpoints still find a removed member's row, so they are refused
      // here: a removed member cannot invite, change roles or switch into the workspace.
      before: createAuthMiddleware(async (ctx) => {
        if (!ctx.path.startsWith("/organization/")) {
          return;
        }
        const refused = REFUSED.get(ctx.path);
        if (refused) {
          throw new APIError("FORBIDDEN", { message: refused });
        }
        // Through the API, not the hook's context, so bearer tokens count as they do everywhere.
        const session = ctx.headers ? await auth.api.getSession({ headers: ctx.headers }) : null;
        if (!session) {
          return;
        }
        const body: unknown = ctx.body;
        const query: unknown = ctx.query;
        const workspaceId =
          workspaceIn(body) ?? workspaceIn(query) ?? text(session.session.activeOrganizationId);
        const mine = workspaceId
          ? await membershipOf(deps.db, workspaceId, session.user.id)
          : undefined;
        if (mine?.removedAt) {
          throw new APIError("FORBIDDEN", { message: "You are no longer in this workspace." });
        }
        if (mine && !doesWork(mine.role) && !CLIENT_ALLOWED.has(ctx.path)) {
          throw new APIError("FORBIDDEN", { message: "Clients see the portal only." });
        }
        // A client member belongs to a company, which only an invite gives them: no role change
        // makes someone a client, or a client someone who does the work.
        if (ctx.path === "/organization/update-member-role") {
          const target =
            typeof body === "object" && body !== null && "memberId" in body
              ? text(body.memberId)
              : undefined;
          const wanted =
            typeof body === "object" && body !== null && "role" in body ? body.role : undefined;
          const roles = (Array.isArray(wanted) ? wanted : [wanted]).map(String).join(",");
          const current = target ? await roleOf(deps.db, target) : undefined;
          if (hasClientRole(roles) || (current && hasClientRole(current))) {
            throw new APIError("FORBIDDEN", {
              message: "Clients come in through an invite for their company, and leave by removal.",
            });
          }
        }
      }),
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
      // Accepting an invite signs the person in, so it lives here rather than in the API.
      invitationPlugin({ db: deps.db, onMemberJoined: deps.onMemberJoined }),
      // The phone app keeps its session cookie in secure storage and sends it back (docs/api.md).
      expo(),
      // Lets API clients send `Authorization: Bearer <session token>` instead of a cookie.
      bearer(),
      ...(deps.plugins ?? []),
    ],
  });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
export type Session = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;
