// Invites (CONTEXT.md, Invite): sending, accepting through ordinary sign-in or the emailed link,
// resending, cancelling, and bringing a removed member back with their history (ADR 0002).
import { invitation, membership, task } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vite-plus/test";

import {
  agency,
  auth,
  clientFor,
  closeAll,
  database,
  errorCode,
  events,
  invites,
  newSession,
  presetIds,
  roleNames,
} from "./harness.ts";

afterAll(closeAll);

const address = (label: string) => `${label}-${crypto.randomUUID().slice(0, 8)}@example.com`;

/** The token in the newest invite emailed to `email`. */
function tokenFor(email: string) {
  const mail = invites.findLast((one) => one.email === email);
  if (!mail) {
    throw new Error(`No invite was emailed to ${email}`);
  }
  return mail.token;
}

/** The status a Better Auth call failed with, or "no error". */
async function statusOf(promise: Promise<unknown>) {
  try {
    await promise;
    return "no error";
  } catch (error) {
    return typeof error === "object" && error !== null && "status" in error
      ? String(error.status)
      : String(error);
  }
}

/** Accepts an invite as its link's page does, and an API client signed in by it. */
async function accept(token: string) {
  const accepted = await auth.api.acceptInvite({ body: { token }, headers: new Headers() });
  return {
    ...accepted,
    api: clientFor(new Headers({ authorization: `Bearer ${accepted.token}` })),
  };
}

