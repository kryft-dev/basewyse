// Invites (CONTEXT.md, Invite) and the people of a workspace as owners and admins manage them.
//
// - Owners and admins invite teammates (admin or staff) and clients, who belong to one company.
// - The email carries a link with a secret token; the row keeps only its hash. Following the link
//   and accepting (Better Auth, `/api/auth/invitation/accept`, packages/auth) signs the person in
//   and makes their membership.
// - Inviting someone who was removed brings their own membership back when they accept, with the
//   new role, so everything they did keeps their name (ADR 0002).
// - Resending makes a new link and a new week; the old link stops working. Cancelling ends it.
//
// Invitations and memberships are Better Auth's tables, so they are read and written as
// basewyse_server (docs/database-roles.md); companies are checked under row-level security.
import { INVITE_LIFETIME_MS, inviteState, newInviteToken } from "@basewyse/auth";
import type { Transaction } from "@basewyse/db";
import { company, invitation, membership, user, workspace } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { activeMember, workspaceProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { announce, CompanyRef, displayName, leadsOnly, Person } from "./work.ts";

const InviteRole = z.enum(["admin", "staff", "client"]);
type InviteRole = z.infer<typeof InviteRole>;

export const Invitation = z.object({
  id: z.uuid(),
  email: z.string(),
  role: InviteRole,
  /** For a client: the company they will see the portal for. */
  company: CompanyRef.nullable(),
  state: z.enum(["pending", "accepted", "canceled", "expired"]),
  invitedBy: Person.nullable(),
  /** Accepting brings back a member who was removed, with their history. */
  returning: z.boolean(),
  sentAt: z.date().nullable(),
  expiresAt: z.date(),
  createdAt: z.date(),
});
export type Invitation = z.infer<typeof Invitation>;

/** A member as owners and admins see them on the People screen: with email, company and removal. */
const MemberRow = Person.extend({
  email: z.string(),
  role: z.string(),
  company: CompanyRef.nullable(),
  joinedAt: z.date(),
  /** Set once removed. Invite them again to bring them back. */
  removedAt: z.date().nullable(),
});

type Context = ApiContext &
  Caller & {
    user: { id: string; email: string };
    membership: { id: string; role: string; name: string };
    inWorkspace: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
  };

const normalise = (email: string) => email.trim().toLowerCase();

/** Invitations matching `where`, newest first, with their company and who sent them. */
async function loadInvitations(context: Context, where: SQL | undefined) {
  const inviter = membership;
  const rows = await context.database.db
    .select({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      companyId: invitation.companyId,
      invitedById: invitation.invitedById,
      sentAt: invitation.sentAt,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
      inviterName: user.name,
      inviterEmail: user.email,
    })
    .from(invitation)
    .leftJoin(inviter, eq(inviter.id, invitation.invitedById))
    .leftJoin(user, eq(user.id, inviter.userId))
    .where(and(eq(invitation.workspaceId, context.workspaceId), where))
    .orderBy(desc(invitation.createdAt));
  if (rows.length === 0) {
    return [];
  }
  const companyIds = [...new Set(rows.flatMap((row) => (row.companyId ? [row.companyId] : [])))];
  const companies =
    companyIds.length === 0
      ? []
      : await context.inWorkspace((tx) =>
          tx
            .select({ id: company.id, name: company.name })
            .from(company)
            .where(inArray(company.id, companyIds)),
        );
  const companyById = new Map(companies.map((one) => [one.id, one]));
  const removed = await context.database.db
    .select({ email: user.email })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      and(
        eq(membership.workspaceId, context.workspaceId),
        sql`${membership.removedAt} is not null`,
        inArray(
          sql`lower(${user.email})`,
          rows.map((row) => normalise(row.email)),
        ),
      ),
    );
  const returning = new Set(removed.map((one) => normalise(one.email)));
  return rows.map((row): Invitation => ({
    id: row.id,
    email: row.email,
    role: InviteRole.catch("staff").parse(row.role),
    company: row.companyId ? (companyById.get(row.companyId) ?? null) : null,
    state: inviteState(row),
    invitedBy:
      row.invitedById && row.inviterEmail
        ? {
            id: row.invitedById,
            name: displayName(row.inviterName ?? "", row.inviterEmail),
          }
        : null,
    returning: returning.has(normalise(row.email)),
    sentAt: row.sentAt,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  }));
}

async function oneInvitation(context: Context, id: string) {
  const [found] = await loadInvitations(context, eq(invitation.id, id));
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such invite in this workspace." });
  }
  return found;
}

