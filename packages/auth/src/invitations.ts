// Accepting an invite (CONTEXT.md, Invite): "a link an existing member sends that brings someone
// into their workspace with a role. Following it signs the person in, creating their user if
// needed." The API's `invitation.create` makes the invite and emails the link; these two
// endpoints show what the link is for and accept it, which needs Better Auth to sign the person in.
//
// The link carries a secret token; the invitation row keeps only its hash. Holding the link proves
// the email address, as a sign-in link does, so accepting signs in as that address's user. It
// lasts seven days, not a sign-in link's fifteen minutes, and works once.
//
// Accepting brings back a removed member's own membership, with the invite's roles, rather than
// making another: the history they made keeps pointing at them (ADR 0002).
import { createHash, randomBytes } from "node:crypto";

import { withWorkspace } from "@basewyse/db";
import type { Database } from "@basewyse/db";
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
import { and, eq, inArray } from "drizzle-orm";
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

async function findByToken(db: Database, token: string) {
  const [row] = await db
    .select({
      id: invitation.id,
      workspaceId: invitation.workspaceId,
      email: invitation.email,
      client: invitation.client,
      roleIds: invitation.roleIds,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      companyId: invitation.companyId,
      invitedById: invitation.invitedById,
      workspaceName: workspace.name,
      logo: workspace.logo,
      accentColor: workspace.accentColor,
    })
    .from(invitation)
    .innerJoin(workspace, eq(workspace.id, invitation.workspaceId))
    .where(eq(invitation.tokenHash, hashInviteToken(token)));
  if (!row) {
    return undefined;
  }
  // Companies are workspace data: the server's role reads them only through the workspace's
  // row-level security (docs/database-roles.md).
  const { companyId } = row;
  const companyName = companyId
    ? ((
        await withWorkspace(db, row.workspaceId, (tx) =>
          tx.select({ name: company.name }).from(company).where(eq(company.id, companyId)),
        )
      ).at(0)?.name ?? null)
    : null;
  // The roles it gives that still exist, of its kind.
  const roles =
    row.roleIds.length === 0
      ? []
      : await db
          .select({ id: role.id, name: role.name })
          .from(role)
          .where(
            and(
              eq(role.workspaceId, row.workspaceId),
              eq(role.client, row.client),
              inArray(role.id, row.roleIds),
            ),
          );
  return { ...row, companyName, roles };
}

/**
 * Whether whoever sent an invite may still send one like it: a member of the workspace who has not
 * been removed and still holds people.invite.client for a client invite, or people.invite.staff
 * for a team one. An invite is only as good as its sender, so one sent by someone since removed or
 * whose roles changed cannot bring them, or anyone, back in.
 */
async function senderMayInvite(db: Database, invitedById: string | null, client: boolean) {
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
    .where(eq(membership.id, invitedById));
  if (!sender || sender.removedAt !== null) {
    return false;
  }
  const held = await db
    .select({ permissions: role.permissions })
    .from(membershipRole)
    .innerJoin(role, eq(role.id, membershipRole.roleId))
    .where(eq(membershipRole.membershipId, invitedById));
  const access = {
    owner: sender.owner,
    client: sender.client,
    permissions: held.flatMap((one) => one.permissions),
  };
  return can(access, client ? "people.invite.client" : "people.invite.staff");
}

/** Where an invite is, counting one whose sender may no longer invite as cancelled. */
async function stateOf(
  db: Database,
  found: { status: string; expiresAt: Date; invitedById: string | null; client: boolean },
) {
  const state = inviteState(found);
  return state === "pending" && !(await senderMayInvite(db, found.invitedById, found.client))
    ? "canceled"
    : state;
}

const notValid = () =>
  new APIError("NOT_FOUND", { message: "This invite link is not valid. Ask for a new one." });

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
          const found = await findByToken(db, ctx.query.token);
          if (!found) {
            throw notValid();
          }
          return ctx.json({
            email: found.email,
            client: found.client,
            roles: found.roles.map((one) => one.name),
            state: await stateOf(db, found),
            company: found.companyName,
            workspace: {
              name: found.workspaceName,
              logo: found.logo,
              accentColor: found.accentColor,
            },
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
          const found = await findByToken(db, ctx.body.token);
          if (!found) {
            throw notValid();
          }
          const state = await stateOf(db, found);
          if (state !== "pending") {
            throw new APIError("CONFLICT", {
              message:
                state === "expired"
                  ? "This invite has expired. Ask for a new one."
                  : "This invite was already used or cancelled.",
            });
          }
          const client = found.client;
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
          const userId = person.id;

          const membershipId = await db.transaction(async (tx) => {
            // Locked, so two clicks on one link make one membership.
            const [locked] = await tx
              .select({ status: invitation.status })
              .from(invitation)
              .where(eq(invitation.id, found.id))
              .for("update");
            if (locked?.status !== "pending") {
              throw new APIError("CONFLICT", {
                message: "This invite was already used or cancelled.",
              });
            }
            const [existing] = await tx
              .select({ id: membership.id, removedAt: membership.removedAt })
              .from(membership)
              .where(
                and(eq(membership.workspaceId, found.workspaceId), eq(membership.userId, userId)),
              )
              .for("update");
            let id: string;
            if (existing && !existing.removedAt) {
              // Already in: the invite just signs them in.
              id = existing.id;
            } else if (existing) {
              // Back again: the same membership, so their history is still theirs (ADR 0002), with
              // the invite's roles in place of the ones they had. Never as an owner.
              await tx.delete(membershipRole).where(eq(membershipRole.membershipId, existing.id));
              await tx
                .update(membership)
                .set({
                  owner: false,
                  client,
                  companyId: client ? found.companyId : null,
                  removedAt: null,
                })
                .where(eq(membership.id, existing.id));
              id = existing.id;
            } else {
              const [made] = await tx
                .insert(membership)
                .values({
                  workspaceId: found.workspaceId,
                  userId,
                  client,
                  companyId: client ? found.companyId : null,
                })
                .returning({ id: membership.id });
              id = made.id;
            }
            if (!existing || existing.removedAt) {
              if (found.roles.length > 0) {
                await tx.insert(membershipRole).values(
                  found.roles.map((one) => ({
                    workspaceId: found.workspaceId,
                    membershipId: id,
                    roleId: one.id,
                    client,
                  })),
                );
              }
            }
            await tx
              .update(invitation)
              .set({ status: "accepted", tokenHash: null })
              .where(eq(invitation.id, found.id));
            return id;
          });

          const session = await adapter.createSession(userId, false, {
            activeOrganizationId: found.workspaceId,
          });
          if (!session) {
            throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not sign you in." });
          }
          const [fresh] = await db.select().from(user).where(eq(user.id, userId));
          await setSessionCookie(ctx, { session, user: { ...person, ...fresh } });
          try {
            await options.onMemberJoined?.({ workspaceId: found.workspaceId, membershipId });
          } catch (error) {
            console.error("Invitations: could not announce a new member", error);
          }
          return ctx.json({ workspaceId: found.workspaceId, client, token: session.token });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
