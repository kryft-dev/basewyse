import { channel, message } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode, events } from "./harness.ts";

afterAll(closeAll);

/** An agency with a client project: the owner manages it, `on` works on it, `off` does not. */
async function studio() {
  const team = await agency();
  const on = await team.join("on", "staff");
  const off = await team.join("off", "staff");
  const client = await team.join("client", "client");
  const oro = await team.owner.company.create({ name: "Oro Coffee" });
  const { id: projectId } = await team.owner.project.create({ name: "Website", companyId: oro.id });
  await team.owner.project.addMember({ projectId, membershipId: on.id, role: "viewer" });
  const page = await team.owner.project.get({ id: projectId });
  const internal = page.channels.find((one) => one.kind === "project")!.id;
  const withClient = page.channels.find((one) => one.kind === "client")!.id;
  return { ...team, on, off, client, projectId, internal, withClient };
}

describe("channels", () => {
  it("starts a workspace with a general channel its owner is in", async () => {
    const { owner } = await agency();
    const { channels, others } = await owner.channel.list();
    expect(channels).toMatchObject([
      { kind: "general", name: "general", isPrivate: false, unreadCount: 0 },
    ]);
    expect(others).toEqual([]);
  });

  it("gives a project for a company an internal and a client channel, and an internal project one", async () => {
    const { owner, projectId, internal, withClient } = await studio();
    const { channels } = await owner.channel.list();
    expect(channels.map((one) => [one.kind, one.name, one.company?.name ?? null])).toEqual([
      ["general", "general", null],
      ["project", "Website", null],
      ["client", "Website", "Oro Coffee"],
    ]);
    expect(channels[1]).toMatchObject({ id: internal, project: { id: projectId } });
    expect(channels[2].id).toBe(withClient);

    const { id: hiring } = await owner.project.create({ name: "Hiring" });
    expect((await owner.project.get({ id: hiring })).channels.map((one) => one.kind)).toEqual([
      "project",
    ]);
  });

  it("puts the people on a project in its channels, and keeps everyone else out", async () => {
    const { on, off, client, internal, withClient } = await studio();
    expect((await on.api.channel.list()).channels.map((one) => one.kind)).toEqual([
      "project",
      "client",
    ]);
    // A viewer on the project still talks in its channels.
    expect(await on.api.channel.get({ id: withClient })).toMatchObject({
      joined: true,
      canPost: true,
    });
    for (const id of [internal, withClient]) {
      expect(await errorCode(off.api.channel.get({ id }))).toBe("NOT_FOUND");
      expect(await errorCode(off.api.message.list({ channelId: id }))).toBe("NOT_FOUND");
      expect(await errorCode(off.api.message.send({ channelId: id, body: "Hi" }))).toBe(
        "NOT_FOUND",
      );
    }
    // A client with no company reaches no channel, not even a client channel (portal.test.ts
    // covers a client of the project's company).
    expect(await client.api.channel.list()).toEqual({ channels: [], others: [] });
    expect(await errorCode(client.api.channel.get({ id: withClient }))).toBe("NOT_FOUND");
    expect(await errorCode(client.api.message.send({ channelId: withClient, body: "Hi" }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(client.api.channel.create({ name: "sneaky" }))).toBe("FORBIDDEN");
  });

  it("lets staff read a public channel, post once they join it, and leave it", async () => {
    const { owner, on } = await studio();
    const { id } = await owner.channel.create({ name: "#random" });
    const listed = await on.api.channel.list();
    expect(listed.others.map((one) => one.name)).toEqual(["general", "random"]);
    expect(await on.api.channel.get({ id })).toMatchObject({ joined: false, canPost: false });
    expect(await errorCode(on.api.message.send({ channelId: id, body: "Hi" }))).toBe("FORBIDDEN");
    await on.api.channel.join({ id });
    await on.api.message.send({ channelId: id, body: "Hi" });
    expect((await on.api.channel.list()).channels.map((one) => one.name)).toContain("random");
    await on.api.channel.leave({ id });
    expect((await on.api.channel.list()).others.map((one) => one.name)).toContain("random");
  });

  it("shows a private channel only to its members", async () => {
    const { owner, on, off } = await studio();
    const { id } = await owner.channel.create({
      name: "leads",
      isPrivate: true,
      memberIds: [on.id],
    });
    expect((await on.api.channel.list()).channels.map((one) => one.name)).toContain("leads");
    expect((await off.api.channel.list()).others.map((one) => one.name)).not.toContain("leads");
    expect(await errorCode(off.api.channel.get({ id }))).toBe("NOT_FOUND");
    expect(await errorCode(off.api.channel.join({ id }))).toBe("NOT_FOUND");
    expect((await owner.channel.get({ id })).people.map((one) => one.id).sort()).toEqual(
      [on.id, (await owner.inbox.list()).membershipId].sort(),
    );
    await on.api.channel.addMember({ id, membershipId: off.id });
    expect(await off.api.channel.get({ id })).toMatchObject({ joined: true, canPost: true });
  });

  it("will not put clients in a channel", async () => {
    const { owner, client } = await studio();
    expect(
      await errorCode(owner.channel.create({ name: "with them", memberIds: [client.id] })),
    ).toBe("BAD_REQUEST");
    const { id } = await owner.channel.create({ name: "ours" });
    expect(await errorCode(owner.channel.addMember({ id, membershipId: client.id }))).toBe(
      "BAD_REQUEST",
    );
  });
});

describe("messages", () => {
  it("sends, pages back through history and tells only the channel's readers", async () => {
    const { owner, ownerId, on, off, ws, internal } = await studio();
    const sent: Array<Awaited<ReturnType<typeof owner.message.send>>> = [];
    for (let index = 1; index <= 5; index++) {
      sent.push(await owner.message.send({ channelId: internal, body: `Message ${index}` }));
    }
    expect(sent[0]).toMatchObject({
      channelId: internal,
      author: { id: ownerId },
      body: "Message 1",
      editedAt: null,
      deletedAt: null,
    });
    const event = events.findLast(
      (one) => one.type === "message.created" && one.messageId === sent[4].id,
    );
    expect(event).toMatchObject({ workspaceId: ws.id, channelId: internal });
    expect(event && "to" in event ? [...event.to].sort() : []).toEqual([ownerId, on.id].sort());
    expect(event && "to" in event ? event.to : []).not.toContain(off.id);

    const newest = await on.api.message.list({ channelId: internal, limit: 2 });
    expect(newest.messages.map((one) => one.body)).toEqual(["Message 4", "Message 5"]);
    const middle = await on.api.message.list({
      channelId: internal,
      limit: 2,
      before: newest.nextCursor!,
    });
    expect(middle.messages.map((one) => one.body)).toEqual(["Message 2", "Message 3"]);
    const oldest = await on.api.message.list({
      channelId: internal,
      limit: 2,
      before: middle.nextCursor!,
    });
    expect(oldest).toMatchObject({ messages: [{ body: "Message 1" }], nextCursor: null });
  });

  it("lets authors edit and delete their own messages, and nobody else's", async () => {
    const { owner, on, internal } = await studio();
    const mine = await on.api.message.send({ channelId: internal, body: "Helo" });
    const edited = await on.api.message.edit({ id: mine.id, body: "Hello" });
    expect(edited.body).toBe("Hello");
    expect(edited.editedAt).toBeInstanceOf(Date);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "message.updated", messageId: mine.id }),
    );
    expect(await errorCode(owner.message.edit({ id: mine.id, body: "Mine now" }))).toBe(
      "FORBIDDEN",
    );
    expect(await errorCode(owner.message.delete({ id: mine.id }))).toBe("FORBIDDEN");

    const deleted = await on.api.message.delete({ id: mine.id });
    expect(deleted).toMatchObject({ body: "", mentions: [] });
    expect(deleted.deletedAt).toBeInstanceOf(Date);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "message.deleted", messageId: mine.id }),
    );
    // Its place stays in the channel, blank.
    const { messages } = await owner.message.list({ channelId: internal });
    expect(messages).toMatchObject([{ id: mine.id, body: "" }]);
    expect(await errorCode(on.api.message.edit({ id: mine.id, body: "Back" }))).toBe("CONFLICT");
  });

  it("counts unread messages per channel and member until they read it", async () => {
    const { owner, on, internal, withClient } = await studio();
    await owner.message.send({ channelId: internal, body: "One" });
    await owner.message.send({ channelId: internal, body: "Two" });
    await owner.message.send({ channelId: withClient, body: "For the client" });
    const counts = async (api: typeof owner) =>
      Object.fromEntries(
        (await api.channel.list()).channels.map((one) => [one.kind, one.unreadCount]),
      );
    expect(await counts(on.api)).toEqual({ project: 2, client: 1 });
    // Your own messages are never unread.
    expect(await counts(owner)).toEqual({ general: 0, project: 0, client: 0 });

    await on.api.channel.markRead({ id: internal });
    expect(events).toContainEqual(
      expect.objectContaining({ type: "channel.read", channelId: internal, to: [on.id] }),
    );
    expect(await counts(on.api)).toEqual({ project: 0, client: 1 });
    const third = await owner.message.send({ channelId: internal, body: "Three" });
    expect(await counts(on.api)).toEqual({ project: 1, client: 1 });
    // A deleted message is no longer unread.
    await owner.message.delete({ id: third.id });
    expect(await counts(on.api)).toEqual({ project: 0, client: 1 });
  });
});