/** At most this many invite emails go to one address in an hour, from every workspace together. */
export const INVITES_PER_ADDRESS = 5;
/** At most this many invite emails leave one workspace in an hour. */
export const INVITES_PER_WORKSPACE = 50;
const HOUR = 60 * 60;

/**
 * Anyone can sign up and make a workspace, and every invite is an email from the instance with
 * words of the inviter's choosing in it. Caps per address and per workspace keep that from
 * flooding an inbox or burning the instance's mail reputation, as sign-in links are capped.
 */
async function allowInviteEmail(context: Context, email: string) {
  const toAddress = await context.limiter.allow(`invite:to:${email}`, INVITES_PER_ADDRESS, HOUR);
  const fromWorkspace = await context.limiter.allow(
    `invite:from:${context.workspaceId}`,
    INVITES_PER_WORKSPACE,
    HOUR,
  );
  if (!toAddress || !fromWorkspace) {
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: toAddress
        ? "This workspace has sent a lot of invites in the last hour. Try again later."
        : "That address has had a lot of invites in the last hour. Try again later.",
    });
  }
}

/** Gives an invite a fresh link and a fresh week, and emails it. */
async function sendLink(
  context: Context,
  row: { id: string; email: string; role: InviteRole; companyName: string | null },
) {
  const { token, hash } = newInviteToken();
  const expiresAt = new Date(Date.now() + INVITE_LIFETIME_MS);
  const [named] = await context.database.db
    .select({ name: workspace.name })
    .from(workspace)
    .where(eq(workspace.id, context.workspaceId));
  // The new link replaces the old one before the email goes, so only the newest link works.
  await context.database.db.transaction(async (tx) => {
    await tx
      .update(invitation)
      .set({ tokenHash: hash, expiresAt, sentAt: sql`now()`, invitedById: context.membership.id })
      .where(eq(invitation.id, row.id));
    // In the transaction: if the email cannot go, the invite is not saved as sent.
    await context.mail.sendInvitation({
      email: row.email,
      token,
      workspaceName: named.name,
      invitedByName: displayName(context.membership.name, context.user.email),
      role: row.role,
      companyName: row.companyName,
      expiresAt,
    });
  });
}

/** Tells the other owners' and admins' sockets the invites changed. */
async function announceInvites(context: Context) {
  await announce(context, { type: "invitation.changed", workspaceId: context.workspaceId });
}

