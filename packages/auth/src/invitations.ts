// Accepting an invite (CONTEXT.md, Invite): "a link an existing member sends that brings someone
// into their workspace with a role. Following it signs the person in, creating their user if
// needed." The API's `invitation.create` makes the invite and emails the link. Someone already
// signed in with the verified address can find and accept the same invite through the API.
//
// The link carries a secret token; the invitation row keeps only its hash. Holding the link proves
// the email address, as a sign-in link does, so accepting signs in as that address's user. It
// lasts seven days, not a sign-in link's fifteen minutes, and works once.
//
// Accepting brings back a removed member's own membership, with the invite's roles, rather than
// making another: the history they made keeps pointing at them (ADR 0002).
import { createHash, randomBytes } from "node:crypto";

import { withWorkspace } from "@basewyse/db";
import type { Database, Transaction } from "@basewyse/db";
import { can } from "@basewyse/db/permissions";
import {
  company,
  invitation,
  membership,
  membershipRole,
  role,
  user,
  workspace,
} from "@basewyse/db/schema";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

/** How long an invite link works. Resending makes a new link with a new week. */
export const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** What the invitation row keeps of a link's token. */
export const hashInviteToken = (token: string) =>
  createHash("sha256").update(token).digest("base64url");

/** A new secret for an invite link, and the hash to store. */
export function newInviteToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}

export type InviteState = "pending" | "accepted" | "canceled" | "expired";

/** Where an invite is: pending ones past their expiry are expired. */
export function inviteState(row: { status: string; expiresAt: Date }): InviteState {
  if (row.status === "pending") {
    return row.expiresAt.getTime() <= Date.now() ? "expired" : "pending";
  }
  return row.status === "accepted" ? "accepted" : "canceled";
}

/** Someone joined a workspace by accepting an invite. */
export interface MemberJoined {
  workspaceId: string;
  membershipId: string;
}

const Token = z.string().min(20).max(200);

const inviteFields = {
  id: invitation.id,
  workspaceId: invitation.workspaceId,
  email: invitation.email,
  client: invitation.client,
  roleIds: invitation.roleIds,
  status: invitation.status,
  expiresAt: invitation.expiresAt,
  companyId: invitation.companyId,
  programmeIds: invitation.programmeIds,
  invitedById: invitation.invitedById,
};

const inviteBrand = {
  name: workspace.name,
  logo: workspace.logo,
  accentColor: workspace.accentColor,
};

const byToken = (token: string) => eq(invitation.tokenHash, hashInviteToken(token));
const forAddress = (email: string) =>
  eq(sql`lower(${invitation.email})`, email.trim().toLowerCase());

function invitesWithBrand(db: Database) {
  return db
    .select({ ...inviteFields, workspace: inviteBrand })
    .from(invitation)
    .innerJoin(workspace, eq(workspace.id, invitation.workspaceId));
}

/** The roles it gives that still exist, of its kind. */
function rolesFor(
  db: Database | Transaction,
  row: { workspaceId: string; client: boolean; roleIds: Array<string> },
) {
  return row.roleIds.length === 0
    ? []
    : db
        .select({ id: role.id, name: role.name })
        .from(role)
        .where(
          and(
            eq(role.workspaceId, row.workspaceId),
            eq(role.client, row.client),
            inArray(role.id, row.roleIds),
          ),
        );
}

/** Companies are scoped to the invited workspace under row-level security. */
async function companyFor(db: Database, row: { workspaceId: string; companyId: string | null }) {
  const { companyId } = row;
  if (!companyId) {
    return null;
  }
  const [found] = await withWorkspace(db, row.workspaceId, (tx) =>
    tx.select({ name: company.name }).from(company).where(eq(company.id, companyId)),
  );
  return found?.name ?? null;
}

/**
 * Whether whoever sent an invite may still send one like it: a member of the workspace who has not
 * been removed and still holds people.invite.client for a client invite, or people.invite.staff
 * for a team one. An invite is only as good as its sender, so one sent by someone since removed or
 * whose roles changed cannot bring them, or anyone, back in.
 */