describe("mentions", () => {
  it("put the message in the mentioned person's Inbox until they read the channel", async () => {
    const { owner, on, off, internal } = await studio();
    const sent = await owner.message.send({
      channelId: internal,
      body: "@on can you check the homepage? @off too",
      // `off` cannot read the channel, so is not mentioned; nor is the author.
      mentionIds: [on.id, off.id, (await owner.inbox.list()).membershipId],
    });
    expect(sent.mentions.map((one) => one.id)).toEqual([on.id]);

    const inbox = await on.api.inbox.list();
    expect(inbox.mentions).toMatchObject([
      {
        messageId: sent.id,
        channel: { id: internal, kind: "project", name: "Website" },
        excerpt: "@on can you check the homepage? @off too",
      },
    ]);
    expect((await off.api.inbox.list()).mentions).toEqual([]);
    expect(
      (await on.api.channel.list()).channels.find((one) => one.id === internal)?.mentionCount,
    ).toBe(1);

    await on.api.channel.markRead({ id: internal });
    expect((await on.api.inbox.list()).mentions).toEqual([]);
  });

  it("follow edits and leave with a deleted message", async () => {
    const { owner, on, internal } = await studio();
    const sent = await owner.message.send({ channelId: internal, body: "Lunch?" });
    expect((await on.api.inbox.list()).mentions).toEqual([]);
    await owner.message.edit({ id: sent.id, body: "Lunch, @on?", mentionIds: [on.id] });
    expect((await on.api.inbox.list()).mentions).toHaveLength(1);
    await owner.message.delete({ id: sent.id });
    expect((await on.api.inbox.list()).mentions).toEqual([]);
  });

  it("leave the Inbox when the person comes off the project", async () => {
    const { owner, on, projectId, internal } = await studio();
    await owner.message.send({ channelId: internal, body: "@on", mentionIds: [on.id] });
    expect((await on.api.inbox.list()).mentions).toHaveLength(1);
    await owner.project.removeMember({ projectId, membershipId: on.id });
    expect((await on.api.inbox.list()).mentions).toEqual([]);
  });
});