describe("invites", () => {
  it("emails a link that signs a new person in as a client of their company", async () => {
    const { owner, ws } = await agency("Studio");
    const oro = await owner.company.create({ name: "Oro Coffee" });
    const email = address("mia");
    const sent = await owner.invitation.create({
      email: email.toUpperCase(),
      roleIds: await presetIds(owner, "client"),
      companyId: oro.id,
    });
    expect(sent).toMatchObject({
      email,
      client: true,
      roles: [expect.objectContaining({ name: "Client contributor" })],
      company: { id: oro.id, name: "Oro Coffee" },
      state: "pending",
      returning: false,
    });
    const mail = invites.findLast((one) => one.email === email)!;
    expect(mail).toMatchObject({
      workspaceName: "Studio",
      roles: ["Client contributor"],
      companyName: "Oro Coffee",
    });
    expect(await owner.invitation.list()).toEqual([expect.objectContaining({ id: sent.id })]);

    // Only a hash of the link's token is stored.
    const [row] = await database.db.select().from(invitation).where(eq(invitation.id, sent.id));
    expect(row.tokenHash).not.toContain(mail.token);
    expect(JSON.stringify(row)).not.toContain(mail.token);

    const preview = await auth.api.previewInvite({ query: { token: mail.token } });
    expect(preview).toMatchObject({
      email,
      client: true,
      roles: ["Client contributor"],
      state: "pending",
      company: "Oro Coffee",
      workspace: { name: "Studio" },
    });

    const mia = await accept(mail.token);
    expect(mia).toMatchObject({ workspaceId: ws.id, client: true });
    expect(await mia.api.me()).toMatchObject({
      user: { email },
      activeWorkspaceId: ws.id,
      membership: {
        client: true,
        owner: false,
        companyId: oro.id,
        roles: [expect.objectContaining({ name: "Client contributor" })],
        permissions: expect.arrayContaining(["portal.channel", "portal.projects"]),
      },
    });
    expect((await mia.api.portal.home()).company).toEqual({ id: oro.id, name: "Oro Coffee" });
    const [made] = await database.db
      .select({ client: membership.client, companyId: membership.companyId })
      .from(membership)
      .where(eq(membership.userId, (await mia.api.me()).user.id));
    expect(made).toEqual({ client: true, companyId: oro.id });
    expect(await owner.invitation.list()).toEqual([]);

    // The link works once.
    expect(await statusOf(accept(mail.token))).toBe("NOT_FOUND");
  });

  it("invites teammates with roles, and signs in someone who already has a user", async () => {
    const { owner, ws } = await agency();
    const other = await agency("Elsewhere");
    const lee = await other.join("lee", "staff");
    await owner.invitation.create({ email: lee.email, roleIds: await presetIds(owner, "admin") });
    const accepted = await accept(tokenFor(lee.email));
    expect(accepted.client).toBe(false);
    expect(await roleNames(accepted.api)).toEqual(["CFO", "COO"]);
    expect((await accepted.api.workspace.list()).map((one) => one.id).toSorted()).toEqual(
      [ws.id, other.ws.id].toSorted(),
    );
    expect(await errorCode(accepted.api.invitation.list())).toBe("no error");
  });

  it("refuses what an invite cannot be", async () => {
    const { owner, join } = await agency();
    const oro = await owner.company.create({ name: "Oro" });
    const staff = await join("staff", "staff");
    const client = await join("client", "client", oro.id);
    const email = address("x");
    expect(
      await errorCode(
        owner.invitation.create({ email, roleIds: await presetIds(owner, "client") }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.invitation.create({
          email,
          roleIds: await presetIds(owner, "staff"),
          companyId: oro.id,
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.invitation.create({
          email,
          roleIds: await presetIds(owner, "client"),
          companyId: crypto.randomUUID(),
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.invitation.create({ email: staff.email, roleIds: await presetIds(owner, "admin") }),
      ),
    ).toBe("CONFLICT");
    for (const who of [staff, client]) {
      expect(
        await errorCode(
          who.api.invitation.create({ email, roleIds: await presetIds(owner, "staff") }),
        ),
      ).toBe("FORBIDDEN");
      expect(await errorCode(who.api.invitation.list())).toBe("FORBIDDEN");
    }
  });

  it("resends with a new link, so the old one stops working, and cancels", async () => {
    const { owner } = await agency();
    const email = address("ana");
    const sent = await owner.invitation.create({ email, roleIds: await presetIds(owner, "staff") });
    const first = tokenFor(email);
    const from = events.length;
    await owner.invitation.resend({ id: sent.id });
    expect(events.slice(from)).toContainEqual(
      expect.objectContaining({ type: "invitation.changed" }),
    );
    const second = tokenFor(email);
    expect(second).not.toBe(first);
    expect(await statusOf(accept(first))).toBe("NOT_FOUND");

    await owner.invitation.cancel({ id: sent.id });
    expect(await statusOf(accept(second))).toBe("NOT_FOUND");
    expect(await owner.invitation.list()).toEqual([]);
    expect(await errorCode(owner.invitation.resend({ id: sent.id }))).toBe("CONFLICT");
  });

  it("replaces a pending invite to the same address", async () => {
    const { owner } = await agency();
    const email = address("dup");
    const one = await owner.invitation.create({ email, roleIds: await presetIds(owner, "staff") });
    const oldToken = tokenFor(email);
    const two = await owner.invitation.create({ email, roleIds: await presetIds(owner, "admin") });
    expect((await owner.invitation.list()).map((row) => row.id)).toEqual([two.id]);
    expect(two.id).not.toBe(one.id);
    expect(await statusOf(accept(oldToken))).toBe("NOT_FOUND");
    expect(await roleNames((await accept(tokenFor(email))).api)).toEqual(["CFO", "COO"]);
  });

  it("refuses an expired link", async () => {
    const { owner } = await agency();
    const email = address("late");
    const sent = await owner.invitation.create({ email, roleIds: await presetIds(owner, "staff") });
    await database.db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitation.id, sent.id));
    expect((await owner.invitation.list())[0].state).toBe("expired");
    expect(await statusOf(accept(tokenFor(email)))).toBe("CONFLICT");
    // Resending gives it a new week.
    await owner.invitation.resend({ id: sent.id });
    expect(await roleNames((await accept(tokenFor(email))).api)).toEqual([
      "Developer",
      "Sales rep",
    ]);
  });

  it("emails one address only a few invites an hour, whoever sends them", async () => {
    const email = address("target");
    const first = await agency();
    const sent = await first.owner.invitation.create({
      email,
      roleIds: await presetIds(first.owner, "staff"),
    });
    for (let i = 0; i < 3; i++) {
      await first.owner.invitation.resend({ id: sent.id });
    }
    const second = await agency();
    await second.owner.invitation.create({
      email,
      roleIds: await presetIds(second.owner, "staff"),
    });
    expect(await errorCode(first.owner.invitation.resend({ id: sent.id }))).toBe(
      "TOO_MANY_REQUESTS",
    );
    expect(
      await errorCode(
        second.owner.invitation.create({ email, roleIds: await presetIds(second.owner, "admin") }),
      ),
    ).toBe("TOO_MANY_REQUESTS");
    expect(invites.filter((one) => one.email === email)).toHaveLength(5);
  });

  it("sends only so many invites from one workspace in an hour", async () => {
    const { owner } = await agency();
    const codes: Array<string> = [];
    for (let i = 0; i < 51; i++) {
      codes.push(
        await errorCode(
          owner.invitation.create({
            email: address("many"),
            roleIds: await presetIds(owner, "staff"),
          }),
        ),
      );
    }
    expect(codes.filter((code) => code === "no error")).toHaveLength(50);
    expect(codes.at(-1)).toBe("TOO_MANY_REQUESTS");
  });
});

describe("invites after ordinary sign-in", () => {
  it("offers a matching client invitation before setup and grants access only on acceptance", async () => {
    const { owner, ws } = await agency("Oro Studio");
    const company = await owner.company.create({ name: "Oro Coffee" });
    const session = await newSession("client");
    const api = clientFor(session.headers);
    const sent = await owner.invitation.create({
      email: session.user.email.toUpperCase(),
      roleIds: await presetIds(owner, "client"),
      companyId: company.id,
    });

    expect(await api.invitation.pending()).toEqual([
      {
        id: sent.id,
        client: true,
        roles: ["Client contributor"],
        company: company.name,
        workspace: { name: ws.name, logo: null, accentColor: null },
      },
    ]);
    expect(await api.workspace.list()).toEqual([]);
    expect((await api.me()).activeWorkspaceId).toBeNull();
    expect(await errorCode(api.portal.home())).toBe("PRECONDITION_FAILED");

    expect(await api.invitation.accept({ id: sent.id })).toEqual({
      workspaceId: ws.id,
      client: true,
    });
    expect(await api.me()).toMatchObject({
      user: { id: session.user.id },
      activeWorkspaceId: ws.id,
      membership: { client: true, companyId: company.id },
    });
    expect((await api.portal.home()).company).toEqual({ id: company.id, name: company.name });
    expect(await errorCode(api.inbox.list())).toBe("FORBIDDEN");
    expect(await api.invitation.pending()).toEqual([]);
    expect(await statusOf(accept(tokenFor(session.user.email)))).toBe("NOT_FOUND");
  });

  it("never discloses another address's invitations or trusts an unverified account", async () => {
    const { owner } = await agency();
    const recipient = await newSession("recipient");
    const stranger = clientFor((await newSession("stranger")).headers);
    const unverifiedEmail = address("unverified");
    const ctx = await auth.$context;
    const unverifiedUser = await ctx.internalAdapter.createUser(
      { email: unverifiedEmail, name: "Unverified", emailVerified: false },
      { method: "magic-link" },
    );
    const { token } = await ctx.internalAdapter.createSession(unverifiedUser.id);
    const unverified = clientFor(new Headers({ authorization: `Bearer ${token}` }));
    const roleIds = await presetIds(owner, "staff");
    const sent = await owner.invitation.create({ email: recipient.user.email, roleIds });
    const unverifiedInvite = await owner.invitation.create({ email: unverifiedEmail, roleIds });
    const anonymous = clientFor(new Headers());

    expect(await errorCode(anonymous.invitation.pending())).toBe("UNAUTHORIZED");
    expect(await errorCode(anonymous.invitation.accept({ id: sent.id }))).toBe("UNAUTHORIZED");
    expect(await stranger.invitation.pending()).toEqual([]);
    expect(await errorCode(stranger.invitation.accept({ id: sent.id }))).toBe("NOT_FOUND");
    expect(await unverified.invitation.pending()).toEqual([]);
    expect(await errorCode(unverified.invitation.accept({ id: unverifiedInvite.id }))).toBe(
      "FORBIDDEN",
    );

    const eligible = clientFor(recipient.headers);
    expect((await eligible.invitation.pending()).map((one) => one.id)).toEqual([sent.id]);
  });

  it("rechecks expiration, cancellation, and the sender's access when accepting an offer", async () => {
    const canceled = await agency("Canceled invitation");
    const expired = await agency("Expired invitation");
    const demoted = await agency("Demoted sender");
    const removed = await agency("Removed sender");
    const demotedSender = await demoted.join("sender", "admin");
    const removedSender = await removed.join("sender", "admin");
    const { user, headers } = await newSession("recipient");
    const api = clientFor(headers);
    const send = async (sender: typeof api) =>
      sender.invitation.create({ email: user.email, roleIds: await presetIds(sender, "admin") });

    const canceledInvite = await send(canceled.owner);
    const expiredInvite = await send(expired.owner);
    const demotedInvite = await send(demotedSender.api);
    const removedInvite = await send(removedSender.api);
    const ids = [canceledInvite.id, expiredInvite.id, demotedInvite.id, removedInvite.id];
    expect((await api.invitation.pending()).map((one) => one.id).toSorted()).toEqual(
      ids.toSorted(),
    );

    await canceled.owner.invitation.cancel({ id: canceledInvite.id });
    await database.db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitation.id, expiredInvite.id));
    await demoted.owner.member.setRoles({
      id: demotedSender.id,
      roleIds: await presetIds(demoted.owner, "staff"),
    });
    await removed.owner.member.remove({ id: removedSender.id });

    expect(await api.invitation.pending()).toEqual([]);
    for (const id of ids) {
      expect(await errorCode(api.invitation.accept({ id }))).toBe("NOT_FOUND");
    }
    expect(await api.workspace.list()).toEqual([]);
  });

  it("offers multiple invitations alongside an existing membership and accepts only the choice", async () => {
    const current = await agency("Current workspace");
    const team = await agency("New team");
    const portal = await agency("New portal");
    const person = await current.join("team-member", "staff");
    const company = await portal.owner.company.create({ name: "Oro Coffee" });
    const teamInvite = await team.owner.invitation.create({
      email: person.email,
      roleIds: await presetIds(team.owner, "staff"),
    });
    const portalInvite = await portal.owner.invitation.create({
      email: person.email,
      roleIds: await presetIds(portal.owner, "client"),
      companyId: company.id,
    });

    expect((await person.api.invitation.pending()).map((one) => one.id).toSorted()).toEqual(
      [teamInvite.id, portalInvite.id].toSorted(),
    );
    expect((await person.api.me()).activeWorkspaceId).toBe(current.ws.id);
    expect((await person.api.workspace.list()).map((one) => one.id)).toEqual([current.ws.id]);

    expect(await person.api.invitation.accept({ id: teamInvite.id })).toEqual({
      workspaceId: team.ws.id,
      client: false,
    });
    expect((await person.api.me()).activeWorkspaceId).toBe(team.ws.id);
    expect(await errorCode(person.api.inbox.list())).toBe("no error");
    expect(await errorCode(person.api.portal.home())).toBe("FORBIDDEN");
    expect((await person.api.workspace.list()).map((one) => one.id).toSorted()).toEqual(
      [current.ws.id, team.ws.id].toSorted(),
    );
    expect((await person.api.invitation.pending()).map((one) => one.id)).toEqual([portalInvite.id]);
  });

  it("retries activation after an interrupted acceptance only for the recipient's active membership", async () => {
    const current = await agency("Current workspace");
    const invited = await agency("Inviting workspace");
    const person = await current.join("recipient", "staff");
    const other = await current.join("other", "staff");
    const sent = await invited.owner.invitation.create({
      email: person.email,
      roleIds: await presetIds(invited.owner, "staff"),
    });
    const inviteToken = tokenFor(person.email);
    const before = events.length;

    const interrupted = new Error("Workspace activation was interrupted");
    const activate = vi.spyOn(auth.api, "setActiveOrganization").mockRejectedValueOnce(interrupted);
    try {
      await expect(person.api.invitation.accept({ id: sent.id })).rejects.toThrow(interrupted);
    } finally {
      activate.mockRestore();
    }

    expect(await person.api.invitation.pending()).toEqual([]);
    expect((await person.api.me()).activeWorkspaceId).toBe(current.ws.id);
    expect(await statusOf(accept(inviteToken))).toBe("NOT_FOUND");
    expect(await errorCode(other.api.invitation.accept({ id: sent.id }))).toBe("NOT_FOUND");
    expect((await other.api.me()).activeWorkspaceId).toBe(current.ws.id);

    const accepted = { workspaceId: invited.ws.id, client: false };
    expect(await person.api.invitation.accept({ id: sent.id })).toEqual(accepted);
    expect((await person.api.me()).activeWorkspaceId).toBe(invited.ws.id);
    const { membershipId } = await person.api.inbox.list();
    expect(await person.api.invitation.accept({ id: sent.id })).toEqual(accepted);
    expect(events.slice(before).filter((event) => event.type === "member.joined")).toEqual([
      { type: "member.joined", workspaceId: invited.ws.id, membershipId },
    ]);

    await person.api.workspace.setActive({ workspaceId: current.ws.id });
    await invited.owner.member.remove({ id: membershipId });
    expect(await errorCode(person.api.invitation.accept({ id: sent.id }))).toBe("NOT_FOUND");
    expect((await person.api.me()).activeWorkspaceId).toBe(current.ws.id);
    expect((await person.api.workspace.list()).map((workspace) => workspace.id)).toEqual([
      current.ws.id,
    ]);
  });

  it("rejects an acceptance retry past the invitation's expiry", async () => {
    const { owner, ws } = await agency();
    const { user, headers } = await newSession("recipient");
    const api = clientFor(headers);
    const sent = await owner.invitation.create({
      email: user.email,
      roleIds: await presetIds(owner, "staff"),
    });
    expect(await api.invitation.accept({ id: sent.id })).toEqual({
      workspaceId: ws.id,
      client: false,
    });
    await database.db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitation.id, sent.id));

    expect(await errorCode(api.invitation.accept({ id: sent.id }))).toBe("NOT_FOUND");
    expect((await api.me()).activeWorkspaceId).toBe(ws.id);
  });

  it("allows a new owner with no invitations to set up their workspace", async () => {
    const { headers } = await newSession("first-owner");
    const api = clientFor(headers);
    expect(await api.invitation.pending()).toEqual([]);
    expect(await api.workspace.list()).toEqual([]);

    const ws = await api.workspace.create({ name: "My agency" });
    expect(await api.me()).toMatchObject({
      activeWorkspaceId: ws.id,
      membership: { owner: true, client: false },
    });
  });
});