async function senderMayInvite(
  db: Database | Transaction,
  {
    workspaceId,
    invitedById,
    client,
  }: Pick<typeof invitation.$inferSelect, "workspaceId" | "invitedById" | "client">,
) {
  if (!invitedById) {
    return false;
  }
  const [sender] = await db
    .select({
      owner: membership.owner,
      client: membership.client,
      removedAt: membership.removedAt,
    })
    .from(membership)
    .where(and(eq(membership.workspaceId, workspaceId), eq(membership.id, invitedById)));
  if (!sender || sender.removedAt !== null) {
    return false;
  }
  const held = await db
    .select({ permissions: role.permissions })
    .from(membershipRole)
    .innerJoin(role, eq(role.id, membershipRole.roleId))
    .where(
      and(
        eq(membershipRole.workspaceId, workspaceId),
        eq(membershipRole.membershipId, invitedById),
      ),
    );
  const access = {
    owner: sender.owner,
    client: sender.client,
    permissions: held.flatMap((one) => one.permissions),
  };
  return can(access, client ? "people.invite.client" : "people.invite.staff");
}

/** Where an invite is, counting one whose sender may no longer invite as cancelled. */
async function stateOf(
  db: Database | Transaction,
  found: Pick<
    typeof invitation.$inferSelect,
    "workspaceId" | "status" | "expiresAt" | "invitedById" | "client"
  >,
) {
  const state = inviteState(found);
  return state === "pending" && !(await senderMayInvite(db, found)) ? "canceled" : state;
}