describe("row-level security", () => {
  it("keeps one workspace's channels and messages from another", async () => {
    const ours = await studio();
    const secret = await ours.owner.message.send({ channelId: ours.internal, body: "Secret" });
    const theirs = await agency("Theirs");

    expect(await errorCode(theirs.owner.channel.get({ id: ours.internal }))).toBe("NOT_FOUND");
    expect(await errorCode(theirs.owner.message.list({ channelId: ours.internal }))).toBe(
      "NOT_FOUND",
    );
    expect(
      await errorCode(theirs.owner.message.send({ channelId: ours.internal, body: "In" })),
    ).toBe("NOT_FOUND");
    expect(await errorCode(theirs.owner.message.delete({ id: secret.id }))).toBe("NOT_FOUND");

    // Even a query with no filter of its own sees only its workspace's rows.
    const seen = await database.withWorkspace(theirs.ws.id, async (tx) => ({
      channels: await tx.select({ id: channel.id }).from(channel),
      messages: await tx.select({ id: message.id }).from(message),
    }));
    expect(seen.channels.map((one) => one.id)).not.toContain(ours.internal);
    expect(seen.messages).toEqual([]);
    // And it cannot write into the other workspace.
    await expect(
      database.withWorkspace(theirs.ws.id, (tx) =>
        tx.insert(message).values({
          workspaceId: ours.ws.id,
          channelId: ours.internal,
          authorId: ours.ownerId,
          body: "Forged",
        }),
      ),
    ).rejects.toThrow();
    const untouched = await database.withWorkspace(ours.ws.id, (tx) =>
      tx.select().from(message).where(eq(message.channelId, ours.internal)),
    );
    expect(untouched.map((one) => one.body)).toEqual(["Secret"]);
  });
});