describe("bringing a removed member back", () => {
  it("reactivates their own membership, so what they did keeps their name", async () => {
    const { owner, join, ws } = await agency();
    const oro = await owner.company.create({ name: "Oro" });
    const sana = await join("sana", "staff");
    const made = await sana.api.task.create({ title: "Sana's task" });
    await owner.member.remove({ id: sana.id });
    expect(await errorCode(sana.api.myWork.list())).toBe("FORBIDDEN");

    const people = await owner.member.people();
    expect(people.find((one) => one.id === sana.id)).toMatchObject({
      email: sana.email,
      removedAt: expect.any(Date),
    });
    const again = await owner.invitation.create({
      email: sana.email,
      roleIds: await presetIds(owner, "client"),
      companyId: oro.id,
    });
    expect(again.returning).toBe(true);
    const back = await accept(tokenFor(sana.email));
    expect(back).toMatchObject({ workspaceId: ws.id, client: true });
    // The roles they had as a team member went with their removal; the invite's are theirs now.
    expect(await roleNames(back.api)).toEqual(["Client contributor"]);

    const rows = await database.db
      .select()
      .from(membership)
      .where(eq(membership.userId, (await back.api.me()).user.id));
    expect(rows.filter((one) => one.workspaceId === ws.id)).toEqual([
      expect.objectContaining({ id: sana.id, client: true, companyId: oro.id, removedAt: null }),
    ]);
    const [kept] = await database.db.select().from(task).where(eq(task.id, made.id));
    expect(kept.createdById).toBe(sana.id);
    expect((await back.api.portal.home()).company?.id).toBe(oro.id);
    // Their old session works again too: the membership is back.
    expect(await errorCode(sana.api.portal.home())).toBe("no error");
  });

  it("never through an invite they sent themselves before they were removed or demoted", async () => {
    const { owner, join } = await agency();
    const rogue = await join("rogue", "admin");
    const spare = address("spare");
    await rogue.api.invitation.create({
      email: spare,
      roleIds: await presetIds(rogue.api, "admin"),
    });
    const spareToken = tokenFor(spare);
    await owner.member.remove({ id: rogue.id });
    expect(await statusOf(accept(spareToken))).not.toBe("no error");
    expect(await owner.invitation.list()).toEqual([]);

    const demoted = await join("demoted", "admin");
    const other = address("other");
    await demoted.api.invitation.create({
      email: other,
      roleIds: await presetIds(demoted.api, "admin"),
    });
    await owner.member.setRoles({ id: demoted.id, roleIds: await presetIds(owner, "staff") });
    const preview = await auth.api.previewInvite({
      query: { token: tokenFor(other) },
      headers: new Headers(),
    });
    expect(preview.state).toBe("canceled");
    expect(await statusOf(accept(tokenFor(other)))).toBe("CONFLICT");
    // Sent again by someone who may invite, it works.
    const [pending] = await owner.invitation.list();
    await owner.invitation.resend({ id: pending.id });
    expect(await roleNames((await accept(tokenFor(other))).api)).toEqual(["CFO", "COO"]);
  });
});