/** Pending invites addressed to a signed-in user's verified email address. */
export async function pendingInvitesForAddress(db: Database, email: string) {
  const rows = await invitesWithBrand(db)
    .where(
      and(
        forAddress(email),
        isNotNull(invitation.tokenHash),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(invitation.createdAt), desc(invitation.id));
  const pending = [];
  for (const row of rows) {
    if ((await stateOf(db, row)) === "pending") {
      pending.push({
        id: row.id,
        client: row.client,
        roles: (await rolesFor(db, row)).map((one) => one.name),
        company: await companyFor(db, row),
        workspace: row.workspace,
      });
    }
  }
  return pending;
}

type Acceptance =
  | {
      state: "accepted";
      workspaceId: string;
      membershipId: string;
      client: boolean;
      replayed: boolean;
    }
  | { state: "missing" | "used" | "canceled" | "expired" };

type InviteCredential = { token: string } | { id: string; email: string };

async function acceptMatchingInvite(
  db: Database,
  credential: InviteCredential,
  userId: string,
): Promise<Acceptance> {
  const signedIn = "id" in credential;
  const where = signedIn
    ? and(
        eq(invitation.id, credential.id),
        forAddress(credential.email),
        or(isNotNull(invitation.tokenHash), eq(invitation.status, "accepted")),
      )
    : byToken(credential.token);
  return db.transaction(async (tx) => {
    // Check the credential and current state under the lock. A resend, cancellation, or competing
    // acceptance that changed the invite while the user was signing in cannot spend it.
    const [found] = await tx.select(inviteFields).from(invitation).where(where).for("update");
    if (!found) {
      return { state: "missing" };
    }
    const { workspaceId, client } = found;
    const forMember = and(eq(membership.workspaceId, workspaceId), eq(membership.userId, userId));
    const state = await stateOf(tx, found);
    if (state === "accepted" && signedIn && found.expiresAt.getTime() > Date.now()) {
      // Membership creation commits before session activation. A signed-in recipient can retry
      // activation until the invite expires if their membership is still active.
      const [active] = await tx
        .select({ id: membership.id, client: membership.client })
        .from(membership)
        .where(and(forMember, isNull(membership.removedAt)));
      if (active) {
        return {
          state: "accepted",
          workspaceId,
          membershipId: active.id,
          client: active.client,
          replayed: true,
        };
      }
    }
    if (state !== "pending") {
      return { state: state === "accepted" ? "used" : state };
    }

    const member = {
      client,
      companyId: client ? found.companyId : null,
      programmeIds: client ? found.programmeIds : null,
    };

    // One user may accept concurrently in the same workspace. Keep an existing active membership
    // and preserve its current roles and portal access. A removed member returns with the invite's access.
    const [made] = await tx
      .insert(membership)
      .values({ ...member, workspaceId, userId })
      .onConflictDoNothing({ target: [membership.workspaceId, membership.userId] })
      .returning({ id: membership.id });
    const [existing] = made
      ? []
      : await tx
          .select({ id: membership.id, removedAt: membership.removedAt, client: membership.client })
          .from(membership)
          .where(forMember)
          .for("update");
    const membershipId = made?.id ?? existing?.id;
    if (!membershipId) {
      throw new Error("Could not find the invite's membership.");
    }
    if (existing?.removedAt) {
      await tx.delete(membershipRole).where(eq(membershipRole.membershipId, membershipId));
      await tx
        .update(membership)
        .set({ ...member, owner: false, removedAt: null })
        .where(eq(membership.id, membershipId));
    }
    if (made || existing?.removedAt) {
      const roles = await rolesFor(tx, found);
      if (roles.length > 0) {
        await tx
          .insert(membershipRole)
          .values(roles.map((one) => ({ workspaceId, membershipId, roleId: one.id, client })));
      }
    }
    await tx
      .update(invitation)
      .set({ status: "accepted", tokenHash: null })
      .where(eq(invitation.id, found.id));
    return {
      state: "accepted",
      workspaceId,
      membershipId,
      client: existing && !existing.removedAt ? existing.client : client,
      replayed: false,
    };
  });
}

/** Accepts a matching invite for an already signed-in user whose address is verified. */
export async function acceptInviteForAddress(
  db: Database,
  id: string,
  person: { id: string; email: string },
) {
  return acceptMatchingInvite(db, { id, email: person.email }, person.id);
}

const notValid = () =>
  new APIError("NOT_FOUND", { message: "This invite link is not valid. Ask for a new one." });

function unusableLink(state: Exclude<Acceptance["state"], "accepted">) {
  if (state === "missing") {
    return notValid();
  }
  return new APIError("CONFLICT", {
    message:
      state === "expired"
        ? "This invite has expired. Ask for a new one."
        : "This invite was already used or cancelled.",
  });
}

export function invitationPlugin(options: {
  db: Database;
  onMemberJoined?: (joined: MemberJoined) => Promise<void>;
}) {
  const { db } = options;
  return {
    id: "basewyse-invitations" as const,
    endpoints: {
      /** What an invite link is for, so the page can say it before anyone accepts. */
      previewInvite: createAuthEndpoint(
        "/invitation/preview",
        { method: "GET", query: z.object({ token: Token }) },
        async (ctx) => {
          const [found] = await invitesWithBrand(db).where(byToken(ctx.query.token));
          if (!found) {
            throw notValid();
          }
          return ctx.json({
            email: found.email,
            client: found.client,
            roles: (await rolesFor(db, found)).map((one) => one.name),
            state: await stateOf(db, found),
            company: await companyFor(db, found),
            workspace: found.workspace,
          });
        },
      ),

      /**
       * Accepts an invite: creates the user if needed, makes the membership (or brings a removed
       * one back), signs the person in with that workspace active, and spends the link.
       */
      acceptInvite: createAuthEndpoint(
        "/invitation/accept",
        { method: "POST", body: z.object({ token: Token }) },
        async (ctx) => {
          const where = byToken(ctx.body.token);
          const [found] = await db.select(inviteFields).from(invitation).where(where);
          if (!found) {
            throw notValid();
          }
          const state = await stateOf(db, found);
          if (state !== "pending") {
            throw unusableLink(state === "accepted" ? "used" : state);
          }
          // The link proves the address, as a sign-in link does.
          const adapter = ctx.context.internalAdapter;
          let person = (await adapter.findUserByEmail(found.email))?.user;
          person ??= await adapter.createUser(
            { email: found.email, name: "", emailVerified: true },
            { method: "invitation" },
          );
          if (!person.emailVerified) {
            person = (await adapter.updateUser(person.id, { emailVerified: true })) ?? person;
          }
          const accepted = await acceptMatchingInvite(db, { token: ctx.body.token }, person.id);
          if (accepted.state !== "accepted") {
            throw unusableLink(accepted.state);
          }
          const { workspaceId, membershipId, client } = accepted;
          const session = await adapter.createSession(person.id, false, {
            activeOrganizationId: workspaceId,
          });
          if (!session) {
            throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not sign you in." });
          }
          const [fresh] = await db.select().from(user).where(eq(user.id, person.id));
          await setSessionCookie(ctx, { session, user: { ...person, ...fresh } });
          try {
            await options.onMemberJoined?.({ workspaceId, membershipId });
          } catch (error) {
            console.error("Invitations: could not announce a new member", error);
          }
          return ctx.json({ workspaceId, client, token: session.token });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
