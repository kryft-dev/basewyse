// Removing a member is soft (ADR 0002): they lose all access at once, and history keeps their name.
import { membership } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { createHub } from "../src/hub.ts";
import { authorizeSocket } from "../src/socket.ts";
import { agency, auth, closeAll, database, errorCode, events } from "./harness.ts";

afterAll(closeAll);

describe("removing a member", () => {
  it("keeps what they made, with their name, and shuts them out at once", async () => {
    const { owner, ws, join } = await agency();
    const sana = await join("sana", "staff");
    const oro = await owner.company.create({ name: "Oro" });
    const { id: projectId } = await owner.project.create({ name: "Site", companyId: oro.id });
    await owner.project.addMember({ projectId, membershipId: sana.id });
    // Sana makes things: a task, a deal, a message.
    const made = await sana.api.task.create({ title: "Draft the copy", projectId });
    const mine = await sana.api.task.create({ title: "Done one", projectId });
    await sana.api.task.complete({ id: mine.id });
    const deal = await owner.deal.create({ title: "Oro app", companyId: oro.id, ownerId: sana.id });
    const { channels } = await owner.channel.list();
    const general = channels.find((one) => one.kind === "general")!;
    await sana.api.channel.join({ id: general.id });
    await sana.api.message.send({ channelId: general.id, body: "Hello all" });

    const before = events.length;
    const removed = await owner.member.remove({ id: sana.id });
    expect(removed.removedAt).toBeInstanceOf(Date);
    expect(events.slice(before)).toContainEqual({
      type: "member.removed",
      workspaceId: ws.id,
      membershipId: sana.id,
    });

    // The row stays, marked.
    const [row] = await database.db.select().from(membership).where(eq(membership.id, sana.id));
    expect(row.removedAt).not.toBeNull();

    // They reach nothing.
    expect(await errorCode(sana.api.inbox.list())).toBe("FORBIDDEN");
    expect(await errorCode(sana.api.channel.list())).toBe("FORBIDDEN");
    expect(await sana.api.workspace.list()).toEqual([]);
    expect(await errorCode(sana.api.workspace.setActive({ workspaceId: ws.id }))).toBe("FORBIDDEN");

    // History keeps pointing at them, with their name.
    const page = await owner.project.get({ id: projectId });
    expect(page.members.map((one) => one.id)).not.toContain(sana.id);
    const task = page.tasks.find((one) => one.id === made.id)!;
    expect(task.createdByName).toBe("sana");
    // Off the open task, which is now open to anyone; still on the done one.
    expect(task.assigneeIds).toEqual([]);
    expect(page.tasks.find((one) => one.id === mine.id)!.assigneeIds).toEqual([sana.id]);
    expect((await owner.deal.get({ id: deal.id })).owner).toEqual({ id: sana.id, name: "sana" });
    const messages = await owner.message.list({ channelId: general.id });
    expect(messages.messages.map((one) => [one.author.name, one.body])).toContainEqual([
      "sana",
      "Hello all",
    ]);

    // And nobody can put them on anything again.
    expect((await owner.member.list()).map((one) => one.id)).not.toContain(sana.id);
    expect(await errorCode(owner.task.create({ title: "x", assigneeIds: [sana.id] }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await errorCode(owner.deal.create({ title: "y", companyId: oro.id, ownerId: sana.id })),
    ).toBe("BAD_REQUEST");
    expect(await errorCode(owner.member.remove({ id: sana.id }))).toBe("NOT_FOUND");
  });

  it("is for owners and admins; only owners remove owners; nobody removes themselves", async () => {
    const { owner, ownerId, join } = await agency();
    const admin = await join("admin", "admin");
    const staff = await join("staff", "staff");
    const other = await join("other", "staff");
    expect(await errorCode(staff.api.member.remove({ id: other.id }))).toBe("FORBIDDEN");
    expect(await errorCode(admin.api.member.remove({ id: ownerId }))).toBe("FORBIDDEN");
    expect(await errorCode(owner.member.remove({ id: ownerId }))).toBe("BAD_REQUEST");
    expect(await errorCode(admin.api.member.remove({ id: other.id }))).toBe("no error");
    expect(await errorCode(owner.member.remove({ id: crypto.randomUUID() }))).toBe("NOT_FOUND");
  });

  it("cannot reach into another workspace", async () => {
    const one = await agency("One");
    const two = await agency("Two");
    const theirs = await two.join("theirs", "staff");
    expect(await errorCode(one.owner.member.remove({ id: theirs.id }))).toBe("NOT_FOUND");
    expect(await errorCode(theirs.api.inbox.list())).toBe("no error");
  });

  it("refuses Better Auth's hard removal, and a removed member's workspace calls", async () => {
    const { owner, ownerHeaders, ws, join } = await agency();
    const sana = await join("sana", "admin");
    const error = await auth.api
      .removeMember({
        body: { memberIdOrEmail: sana.id, organizationId: ws.id },
        headers: ownerHeaders,
      })
      .then(() => "no error", statusOf);
    expect(error).toBe("FORBIDDEN");
    await owner.member.remove({ id: sana.id });
    const invite = await auth.api
      .createInvitation({
        body: { email: "late@example.com", role: "member", organizationId: ws.id },
        headers: sana.headers,
      })
      .then(() => "no error", statusOf);
    expect(invite).toBe("FORBIDDEN");
  });

  it("closes the removed member's sockets and refuses new ones", async () => {
    const { owner, ws, join } = await agency();
    const sana = await join("sana", "staff");
    const vic = await join("vic", "staff");
    const hub = createHub({ database, publish: async () => {} });
    const closed: Array<string> = [];
    const received: Array<string> = [];
    for (const [who, id] of [
      ["sana", sana.id],
      ["vic", vic.id],
    ] as const) {
      hub.add({
        id: `${who}-socket`,
        workspaceId: ws.id,
        membershipId: id,
        send: (data) => received.push(`${who}:${JSON.parse(data).type}`),
        close: () => closed.push(who),
      });
    }
    const from = events.length;
    await owner.member.remove({ id: sana.id });
    for (const event of events.slice(from)) {
      await hub.deliver(JSON.stringify(event));
    }
    expect(closed).toEqual(["sana"]);
    expect(received).toContain("vic:member.removed");

    const access = await authorizeSocket({
      headers: sana.headers,
      auth,
      database,
      trustedOrigins: ["http://localhost:3000"],
    });
    expect(access).toMatchObject({ ok: false, status: 403 });
  });
});

/** The status a Better Auth call failed with. */
function statusOf(caught: unknown) {
  return typeof caught === "object" && caught !== null && "status" in caught
    ? String(caught.status)
    : String(caught);
}
