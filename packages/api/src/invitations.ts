// Invites (CONTEXT.md, Invite) and the people of a workspace as those who run it see them.
//
// - people.invite.staff invites team members, people.invite.client client members, who belong to
//   one company. An invite gives one or more roles of its kind; without roles.manage, only roles
//   whose permissions the inviter holds themselves, so nobody hands out more than they have.
// - The email carries a link with a secret token; the row keeps only its hash. Following the link
//   and accepting (Better Auth, `/api/auth/invitation/accept`, packages/auth) signs the person in
//   and makes their membership.
// - Inviting someone who was removed brings their own membership back when they accept, with the
//   invite's roles, so everything they did keeps their name (ADR 0002).
// - Resending makes a new link and a new week; the old link stops working. Cancelling ends it.
//
// Invitations and memberships are Better Auth's tables, so they are read and written as
// basewyse_server (docs/database-roles.md); companies are checked under row-level security.
import {
  acceptInviteForAddress,
  INVITE_LIFETIME_MS,
  inviteState,
  newInviteToken,
  pendingInvitesForAddress,
} from "@basewyse/auth";
import type { Transaction } from "@basewyse/db";
import { can as allows, isPermission } from "@basewyse/db/permissions";
import {
  company,
  invitation,
  membership,
  membershipRole,
  role,
  user,
  workspace,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { selectContact } from "./contacts.ts";
import type { ApiContext } from "./context.ts";
import {
  activeMember,
  authed,
  can,
  requireAny,
  requirePermission,
  teamProcedure,
} from "./procedures.ts";
import { ProgrammeIds, validateProgrammeIds } from "./programmes.ts";
import type { Caller } from "./work.ts";
import { announce, CompanyRef, displayName, Person } from "./work.ts";

/** A role as lists of people show it. */
export const RoleRef = z.object({ id: z.uuid(), name: z.string() });

export const Invitation = z.object({
  id: z.uuid(),
  email: z.string(),
  /** An invite for a client member of `company`. */
  client: z.boolean(),
  /** The roles accepting gives. */
  roles: z.array(RoleRef),
  /** For a client: the company they will see the portal for. */
  company: CompanyRef.nullable(),
  /** Null gives company-wide access. An array limits access to those programmes. */
  programmeIds: ProgrammeIds,
  state: z.enum(["pending", "accepted", "canceled", "expired"]),
  invitedBy: Person.nullable(),
  /** Accepting brings back a member who was removed, with their history. */
  returning: z.boolean(),
  sentAt: z.date().nullable(),
  expiresAt: z.date(),
  createdAt: z.date(),
});
export type Invitation = z.infer<typeof Invitation>;

/** A member as the People screen shows them: with email, roles, company and removal. */
const MemberRow = Person.extend({
  email: z.string(),
  /** The owner flag: every permission. */
  owner: z.boolean(),
  /** A client member, of `company`. */
  client: z.boolean(),
  roles: z.array(RoleRef),
  company: CompanyRef.nullable(),
  joinedAt: z.date(),
  /** Set once removed. Invite them again to bring them back. */
  removedAt: z.date().nullable(),
});

type Context = ApiContext &
  Caller & {
    user: { id: string; email: string };
    membership: { id: string; client: boolean; name: string };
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
      client: invitation.client,
      roleIds: invitation.roleIds,
      status: invitation.status,
      companyId: invitation.companyId,
      programmeIds: invitation.programmeIds,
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
  const roleIds = [...new Set(rows.flatMap((row) => row.roleIds))];
  const roleRows =
    roleIds.length === 0
      ? []
      : await context.database.db
          .select({ id: role.id, name: role.name })
          .from(role)
          .where(and(eq(role.workspaceId, context.workspaceId), inArray(role.id, roleIds)));
  const roleById = new Map(roleRows.map((one) => [one.id, one]));
  return rows.map((row): Invitation => ({
    id: row.id,
    email: row.email,
    client: row.client,
    roles: row.roleIds.flatMap((id) => {
      const found = roleById.get(id);
      return found ? [found] : [];
    }),
    company: row.companyId ? (companyById.get(row.companyId) ?? null) : null,
    programmeIds: row.programmeIds,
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
  row: { id: string; email: string; roles: Array<string>; companyName: string | null },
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
      roles: row.roles,
      companyName: row.companyName,
      expiresAt,
    });
  });
}

/** Tells the sockets of the people who invite that the invites changed. */
async function announceInvites(context: Context) {
  await announce(context, { type: "invitation.changed", workspaceId: context.workspaceId });
}

/** The permission an invite of this kind needs. */
const invitePermission = (client: boolean) =>
  client ? ("people.invite.client" as const) : ("people.invite.staff" as const);

