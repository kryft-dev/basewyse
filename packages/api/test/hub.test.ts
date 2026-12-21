// Socket delivery: a channel's events reach only the sockets of people who may read it.
import { afterAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { createHub } from "../src/hub.ts";
import type { RealtimeEvent } from "../src/index.ts";
import { agency, closeAll, database, events } from "./harness.ts";

afterAll(closeAll);

/** What a socket got: an event, checked only as far as having a type. */
const Received = z.object({ type: z.string() }).loose();
type Received = z.infer<typeof Received>;

/** A hub whose publish loops straight back into delivery, as Valkey does between instances. */
function hubWithSockets() {
  const published: Array<RealtimeEvent> = [];
  const hub = createHub({
    database,
    publish: async (event) => {
      published.push(event);
      await hub.deliver(JSON.stringify(event));
    },
  });
  function connect(name: string, workspaceId: string, membershipId: string, client = false) {
    const received: Array<Received> = [];
    const closed: Array<string> = [];
    const peer = {
      id: `${name}-${crypto.randomUUID()}`,
      workspaceId,
      membershipId,
      client,
      send: (data: string) => received.push(Received.parse(JSON.parse(data))),
      close: () => closed.push(name),
    };
    hub.add(peer);
    return { peer, received, closed };
  }
  /** Delivers what the API published since `from`, the way the app's Valkey subscriber does. */
  async function deliverSince(from: number) {
    for (const event of events.slice(from)) {
      await hub.deliver(JSON.stringify(event));
    }
  }
  return { hub, published, connect, deliverSince };
}

async function studio() {
  const team = await agency();
  const on = await team.join("on", "staff");
  const off = await team.join("off", "staff");
  const client = await team.join("client", "client");
  const oro = await team.owner.company.create({ name: "Oro Coffee" });
  const { id: projectId } = await team.owner.project.create({ name: "Website", companyId: oro.id });
  await team.owner.project.addMember({ projectId, membershipId: on.id });
  const page = await team.owner.project.get({ id: projectId });
  return {
    ...team,
    on,
    off,
    client,
    internal: page.channels.find((one) => one.kind === "project")!.id,
    withClient: page.channels.find((one) => one.kind === "client")!.id,
  };
}

describe("socket delivery", () => {
  it("revokes programme sockets and drops an older addressed event even after reconnection", async () => {
    const team = await agency();
    const { id: companyId } = await team.owner.company.create({ name: "Client" });
    const { id: first } = await team.owner.programme.create({ companyId, name: "Website" });
    const { id: next } = await team.owner.programme.create({ companyId, name: "Campaign" });
    const limited = await team.join("scope changes", "client", companyId);
    const allowed = await team.join("keeps access", "client", companyId);
    await team.owner.programme.setMemberAccess({ membershipId: limited.id, programmeIds: [first] });
    await team.owner.programme.setMemberAccess({ membershipId: allowed.id, programmeIds: [first] });
    const { id: channelId } = await team.owner.channel.createProgramme({ programmeId: first });
    const { hub, connect, deliverSince, published } = hubWithSockets();
    const old = connect("old", team.ws.id, limited.id, true);
    const peer = connect("allowed", team.ws.id, allowed.id, true);
    const from = events.length;
    const sent = await team.owner.message.send({ channelId, body: "Only the website is in scope" });
    const change = events.findLast(
      (event) => event.type === "message.created" && event.messageId === sent.id,
    );
    expect(change).toBeDefined();
    const delayed = JSON.stringify(change);
    await deliverSince(from);
    expect(old.received.map((event) => event.type)).toEqual(["message.created"]);
    expect(peer.received.map((event) => event.type)).toEqual(["message.created"]);
    const typing = JSON.stringify({ type: "typing", channelId });
    await hub.receive(old.peer, typing);
    expect(peer.received.map((event) => event.type)).toEqual(["message.created", "typing"]);
    const beforeAccessChange = events.length;
    await team.owner.programme.setMemberAccess({ membershipId: limited.id, programmeIds: [next] });
    // The live database gate holds even before the access-change event reaches this process.
    await hub.deliver(delayed);
    expect(old.received.map((event) => event.type)).toEqual(["message.created"]);
    expect(peer.received.map((event) => event.type)).toEqual([
      "message.created",
      "typing",
      "message.created",
    ]);
    await deliverSince(beforeAccessChange);
    expect(old.closed).toEqual(["old"]);
    expect(old.received.at(-1)).toEqual({ type: "access.changed", workspaceId: team.ws.id });
    expect(peer.closed).toEqual([]);
    expect(await hub.receive(old.peer, "ping")).toBeUndefined();
    const reconnect = connect("reconnect", team.ws.id, limited.id, true);
    await hub.deliver(delayed);
    expect(reconnect.received).toEqual([]);
    const publishedBefore = published.length;
    await hub.receive(reconnect.peer, typing);
    expect(published).toHaveLength(publishedBefore);
  });

  it("sends a project channel's messages to its readers only, never to clients or staff off it", async () => {
    const team = await studio();
    const { connect, deliverSince } = hubWithSockets();
    const owner = connect("owner", team.ws.id, team.ownerId);
    const on = connect("on", team.ws.id, team.on.id);
    const off = connect("off", team.ws.id, team.off.id);
    const client = connect("client", team.ws.id, team.client.id);

    const from = events.length;
    const sent = await team.owner.message.send({ channelId: team.withClient, body: "Hi Oro" });
    await deliverSince(from);

    const expected = {
      type: "message.created",
      workspaceId: team.ws.id,
      channelId: team.withClient,
      messageId: sent.id,
    };
    expect(owner.received).toEqual([expected]);
    expect(on.received).toEqual([expected]);
    // The address list is the server's business: it never reaches a socket.
    expect(on.received[0]).not.toHaveProperty("to");
    expect(off.received).toEqual([]);
    expect(client.received).toEqual([]);
  });

  it("keeps a private channel's events from people outside it", async () => {
    const team = await studio();
    const { id } = await team.owner.channel.create({
      name: "leads",
      isPrivate: true,
      memberIds: [team.on.id],
    });
    const { connect, deliverSince } = hubWithSockets();
    const on = connect("on", team.ws.id, team.on.id);
    const off = connect("off", team.ws.id, team.off.id);

    const from = events.length;
    await team.on.api.message.send({ channelId: id, body: "Between us" });
    await deliverSince(from);
    expect(on.received.map((one) => one.type)).toEqual(["message.created"]);
    expect(off.received).toEqual([]);
  });

  it("still sends workspace events to every socket in the workspace, and none in another", async () => {
    const team = await studio();
    const other = await agency("Other");
    const { connect, deliverSince } = hubWithSockets();
    const off = connect("off", team.ws.id, team.off.id);
    const stranger = connect("stranger", other.ws.id, other.ownerId);
    const from = events.length;
    await team.owner.company.create({ name: "Acme" });
    await deliverSince(from);
    expect(off.received.map((one) => one.type)).toEqual(["company.changed"]);
    expect(stranger.received).toEqual([]);
  });

  it("sends a typist's typing to the other readers, and drops typing from anyone who may not post", async () => {
    const team = await studio();
    const { hub, published, connect } = hubWithSockets();
    const owner = connect("owner", team.ws.id, team.ownerId);
    const on = connect("on", team.ws.id, team.on.id);
    const off = connect("off", team.ws.id, team.off.id);
    const client = connect("client", team.ws.id, team.client.id);

    const typing = JSON.stringify({ type: "typing", channelId: team.internal });
    await hub.receive(on.peer, typing);
    expect(owner.received).toEqual([
      {
        type: "typing",
        workspaceId: team.ws.id,
        channelId: team.internal,
        membershipId: team.on.id,
      },
    ]);
    // Not echoed to the typist, nor sent to anyone who cannot read the channel.
    expect(on.received).toEqual([]);
    expect(off.received).toEqual([]);
    expect(client.received).toEqual([]);

    const before = published.length;
    await hub.receive(off.peer, typing);
    await hub.receive(client.peer, JSON.stringify({ type: "typing", channelId: team.withClient }));
    expect(published.length).toBe(before);
    expect(owner.received).toHaveLength(1);
  });

  it("answers ping, and ignores anything else a client sends", async () => {
    const team = await studio();
    const { hub, published, connect } = hubWithSockets();
    const owner = connect("owner", team.ws.id, team.ownerId);
    expect(await hub.receive(owner.peer, "ping")).toBe("pong");
    expect(await hub.receive(owner.peer, "{nonsense")).toBeUndefined();
    expect(
      await hub.receive(owner.peer, JSON.stringify({ type: "message.created", to: ["x"] })),
    ).toBeUndefined();
    expect(published).toEqual([]);
  });

  it("checks only a few typing messages a socket sends at once, whatever channels they name", async () => {
    const team = await studio();
    let checks = 0;
    const counting: typeof database = {
      ...database,
      withWorkspace: (workspaceId, fn, scope) => {
        checks += 1;
        return database.withWorkspace(workspaceId, fn, scope);
      },
    };
    const hub = createHub({ database: counting, publish: async () => {} });
    const peer = {
      id: `flood-${crypto.randomUUID()}`,
      workspaceId: team.ws.id,
      membershipId: team.ownerId,
      send: () => {},
    };
    hub.add(peer);
    for (let i = 0; i < 200; i++) {
      await hub.receive(peer, JSON.stringify({ type: "typing", channelId: crypto.randomUUID() }));
    }
    expect(checks).toBeLessThanOrEqual(5);
  });

  it("delivers a chat event with a malformed or missing address to nobody", async () => {
    const team = await studio();
    const { hub, connect } = hubWithSockets();
    const owner = connect("owner", team.ws.id, team.ownerId);
    await hub.deliver(
      JSON.stringify({ type: "message.created", workspaceId: team.ws.id, to: "everyone" }),
    );
    // A chat event with no address at all is a bug, and goes nowhere rather than everywhere.
    await hub.deliver(JSON.stringify({ type: "message.created", workspaceId: team.ws.id }));
    await hub.deliver(
      JSON.stringify({ type: "typing", workspaceId: team.ws.id, membershipId: "x" }),
    );
    expect(owner.received).toEqual([]);
  });
});
