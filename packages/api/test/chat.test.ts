import {
  channel,
  channelMember,
  message,
  messageAttachment,
  messageMention,
} from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { createHub } from "../src/hub.ts";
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
  return { ...team, on, off, client, projectId, internal, withClient, companyId: oro.id };
}

describe("client asks", () => {
  it("updates readable Inbox items live, converts only once and revokes source access after removal", async () => {
    const { owner, ownerId, join, on, off, projectId, internal, withClient, companyId, ws } =
      await studio();
    const client = await join("client author", "client", companyId);
    const contributor = await join("contributor", "staff");
    await owner.project.addMember({ projectId, membershipId: contributor.id, role: "contributor" });
    const hub = createHub({ database, publish: async () => {} });
    const SocketEvent = z.object({ type: z.string(), messageId: z.uuid().optional() }).loose();
    const seen = new Map<string, Array<z.infer<typeof SocketEvent>>>();
    for (const [id, isClient] of [
      [ownerId, false],
      [on.id, false],
      [off.id, false],
      [client.id, true],
      [contributor.id, false],
    ] as const) {
      const received: Array<z.infer<typeof SocketEvent>> = [];
      seen.set(id, received);
      hub.add({
        id,
        workspaceId: ws.id,
        membershipId: id,
        client: isClient,
        send: (raw) => received.push(SocketEvent.parse(JSON.parse(raw))),
      });
    }
    let cursor = events.length;
    const deliver = async () => {
      for (const event of events.slice(cursor)) {
        await hub.deliver(JSON.stringify(event));
      }
      cursor = events.length;
    };
    const sent = await client.api.message.send({
      channelId: withClient,
      body: "Could we move the launch?",
    });
    const messageId = sent.id;
    const source = { id: messageId, channelId: withClient };
    const notice = {
      type: "message.askChanged",
      workspaceId: ws.id,
      channelId: withClient,
      messageId,
    };
    expect((await owner.inbox.list()).clientAsks).toEqual([]);
    expect(await errorCode(client.api.message.flagAsk({ id: messageId }))).toBe("FORBIDDEN");
    expect(await errorCode(off.api.message.flagAsk({ id: messageId }))).toBe("NOT_FOUND");
    const internalPost = await owner.message.send({ channelId: internal, body: "Internal" });
    expect(await errorCode(owner.message.flagAsk({ id: internalPost.id }))).toBe("BAD_REQUEST");

    await Promise.all([
      owner.message.flagAsk({ id: messageId }),
      on.api.message.flagAsk({ id: messageId }),
    ]);
    await deliver();
    for (const id of [ownerId, on.id, contributor.id]) {
      expect(seen.get(id)?.filter((event) => event.type === notice.type)).toEqual([notice]);
    }
    for (const id of [off.id, client.id]) {
      expect(seen.get(id)).not.toContainEqual(notice);
    }
    expect((await on.api.inbox.list()).clientAsks).toMatchObject([
      {
        messageId,
        channel: { id: withClient, kind: "client", name: "Website" },
        author: { id: client.id, name: "client author" },
        excerpt: sent.body,
        canConvert: false,
      },
    ]);
    await on.api.channel.markRead({ id: withClient, messageId });
    expect((await on.api.inbox.list()).clientAsks).toHaveLength(1);
    expect((await off.api.inbox.list()).clientAsks).toEqual([]);
    expect(await on.api.message.get(source)).toMatchObject({ clientAsk: "open" });
    expect(await client.api.message.get(source)).toMatchObject({ clientAsk: null });
    expect(await errorCode(on.api.message.get({ ...source, channelId: internal }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(on.api.inbox.convertClientAsk({ messageId }))).toBe("FORBIDDEN");
    expect((await contributor.api.inbox.list()).clientAsks[0].canConvert).toBe(true);

    const [created, retried] = await Promise.all([
      contributor.api.inbox.convertClientAsk({ messageId }),
      contributor.api.inbox.convertClientAsk({ messageId }),
    ]);
    expect(retried).toEqual(created);
    expect((await owner.project.get({ id: projectId })).tasks.map((task) => task.id)).toEqual([
      created.id,
    ]);
    await deliver();
    expect(seen.get(on.id)?.filter((event) => event.type === notice.type)).toEqual([
      notice,
      notice,
    ]);
    expect(seen.get(client.id)).not.toContainEqual(notice);
    expect((await on.api.inbox.list()).clientAsks).toEqual([]);
    expect(await owner.task.get(created)).toMatchObject({
      title: "Follow up on client ask",
      projectId,
      notes: "",
      clientVisible: false,
      sourceMessage: source,
    });
    expect(await contributor.api.task.get(created)).toMatchObject({ sourceMessage: source });
    expect(await errorCode(client.api.task.get(created))).toBe("FORBIDDEN");

    const next = await client.api.message.send({
      channelId: withClient,
      body: "Could we use a new photo?",
    });
    await owner.message.flagAsk({ id: next.id });
    expect((await contributor.api.inbox.list()).clientAsks).toHaveLength(1);
    await owner.project.removeMember({ projectId, membershipId: contributor.id });
    await deliver();
    expect(seen.get(contributor.id)).toContainEqual({
      type: "project.changed",
      workspaceId: ws.id,
      projectId,
    });
    expect((await contributor.api.inbox.list()).clientAsks).toEqual([]);
    expect(await contributor.api.task.get(created)).toMatchObject({
      sourceMessage: null,
      channels: [],
    });
    expect(await errorCode(contributor.api.message.get(source))).toBe("NOT_FOUND");
    expect(await errorCode(contributor.api.inbox.convertClientAsk({ messageId }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(contributor.api.inbox.dismissClientAsk({ messageId: next.id }))).toBe(
      "NOT_FOUND",
    );
    await owner.inbox.dismissClientAsk({ messageId: next.id });
    await deliver();
    const nextNotice = { ...notice, messageId: next.id };
    expect(
      seen
        .get(contributor.id)
        ?.filter((event) => event.type === nextNotice.type && event.messageId === next.id),
    ).toHaveLength(1);
    expect(
      seen
        .get(on.id)
        ?.filter((event) => event.type === nextNotice.type && event.messageId === next.id),
    ).toHaveLength(2);
  });

  it("does not reopen dismissed or converted asks and removes deleted source links", async () => {
    const { owner, on, withClient } = await studio();
    const ask = await on.api.message.send({
      channelId: withClient,
      body: "Please ignore this one",
    });
    const input = { messageId: ask.id };
    await owner.message.flagAsk({ id: ask.id });
    await on.api.inbox.dismissClientAsk(input);
    await owner.inbox.dismissClientAsk(input);
    await owner.message.flagAsk({ id: ask.id });
    expect((await owner.inbox.list()).clientAsks).toEqual([]);
    expect(await errorCode(owner.inbox.convertClientAsk(input))).toBe("CONFLICT");

    const next = await on.api.message.send({ channelId: withClient, body: "Please look at this" });
    await owner.message.flagAsk({ id: next.id });
    const created = await owner.inbox.convertClientAsk({ messageId: next.id });
    await owner.message.flagAsk({ id: next.id });
    expect((await owner.inbox.list()).clientAsks).toEqual([]);
    await on.api.message.delete({ id: next.id });
    expect(await owner.task.get(created)).toMatchObject({ sourceMessage: null });
    expect(await errorCode(owner.message.get({ channelId: withClient, id: next.id }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(owner.message.flagAsk({ id: next.id }))).toBe("NOT_FOUND");

    const toDelete = await on.api.message.send({
      channelId: withClient,
      body: "Please check this",
    });
    await owner.message.flagAsk({ id: toDelete.id });
    await on.api.message.edit({ id: toDelete.id, body: "Correction to the ask" });
    expect((await owner.inbox.list()).clientAsks).toMatchObject([
      { excerpt: "Correction to the ask" },
    ]);
    await on.api.message.delete({ id: toDelete.id });
    expect((await owner.inbox.list()).clientAsks).toEqual([]);
  });
});

describe("channels", () => {
  it("scopes a direct programme channel, its unread counts, files and client asks", async () => {
    const { owner, join, companyId, off, projectId, withClient } = await studio();
    const broad = await join("broad", "client", companyId);
    const reader = await join("reader", "client", companyId);
    const outsider = await join("outsider", "client", companyId);
    const { id: programmeId } = await owner.programme.create({ companyId, name: "Retainer" });
    const { id: other } = await owner.programme.create({ companyId, name: "Campaign" });
    await owner.programme.setMemberAccess({ membershipId: reader.id, programmeIds: [programmeId] });
    await owner.programme.setMemberAccess({ membershipId: outsider.id, programmeIds: [other] });
    const [opened, duplicate] = await Promise.all([
      owner.channel.createProgramme({ programmeId }),
      owner.channel.createProgramme({ programmeId }),
    ]);
    expect(duplicate).toEqual(opened);
    const { id: channelId } = opened;
    expect(await reader.api.channel.get(opened)).toMatchObject({
      project: null,
      programme: { id: programmeId, name: "Retainer" },
      company: { id: companyId },
      name: "Retainer",
      canPost: true,
      joined: true,
      people: expect.arrayContaining([
        expect.objectContaining({ id: reader.id }),
        expect.objectContaining({ id: broad.id }),
      ]),
    });
    expect((await reader.api.channel.get(opened)).people).not.toContainEqual(
      expect.objectContaining({ id: outsider.id }),
    );
    for (const api of [off.api, outsider.api]) {
      expect(await errorCode(api.channel.get(opened))).toBe("NOT_FOUND");
      expect(await errorCode(api.message.send({ channelId, body: "Can you see this?" }))).toBe(
        "NOT_FOUND",
      );
    }
    expect(await errorCode(reader.api.channel.get({ id: withClient }))).toBe("NOT_FOUND");
    expect(await broad.api.channel.get({ id: withClient })).toMatchObject({ programme: null });
    await owner.project.update({ id: projectId, programmeId });
    expect(await reader.api.channel.get({ id: withClient })).toMatchObject({
      id: withClient,
      programme: { id: programmeId },
    });

    const ask = await owner.message.send({
      channelId,
      body: "Could you update this?",
      mentionIds: [reader.id, outsider.id],
    });
    expect(ask.mentions.map((person) => person.id)).toEqual([reader.id]);
    expect(await reader.api.channel.get(opened)).toMatchObject({ unreadCount: 1, mentionCount: 1 });
    await reader.api.channel.markRead({ ...opened, messageId: ask.id });
    expect(await reader.api.channel.get(opened)).toMatchObject({ unreadCount: 0, mentionCount: 0 });
    const upload = await reader.api.message.sendFile({
      channelId,
      body: "Feedback",
      file: new File(["feedback"], "notes.txt", { type: "text/plain" }),
    });
    const file = { id: upload.attachments[0].id };
    const messageLink = { channelId, id: upload.id };
    expect(await (await broad.api.message.attachment(file)).text()).toBe("feedback");
    expect(await errorCode(outsider.api.message.attachment(file))).toBe("NOT_FOUND");
    expect(await errorCode(outsider.api.message.get(messageLink))).toBe("NOT_FOUND");
    await owner.message.flagAsk({ id: upload.id });
    expect((await owner.inbox.list()).clientAsks).toMatchObject([
      { messageId: upload.id, canConvert: true },
    ]);
    const converted = await owner.inbox.convertClientAsk({ messageId: upload.id });
    expect(await owner.task.get(converted)).toMatchObject({
      projectId: null,
      sourceMessage: messageLink,
      clientVisible: false,
    });
    await owner.task.setAssignees({ ...converted, assigneeIds: [off.id] });
    expect(await off.api.task.get(converted)).toMatchObject({
      title: "Follow up on client ask",
      notes: "",
      sourceMessage: null,
    });
    expect(await reader.api.message.get(messageLink)).toMatchObject({ clientAsk: null });
    expect(await errorCode(reader.api.task.get(converted))).toBe("FORBIDDEN");
    await owner.programme.setMemberAccess({ membershipId: reader.id, programmeIds: [other] });
    expect(await errorCode(reader.api.channel.markRead({ ...opened, messageId: ask.id }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(reader.api.message.get(messageLink))).toBe("NOT_FOUND");
    expect(await errorCode(reader.api.message.attachment(file))).toBe("NOT_FOUND");
  });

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
    const second = await owner.message.send({ channelId: internal, body: "Two" });
    await owner.message.send({ channelId: withClient, body: "For the client" });
    const counts = async (api: typeof owner) =>
      Object.fromEntries(
        (await api.channel.list()).channels.map((one) => [one.kind, one.unreadCount]),
      );
    expect(await counts(on.api)).toEqual({ project: 2, client: 1 });
    // Your own messages are never unread.
    expect(await counts(owner)).toEqual({ general: 0, project: 0, client: 0 });

    await on.api.channel.markRead({ id: internal, messageId: second.id });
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

    await on.api.channel.markRead({ id: internal, messageId: sent.id });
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

describe("Directs and threads", () => {
  it("opens one Direct for the same participants and keeps replies, attachments, and realtime private", async () => {
    const { ws, owner, ownerId, on, off, join, companyId } = await studio();
    const client = await join("portal reader", "client", companyId);
    const [opened, same] = await Promise.all([
      on.api.channel.openDirect({ memberIds: [off.id] }),
      off.api.channel.openDirect({ memberIds: [on.id, on.id] }),
    ]);
    expect(same).toEqual(opened);
    const channelId = opened.id;
    expect(await on.api.channel.get({ id: channelId })).toMatchObject({
      kind: "direct",
      name: "off",
      canPost: true,
      canAttach: true,
      canJoin: false,
      canLeave: true,
      canManageMembers: false,
    });
    expect(
      await errorCode(on.api.channel.addMember({ id: channelId, membershipId: ownerId })),
    ).toBe("BAD_REQUEST");
    expect(await errorCode(on.api.channel.openDirect({ memberIds: [client.id] }))).toBe(
      "BAD_REQUEST",
    );
    expect(await errorCode(client.api.channel.openDirect({ memberIds: [on.id] }))).toBe(
      "FORBIDDEN",
    );
    const parent = await on.api.message.send({ channelId, body: "Private conversation" });
    const reply = await off.api.message.sendFile({
      channelId,
      parentId: parent.id,
      body: "@on see the draft",
      mentionIds: [on.id, ownerId, client.id],
      file: new File(["draft"], "picker-cache.txt", { type: "text/plain" }),
      filename: "Draft résumé/feedback.txt",
    });
    expect(reply.mentions.map(({ id }) => id)).toEqual([on.id]);
    expect(reply.attachments[0].name).toBe("Draft résumé_feedback.txt");
    const attachment = reply.attachments[0].id;
    expect(await (await on.api.message.attachment({ id: attachment })).text()).toBe("draft");
    expect(await errorCode(on.api.message.delete({ id: reply.id }))).toBe("FORBIDDEN");
    for (const outsider of [owner, client.api]) {
      expect(await errorCode(outsider.channel.get({ id: channelId }))).toBe("NOT_FOUND");
      expect(await errorCode(outsider.message.list({ channelId, parentId: parent.id }))).toBe(
        "NOT_FOUND",
      );
      expect(await errorCode(outsider.message.get({ channelId, id: reply.id }))).toBe("NOT_FOUND");
      expect(await errorCode(outsider.message.attachment({ id: attachment }))).toBe("NOT_FOUND");
      expect((await outsider.channel.list()).channels.map(({ id }) => id)).not.toContain(channelId);
    }
    expect((await owner.inbox.list()).mentions).toEqual([]);
    const unseen = await database.withWorkspace(
      ws.id,
      async (tx) => ({
        channel: await tx.select().from(channel).where(eq(channel.id, channelId)),
        members: await tx
          .select()
          .from(channelMember)
          .where(eq(channelMember.channelId, channelId)),
        reply: await tx.select().from(message).where(eq(message.id, reply.id)),
        file: await tx.select().from(messageAttachment).where(eq(messageAttachment.id, attachment)),
      }),
      { membershipId: ownerId },
    );
    expect(unseen).toEqual({ channel: [], members: [], reply: [], file: [] });

    const hub = createHub({ database, publish: async () => {} });
    const delivered: Array<string> = [];
    for (const id of [ownerId, on.id, off.id, client.id]) {
      hub.add({
        id,
        membershipId: id,
        workspaceId: ws.id,
        client: id === client.id,
        send: () => delivered.push(id),
      });
    }
    const event = events.find(
      (one) => one.type === "message.created" && one.messageId === reply.id,
    );
    expect(event).toMatchObject({
      channelId,
      parentId: parent.id,
      to: expect.arrayContaining([on.id, off.id]),
    });
    await hub.deliver(JSON.stringify(event));
    expect(delivered.sort()).toEqual([on.id, off.id].sort());

    await off.api.channel.leave({ id: channelId });
    expect(await errorCode(off.api.message.list({ channelId, parentId: parent.id }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(off.api.message.attachment({ id: attachment }))).toBe("NOT_FOUND");
    delivered.length = 0;
    await hub.deliver(JSON.stringify(event));
    expect(delivered).toEqual([on.id]);

    const replacement = await on.api.channel.openDirect({ memberIds: [off.id] });
    expect(replacement.id).not.toBe(channelId);
    expect((await off.api.message.list({ channelId: replacement.id })).messages).toEqual([]);
    await owner.member.remove({ id: off.id });
    expect((await on.api.channel.get({ id: replacement.id })).people.map(({ id }) => id)).toEqual([
      on.id,
    ]);
    expect(await errorCode(off.api.channel.get({ id: replacement.id }))).toBe("FORBIDDEN");
  });

  it("pages threads independently, preserves removed parents, and marks only the thread read", async () => {
    const { owner, on, internal, withClient } = await studio();
    const parent = await owner.message.send({ channelId: internal, body: "Parent" });
    const reply = await owner.message.send({
      channelId: internal,
      parentId: parent.id,
      body: "@on reply",
      mentionIds: [on.id],
    });
    const latest = await owner.message.send({
      channelId: internal,
      parentId: parent.id,
      body: "Latest reply",
    });
    const timeline = await on.api.message.list({ channelId: internal });
    expect(timeline.messages).toMatchObject([
      { id: parent.id, replyCount: 2, unreadReplyCount: 2 },
    ]);
    expect((await on.api.channel.get({ id: internal })).unreadCount).toBe(3);
    await on.api.channel.markRead({ id: internal, messageId: parent.id });
    expect((await on.api.channel.get({ id: internal })).unreadCount).toBe(2);
    expect((await on.api.inbox.list()).mentions).toMatchObject([
      { messageId: reply.id, parentId: parent.id },
    ]);

    const thread = { channelId: internal, parentId: parent.id };
    const page = await on.api.message.list({ ...thread, limit: 1 });
    expect(page).toMatchObject({
      parent: { id: parent.id },
      messages: [{ id: latest.id }],
      nextCursor: latest.id,
    });
    expect(await on.api.message.list({ ...thread, before: page.nextCursor! })).toMatchObject({
      messages: [{ id: reply.id }],
      nextCursor: null,
    });
    expect(await errorCode(on.api.message.list({ channelId: internal, before: reply.id }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await errorCode(on.api.message.list({ channelId: withClient, parentId: parent.id })),
    ).toBe("NOT_FOUND");
    expect(
      await errorCode(on.api.message.send({ ...thread, parentId: reply.id, body: "Nested" })),
    ).toBe("NOT_FOUND");

    await owner.message.delete({ id: parent.id });
    expect(await on.api.message.list(thread)).toMatchObject({
      parent: { id: parent.id, body: "", deletedAt: expect.any(Date) },
      messages: [{ id: reply.id }, { id: latest.id }],
    });
    expect(await errorCode(on.api.message.send({ ...thread, body: "Closed" }))).toBe("CONFLICT");
    await on.api.channel.markRead({ id: internal, parentId: parent.id, messageId: latest.id });
    expect((await on.api.channel.get({ id: internal })).unreadCount).toBe(0);
    expect((await on.api.inbox.list()).mentions).toEqual([]);
  });

  it("marks only through the displayed reply even when a later mention shares its timestamp", async () => {
    const { ws, owner, ownerId, on, internal, withClient } = await studio();
    const parent = await owner.message.send({ channelId: internal, body: "Parent" });
    const [seenId, laterId] = [crypto.randomUUID(), crypto.randomUUID()].sort();
    const thread = { channelId: internal, parentId: parent.id };
    const mark = { id: internal, parentId: parent.id };
    const fields = { workspaceId: ws.id, ...thread, authorId: ownerId };
    // Keep the exact Postgres timestamp so the UUID must break the history tie.
    await database.withWorkspace(ws.id, (tx) =>
      tx.insert(message).values({ ...fields, id: seenId, body: "Already displayed" }),
    );
    const displayed = await on.api.message.list(thread);
    expect(displayed.messages.map(({ id }) => id)).toEqual([seenId]);
    await database.withWorkspace(ws.id, async (tx) => {
      await tx.insert(message).values({
        ...fields,
        id: laterId,
        body: "Later mention",
        createdAt: sql`(select created_at from ${message} where id = ${seenId})`,
      });
      await tx.insert(messageMention).values({
        workspaceId: ws.id,
        messageId: laterId,
        membershipId: on.id,
      });
    });
    await on.api.channel.markRead({ ...mark, messageId: seenId });
    expect(await on.api.channel.get({ id: internal })).toMatchObject({
      unreadCount: 2,
      mentionCount: 1,
    });
    expect((await on.api.message.list(thread)).parent?.unreadReplyCount).toBe(1);
    expect((await on.api.inbox.list()).mentions.map(({ messageId }) => messageId)).toEqual([
      laterId,
    ]);
    expect(await errorCode(on.api.channel.markRead({ ...mark, messageId: parent.id }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(on.api.channel.markRead({ id: internal, messageId: seenId }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(on.api.channel.markRead({ id: withClient, messageId: seenId }))).toBe(
      "NOT_FOUND",
    );
    await on.api.channel.markRead({ ...mark, messageId: laterId });
    await on.api.channel.markRead({ ...mark, messageId: seenId });
    expect(await on.api.channel.get({ id: internal })).toMatchObject({
      unreadCount: 1,
      mentionCount: 0,
    });
    expect((await on.api.message.list(thread)).parent?.unreadReplyCount).toBe(0);
    expect((await on.api.inbox.list()).mentions).toEqual([]);
  });

  it("lets a client use threads in their own Client channel", async () => {
    const { owner, join, companyId, internal, withClient } = await studio();
    const client = await join("client author", "client", companyId);
    const parent = await owner.message.send({ channelId: withClient, body: "Review this" });
    const privateParent = await owner.message.send({ channelId: internal, body: "Internal" });
    const thread = { channelId: withClient, parentId: parent.id };
    const reply = await client.api.message.send({ ...thread, body: "Reviewed" });
    expect(await owner.message.list(thread)).toMatchObject({ messages: [{ id: reply.id }] });
    expect(
      await errorCode(client.api.message.list({ ...thread, parentId: privateParent.id })),
    ).toBe("NOT_FOUND");
    expect(
      await errorCode(client.api.message.list({ channelId: internal, parentId: privateParent.id })),
    ).toBe("NOT_FOUND");
    expect(await errorCode(client.api.message.flagAsk({ id: reply.id }))).toBe("FORBIDDEN");
    await owner.message.flagAsk({ id: reply.id });
    expect((await owner.inbox.list()).clientAsks).toMatchObject([
      { messageId: reply.id, parentId: parent.id },
    ]);
    await client.api.channel.markRead({ id: withClient, parentId: parent.id, messageId: reply.id });
  });

  it("exposes file controls only to members who may attach in the channel", async () => {
    const { owner, join } = await studio();
    const sales = await join("sales", ["sales_rep"]);
    const { id: channelId } = await owner.channel.openDirect({ memberIds: [sales.id] });
    const parent = await owner.message.send({ channelId, body: "For sales" });
    expect(await sales.api.channel.get({ id: channelId })).toMatchObject({
      canPost: true,
      canAttach: false,
    });
    expect(
      await errorCode(
        sales.api.message.sendFile({
          channelId,
          parentId: parent.id,
          file: new File(["draft"], "draft.txt"),
        }),
      ),
    ).toBe("FORBIDDEN");

    const { projectId } = await owner.production.create({ name: "Confidential production" });
    const production = await owner.project.get({ id: projectId });
    const internal = production.channels.find((channel) => channel.kind === "project")!.id;
    expect(await owner.channel.get({ id: internal })).toMatchObject({ canAttach: true });
    await owner.production.update({ projectId, nda: true });
    expect(await owner.channel.get({ id: internal })).toMatchObject({
      canPost: true,
      canAttach: false,
    });
    expect(
      await errorCode(
        owner.message.sendFile({
          channelId: internal,
          file: new File(["draft"], "draft.txt"),
        }),
      ),
    ).toBe("FORBIDDEN");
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
