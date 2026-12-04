// Accepting an invite (CONTEXT.md, Invite): "a link an existing member sends that brings someone
// into their workspace with a role. Following it signs the person in, creating their user if
// needed." The API's `invitation.create` makes the invite and emails the link; these two
// endpoints show what the link is for and accept it, which needs Better Auth to sign the person in.
//
// The link carries a secret token; the invitation row keeps only its hash. Holding the link proves
// the email address, as a sign-in link does, so accepting signs in as that address's user. It
// lasts seven days, not a sign-in link's fifteen minutes, and works once.
//
// Accepting brings back a removed member's own membership, with the new role, rather than making
// another: the history they made keeps pointing at them (ADR 0002).
import { createHash, randomBytes } from "node:crypto";

import { withWorkspace } from "@basewyse/db";
import type { Database } from "@basewyse/db";
import { company, invitation, membership, user, workspace } from "@basewyse/db/schema";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, eq } from "drizzle-orm";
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
      role: invitation.role,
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
  return { ...row, companyName };
}

/**
 * Whether whoever sent an invite may still invite: an owner or admin of the workspace who has not
 * been removed. An invite is only as good as its sender, so one sent by someone since removed or
 * demoted cannot bring them, or anyone, back in.
 */
async function senderMayInvite(db: Database, invitedById: string | null) {
  if (!invitedById) {
    return false;
  }
  const [sender] = await db
    .select({ role: membership.role, removedAt: membership.removedAt })
    .from(membership)
    .where(eq(membership.id, invitedById));
  return (
    sender !== undefined &&
    sender.removedAt === null &&
    sender.role.split(",").some((one) => ["owner", "admin"].includes(one.trim()))
  );
}

/** Where an invite is, counting one whose sender may no longer invite as cancelled. */
async function stateOf(
  db: Database,
  found: { status: string; expiresAt: Date; invitedById: string | null },
) {
  const state = inviteState(found);
  return state === "pending" && !(await senderMayInvite(db, found.invitedById))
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
            role: found.role,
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
          const role = found.role === "client" || found.role === "admin" ? found.role : "staff";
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
              // Back again: the same membership, so their history is still theirs (ADR 0002).
              await tx
                .update(membership)
                .set({
                  role,
                  companyId: role === "client" ? found.companyId : null,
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
                  role,
                  companyId: role === "client" ? found.companyId : null,
                })
                .returning({ id: membership.id });
              id = made.id;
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
          return ctx.json({ workspaceId: found.workspaceId, role, token: session.token });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