describe("Better Auth's own workspace endpoints", () => {
  it("refuse its invitations and workspace changes to everyone", async () => {
    const { ws, ownerHeaders } = await agency();
    const calls = [
      () =>
        auth.api.createInvitation({
          body: { email: address("x"), role: "member", organizationId: ws.id },
          headers: ownerHeaders,
        }),
      () => auth.api.listInvitations({ query: { organizationId: ws.id }, headers: ownerHeaders }),
      () =>
        auth.api.updateOrganization({
          body: { data: { logo: "javascript:alert(1)" }, organizationId: ws.id },
          headers: ownerHeaders,
        }),
    ];
    for (const call of calls) {
      expect(await statusOf(call())).toBe("FORBIDDEN");
    }
  });

  it("refuse to delete a workspace, even to its owner", async () => {
    const { owner, ws, ownerHeaders } = await agency();
    expect(
      await statusOf(
        auth.api.deleteOrganization({ body: { organizationId: ws.id }, headers: ownerHeaders }),
      ),
    ).toBe("FORBIDDEN");
    expect((await owner.workspace.list()).map((one) => one.id)).toContain(ws.id);
  });

  it("leave a workspace out of a removed member's list", async () => {
    const { owner, ws, join } = await agency();
    const gone = await join("gone", "staff");
    await owner.member.remove({ id: gone.id });
    await gone.api.workspace.create({ name: "Gone's own" });
    const listed = await auth.api.listOrganizations({ headers: gone.headers });
    expect(listed.map((one) => one.name)).toEqual(["Gone's own"]);
    expect(listed.map((one) => one.id)).not.toContain(ws.id);
  });

  it("never list members' emails to a client, nor make anyone a client by a role change", async () => {
    const { owner, ws, ownerHeaders, join } = await agency();
    const oro = await owner.company.create({ name: "Oro" });
    const client = await join("client", "client", oro.id);
    const staff = await join("staff", "staff");
    for (const call of [
      () => auth.api.listMembers({ query: { organizationId: ws.id }, headers: client.headers }),
      () =>
        auth.api.getFullOrganization({ query: { organizationId: ws.id }, headers: client.headers }),
      () => auth.api.listMembers({ headers: client.headers }),
    ]) {
      expect(await statusOf(call())).toBe("FORBIDDEN");
    }
    // What concerns only themselves still works.
    expect(await statusOf(auth.api.getActiveMember({ headers: client.headers }))).toBe("no error");
    expect(await statusOf(auth.api.listOrganizations({ headers: client.headers }))).toBe(
      "no error",
    );
    // Staff still see the members, as the agency's own people.
    expect(await statusOf(auth.api.listMembers({ headers: staff.headers }))).toBe("no error");

    // Roles change only through the API (member.setRoles, member.setOwner).
    for (const body of [
      { memberId: staff.id, role: "client" as const, organizationId: ws.id },
      { memberId: client.id, role: "member" as const, organizationId: ws.id },
      { memberId: staff.id, role: "owner" as const, organizationId: ws.id },
    ]) {
      expect(await statusOf(auth.api.updateMemberRole({ body, headers: ownerHeaders }))).toBe(
        "FORBIDDEN",
      );
    }
  });

  it("hold names, pictures and logos to the API's own rules", async () => {
    const { ownerHeaders: headers } = await agency();
    for (const call of [
      () => auth.api.updateUser({ body: { name: "x".repeat(5000) }, headers }),
      () => auth.api.updateUser({ body: { image: "javascript:alert(1)" }, headers }),
      () =>
        auth.api.createOrganization({
          body: { name: "Logo", slug: `logo-${crypto.randomUUID()}`, logo: "data:text/html,x" },
          headers,
        }),
      () =>
        auth.api.createOrganization({
          body: { name: "y".repeat(5000), slug: `long-${crypto.randomUUID()}` },
          headers,
        }),
    ]) {
      expect(await statusOf(call())).toBe("BAD_REQUEST");
    }
    expect(await statusOf(auth.api.updateUser({ body: { name: "Sana" }, headers }))).toBe(
      "no error",
    );
  });

  it("check the workspace a slug names, not the caller's active one", async () => {
    const { owner, ws, join } = await agency();
    const oro = await owner.company.create({ name: "Oro" });
    const client = await join("client", "client", oro.id);
    const gone = await join("gone", "admin");
    await owner.member.remove({ id: gone.id });
    // Each makes a workspace of their own, which becomes their active one.
    await client.api.workspace.create({ name: "Client's own" });
    await gone.api.workspace.create({ name: "Gone's own" });
    for (const headers of [client.headers, gone.headers]) {
      for (const call of [
        () => auth.api.getFullOrganization({ query: { organizationSlug: ws.slug }, headers }),
        () => auth.api.listMembers({ query: { organizationSlug: ws.slug }, headers }),
        () =>
          auth.api.getFullOrganization({
            query: { organizationSlug: ws.slug, organizationId: ws.id },
            headers,
          }),
      ]) {
        expect(await statusOf(call())).toBe("FORBIDDEN");
      }
    }
    expect(
      await statusOf(
        auth.api.setActiveOrganization({
          body: { organizationSlug: ws.slug },
          headers: gone.headers,
        }),
      ),
    ).toBe("FORBIDDEN");
  });
});