export const invitationProcedures = {
  /** Open invites, pending and expired, newest first (owners and admins). */
  list: workspaceProcedure
    .route({ method: "GET", path: "/invitations", summary: "Open invites" })
    .output(z.array(Invitation))
    .handler(({ context }) => {
      leadsOnly(context, "see invites");
      return loadInvitations(context, eq(invitation.status, "pending"));
    }),

  /**
   * Invites someone by email (owners and admins): `admin` or `staff`, or `client` with the
   * `companyId` they will see the portal for. Emails a link that works for seven days. A pending
   * invite to the same address is replaced. Someone who was removed comes back on accepting.
   */
  create: workspaceProcedure
    .route({ method: "POST", path: "/invitations", summary: "Invite someone" })
    .input(
      z.object({
        email: z.email().max(254),
        role: InviteRole,
        companyId: z.uuid().optional(),
      }),
    )
    .output(Invitation)
    .handler(async ({ input, context }) => {
      leadsOnly(context, "invite people");
      const email = normalise(input.email);
      if ((input.role === "client") !== (input.companyId !== undefined)) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            input.role === "client"
              ? "Say which company a client is with."
              : "Only clients belong to a company.",
        });
      }
      let companyName: string | null = null;
      if (input.companyId) {
        const companyId = input.companyId;
        const [found] = await context.inWorkspace((tx) =>
          tx.select({ name: company.name }).from(company).where(eq(company.id, companyId)),
        );
        if (!found) {
          throw new ORPCError("BAD_REQUEST", { message: "No such company in this workspace." });
        }
        companyName = found.name;
      }
      const [member] = await context.database.db
        .select({ id: membership.id })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(
          and(
            eq(membership.workspaceId, context.workspaceId),
            eq(sql`lower(${user.email})`, email),
            activeMember,
          ),
        );
      if (member) {
        throw new ORPCError("CONFLICT", { message: "They are already a member here." });
      }
      await allowInviteEmail(context, email);
      const id = await context.database.db.transaction(async (tx) => {
        // One open invite per address: a new one replaces it, with the new role.
        await tx
          .update(invitation)
          .set({ status: "canceled", tokenHash: null })
          .where(
            and(
              eq(invitation.workspaceId, context.workspaceId),
              eq(sql`lower(${invitation.email})`, email),
              eq(invitation.status, "pending"),
            ),
          );
        const [row] = await tx
          .insert(invitation)
          .values({
            workspaceId: context.workspaceId,
            email,
            role: input.role,
            companyId: input.companyId ?? null,
            status: "pending",
            inviterId: context.user.id,
            invitedById: context.membership.id,
            expiresAt: new Date(Date.now() + INVITE_LIFETIME_MS),
          })
          .returning({ id: invitation.id });
        return row.id;
      });
      try {
        await sendLink(context, { id, email, role: input.role, companyName });
      } catch (error) {
        await context.database.db
          .update(invitation)
          .set({ status: "canceled", tokenHash: null })
          .where(eq(invitation.id, id));
        console.error("Invitations: could not send", error);
        throw new ORPCError("BAD_GATEWAY", {
          message: "The invite email could not be sent. Check the instance's mail settings.",
        });
      }
      await announceInvites(context);
      return oneInvitation(context, id);
    }),

  /** Sends a pending or expired invite again, with a new link and a new week (owners and admins). */
  resend: workspaceProcedure
    .route({ method: "POST", path: "/invitations/{id}/resend", summary: "Resend an invite" })
    .input(z.object({ id: z.uuid() }))
    .output(Invitation)
    .handler(async ({ input, context }) => {
      leadsOnly(context, "resend invites");
      const found = await oneInvitation(context, input.id);
      if (found.state !== "pending" && found.state !== "expired") {
        throw new ORPCError("CONFLICT", { message: "This invite was already used or cancelled." });
      }
      await allowInviteEmail(context, normalise(found.email));
      try {
        await sendLink(context, {
          id: found.id,
          email: found.email,
          role: found.role,
          companyName: found.company?.name ?? null,
        });
      } catch (error) {
        console.error("Invitations: could not resend", error);
        throw new ORPCError("BAD_GATEWAY", {
          message: "The invite email could not be sent. Check the instance's mail settings.",
        });
      }
      await announceInvites(context);
      return oneInvitation(context, input.id);
    }),

  /** Cancels an invite: its link stops working (owners and admins). */
  cancel: workspaceProcedure
    .route({ method: "DELETE", path: "/invitations/{id}", summary: "Cancel an invite" })
    .input(z.object({ id: z.uuid() }))
    .output(Invitation)
    .handler(async ({ input, context }) => {
      leadsOnly(context, "cancel invites");
      const found = await oneInvitation(context, input.id);
      if (found.state === "accepted") {
        throw new ORPCError("CONFLICT", { message: "This invite was already accepted." });
      }
      await context.database.db
        .update(invitation)
        .set({ status: "canceled", tokenHash: null })
        .where(and(eq(invitation.id, input.id), eq(invitation.status, "pending")));
      await announceInvites(context);
      return oneInvitation(context, input.id);
    }),
};

/**
 * Everyone who has been a member, with email addresses, for owners and admins: clients with their
 * company, and removed members, who can be invited again. It is for running the workspace's
 * people, not for hiding addresses: staff may see members' email addresses too (Better Auth's
 * `/organization/list-members` gives them), and only client members never see the agency's.
 */
export const listPeople = workspaceProcedure
  .route({ method: "GET", path: "/people", summary: "Every member, with clients and removed ones" })
  .output(z.array(MemberRow))
  .handler(async ({ context }) => {
    leadsOnly(context, "see everyone who has been a member");
    const rows = await context.database.db
      .select({
        id: membership.id,
        role: membership.role,
        companyId: membership.companyId,
        joinedAt: membership.createdAt,
        removedAt: membership.removedAt,
        name: user.name,
        email: user.email,
      })
      .from(membership)
      .innerJoin(user, eq(user.id, membership.userId))
      .where(eq(membership.workspaceId, context.workspaceId))
      .orderBy(sql`${membership.removedAt} is not null`, asc(membership.createdAt));
    const companies = await context.inWorkspace((tx) =>
      tx.select({ id: company.id, name: company.name }).from(company),
    );
    const companyById = new Map(companies.map((one) => [one.id, one]));
    return rows.map(({ companyId, name, email, ...row }) => ({
      ...row,
      name: displayName(name, email),
      email,
      company: companyId ? (companyById.get(companyId) ?? null) : null,
    }));
  });