/** The kinds of invite the caller may send, as a condition on `invitation`. */
function invitesFor(context: Context) {
  const staff = can(context, "people.invite.staff");
  const clients = can(context, "people.invite.client");
  return staff && clients ? undefined : eq(invitation.client, clients);
}

/**
 * Checks the roles an invite gives: all in this workspace, all of one kind (that kind is the
 * invite's), and without roles.manage none holding a permission the inviter lacks.
 */
async function checkInviteRoles(context: Context, roleIds: ReadonlyArray<string>) {
  const rows = await context.database.db
    .select({ id: role.id, name: role.name, client: role.client, permissions: role.permissions })
    .from(role)
    .where(and(eq(role.workspaceId, context.workspaceId), inArray(role.id, [...roleIds])));
  if (rows.length !== new Set(roleIds).size) {
    throw new ORPCError("BAD_REQUEST", { message: "No such role in this workspace." });
  }
  const client = rows[0]?.client ?? false;
  if (rows.some((one) => one.client !== client)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Give either client roles or team roles, not both.",
    });
  }
  requirePermission(context, invitePermission(client));
  if (!client && !can(context, "roles.manage")) {
    const beyond = rows.find((one) =>
      one.permissions.some(
        (permission) => isPermission(permission) && !allows(context.access, permission),
      ),
    );
    if (beyond) {
      throw new ORPCError("FORBIDDEN", {
        message: `${beyond.name} can do things you cannot, so someone with roles.manage has to give it.`,
        data: { permission: "roles.manage" },
      });
    }
  }
  return { client, names: rows.map((one) => one.name) };
}

export const invitationProcedures = {
  /** Invitations for the signed-in user's verified address, independent of their memberships. */
  pending: authed
    .route({ method: "GET", path: "/invitations/pending", summary: "Invites addressed to you" })
    .output(
      z.array(
        z.object({
          id: z.uuid(),
          client: z.boolean(),
          roles: z.array(z.string()),
          company: z.string().nullable(),
          workspace: z.object({
            name: z.string(),
            logo: z.string().nullable(),
            accentColor: z.string().nullable(),
          }),
        }),
      ),
    )
    .handler(({ context }) =>
      context.user.emailVerified
        ? pendingInvitesForAddress(context.database.db, context.user.email)
        : [],
    ),

  /** Accepts an invitation addressed to the current user and activates its workspace. */
  accept: authed
    .route({ method: "POST", path: "/invitations/{id}/accept", summary: "Accept your invite" })
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ workspaceId: z.uuid(), client: z.boolean() }))
    .handler(async ({ input, context }) => {
      if (!context.user.emailVerified) {
        throw new ORPCError("FORBIDDEN", {
          message: "Verify your email address to accept an invite.",
        });
      }
      const accepted = await acceptInviteForAddress(context.database.db, input.id, context.user);
      if (accepted.state !== "accepted") {
        throw new ORPCError("NOT_FOUND", { message: "This invite is no longer available." });
      }
      const { workspaceId, client, membershipId } = accepted;
      if (!accepted.replayed) {
        await announce(context, { type: "member.joined", workspaceId, membershipId });
      }
      await context.auth.api.setActiveOrganization({
        body: { organizationId: workspaceId },
        headers: context.headers,
      });
      return { workspaceId, client };
    }),

  /** Open invites, pending and expired, newest first: the kinds the caller may send. */
  list: teamProcedure
    .route({ method: "GET", path: "/invitations", summary: "Open invites" })
    .output(z.array(Invitation))
    .handler(({ context }) => {
      requireAny(context, ["people.invite.staff", "people.invite.client"]);
      return loadInvitations(context, and(eq(invitation.status, "pending"), invitesFor(context)));
    }),

  /**
   * Invites someone by email with one or more roles (`roleIds`): team roles need
   * people.invite.staff, client roles people.invite.client and the `companyId` they will see the
   * portal for. Emails a link that works for seven days. A pending invite to the same address is
   * replaced. Someone who was removed comes back on accepting.
   */
  create: teamProcedure
    .route({ method: "POST", path: "/invitations", summary: "Invite someone" })
    .input(
      z
        .object({
          email: z.email().max(254).optional(),
          contactId: z.uuid().optional(),
          roleIds: z.array(z.uuid()).min(1).max(20),
          companyId: z.uuid().optional(),
          programmeIds: ProgrammeIds.optional(),
        })
        .refine((input) => input.email !== undefined || input.contactId !== undefined, {
          message: "Give an email address or select a contact.",
        }),
    )
    .output(Invitation)
    .handler(async ({ input, context }) => {
      const { client, names } = await checkInviteRoles(context, input.roleIds);
      const contactId = input.contactId;
      if (contactId && !client) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Contacts can be invited to the client portal.",
        });
      }
      if (contactId) {
        requirePermission(context, "contact.view.all");
      }
      const selected = contactId
        ? await context.inWorkspace((tx) => selectContact(tx, contactId, input.companyId))
        : null;
      const companyId = selected?.companyId ?? input.companyId;
      const requestedProgrammes = input.programmeIds ?? null;
      const address = selected ? selected.email : input.email;
      if (!address) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Give this contact an email address before inviting them.",
        });
      }
      const email = normalise(address);
      if (client !== (companyId !== undefined)) {
        throw new ORPCError("BAD_REQUEST", {
          message: client
            ? "Say which company a client is with."
            : "Only clients belong to a company.",
        });
      }
      if (!client && requestedProgrammes !== null) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Only client invites have programme access.",
        });
      }
      const { companyName, programmeIds } = companyId
        ? await context.inWorkspace(async (tx) => {
            const [found] = await tx
              .select({ name: company.name })
              .from(company)
              .where(eq(company.id, companyId));
            if (!found) {
              throw new ORPCError("BAD_REQUEST", { message: "No such company in this workspace." });
            }
            return {
              companyName: found.name,
              programmeIds: await validateProgrammeIds(tx, companyId, requestedProgrammes),
            };
          })
        : { companyName: null, programmeIds: null };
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
        // One open invite per address: a new one replaces it, with the new roles.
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
            role: client ? "client" : "member",
            client,
            roleIds: [...new Set(input.roleIds)],
            companyId: companyId ?? null,
            programmeIds,
            status: "pending",
            inviterId: context.user.id,
            invitedById: context.membership.id,
            expiresAt: new Date(Date.now() + INVITE_LIFETIME_MS),
          })
          .returning({ id: invitation.id });
        return row.id;
      });
      try {
        await sendLink(context, { id, email, roles: names, companyName });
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

  /** Sends a pending or expired invite again, with a new link and a new week. */
  resend: teamProcedure
    .route({ method: "POST", path: "/invitations/{id}/resend", summary: "Resend an invite" })
    .input(z.object({ id: z.uuid() }))
    .output(Invitation)
    .handler(async ({ input, context }) => {
      const found = await oneInvitation(context, input.id);
      requirePermission(context, invitePermission(found.client));
      if (found.state !== "pending" && found.state !== "expired") {
        throw new ORPCError("CONFLICT", { message: "This invite was already used or cancelled." });
      }
      await allowInviteEmail(context, normalise(found.email));
      try {
        await sendLink(context, {
          id: found.id,
          email: found.email,
          roles: found.roles.map((one) => one.name),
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

  /** Cancels an invite: its link stops working. */
  cancel: teamProcedure
    .route({ method: "DELETE", path: "/invitations/{id}", summary: "Cancel an invite" })
    .input(z.object({ id: z.uuid() }))
    .output(Invitation)
    .handler(async ({ input, context }) => {
      const found = await oneInvitation(context, input.id);
      requirePermission(context, invitePermission(found.client));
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
 * Everyone who has been a member, with email addresses and roles, for people.view: clients with
 * their company, and removed members, who can be invited again. It is for running the workspace's
 * people, not for hiding addresses: any team member may see members' email addresses (Better
 * Auth's `/organization/list-members` gives them), and only client members never see the agency's.
 */
export const listPeople = teamProcedure
  .route({ method: "GET", path: "/people", summary: "Every member, with clients and removed ones" })
  .output(z.array(MemberRow))
  .handler(async ({ context }) => {
    requirePermission(context, "people.view");
    const rows = await context.database.db
      .select({
        id: membership.id,
        owner: membership.owner,
        client: membership.client,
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
    const held = await context.database.db
      .select({ membershipId: membershipRole.membershipId, id: role.id, name: role.name })
      .from(membershipRole)
      .innerJoin(role, eq(role.id, membershipRole.roleId))
      .where(eq(membershipRole.workspaceId, context.workspaceId))
      .orderBy(asc(role.client), asc(role.createdAt));
    const rolesOf = new Map<string, Array<{ id: string; name: string }>>();
    for (const one of held) {
      rolesOf.set(one.membershipId, [
        ...(rolesOf.get(one.membershipId) ?? []),
        { id: one.id, name: one.name },
      ]);
    }
    return rows.map(({ companyId, name, email, ...row }) => ({
      ...row,
      roles: rolesOf.get(row.id) ?? [],
      name: displayName(name, email),
      email,
      company: companyId ? (companyById.get(companyId) ?? null) : null,
    }));
  });
