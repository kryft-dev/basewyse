import { clientRequest, clientRequestPrivate, clientRequestReminder } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vite-plus/test";

import { processClientRequestReminders } from "../src/client-request-worker.ts";
import { createHub } from "../src/hub.ts";
import { agency, closeAll, database, errorCode, events, presetIds } from "./harness.ts";

afterAll(closeAll);

async function setup() {
  const team = await agency("Client requests");
  const { owner } = team;
  const company = await owner.company.create({ name: "Kit Company" });
  const project = await owner.project.create({ name: "Launch", companyId: company.id });
  const assignee = await team.join("assignee", "client", company.id);
  const peer = await team.join("other-contact", "client", company.id);
  const contact = await owner.contact.create({
    companyId: company.id,
    name: "Alex Buyer",
    email: assignee.email,
  });
  const create = () =>
    owner.clientRequest.create({
      title: "Send brand files",
      description: "Please upload approved artwork.",
      privateNotes: "Private staffing plan",
      dueOn: "2027-01-18",
      projectId: project.id,
      companyId: company.id,
      contactId: contact.id,
    });
  return { ...team, company, project, assignee, peer, contact, create };
}

describe("client requests", () => {
  it("lets a project manager choose owners only for managed projects without directory access", async () => {
    const { owner, company, project, assignee, contact, join } = await setup();
    const manager = await join("project-manager", ["project_manager"]);
    await owner.project.addMember({
      projectId: project.id,
      membershipId: manager.id,
      role: "manager",
    });
    const other = await owner.project.create({ name: "Another project", companyId: company.id });
    await owner.project.addMember({
      projectId: other.id,
      membershipId: manager.id,
      role: "viewer",
    });
    const scope = { companyId: company.id, projectId: project.id };

    expect(await errorCode(manager.api.contact.list({ companyId: company.id }))).toBe("FORBIDDEN");
    expect(await errorCode(manager.api.clientRequest.contacts({ companyId: company.id }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(
        manager.api.clientRequest.contacts({
          companyId: company.id,
          projectId: other.id,
        }),
      ),
    ).toBe("FORBIDDEN");
    expect((await manager.api.project.get({ id: other.id })).canCreateClientRequest).toBe(false);
    expect((await manager.api.project.get({ id: project.id })).canCreateClientRequest).toBe(true);
    expect(await manager.api.clientRequest.contacts(scope)).toEqual([
      { id: contact.id, name: contact.name },
    ]);
    const request = await manager.api.clientRequest.create({
      ...scope,
      contactId: contact.id,
      title: "Supply final artwork",
    });
    expect((await assignee.api.portal.home()).clientRequests).toMatchObject([{ id: request.id }]);
  });

  it("shows one outstanding request across views, protects private notes, and clears it on completion", async () => {
    const { owner, ws, company, project, assignee, peer, contact, create, join } = await setup();
    const viewer = await join("viewer", ["client_viewer"], company.id);
    await owner.contact.create({ companyId: company.id, name: "Read only", email: viewer.email });
    const uninvited = await owner.contact.create({
      companyId: company.id,
      name: "Uninvited",
      email: "uninvited@example.com",
    });
    const other = await agency("Different workspace");
    const anotherCompany = await owner.company.create({ name: "Different company" });
    expect(
      await owner.clientRequest.contacts({ companyId: company.id, projectId: project.id }),
    ).toEqual([{ id: contact.id, name: contact.name }]);
    expect(
      await errorCode(
        owner.clientRequest.create({
          companyId: company.id,
          projectId: project.id,
          contactId: uninvited.id,
          title: "Uninvited",
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.clientRequest.create({
          companyId: anotherCompany.id,
          projectId: project.id,
          contactId: contact.id,
          title: "Mismatch",
        }),
      ),
    ).toBe("NOT_FOUND");
    const request = await create();
    const details = { id: request.id, dueOn: "2027-01-18", status: "open" };
    expect((await owner.inbox.list()).clientRequests).toMatchObject([details]);
    expect(await owner.company.get({ id: company.id })).toMatchObject({
      clientRequests: [details],
      waitingCount: 1,
      projects: [{ id: project.id, waitingCount: 1 }],
      lastActivityAt: expect.any(Date),
    });
    expect((await owner.project.get({ id: project.id })).clientRequests).toMatchObject([details]);
    expect((await owner.week.get()).waitingOnClients[0].items).toMatchObject([
      { kind: "request", id: request.id, dueOn: details.dueOn, on: contact.name, canManage: true },
    ]);
    const portalHome = await assignee.api.portal.home();
    const portalProject = await assignee.api.portal.project({ id: project.id });
    expect(portalHome.clientRequests).toEqual(portalProject.clientRequests);
    expect(portalHome.clientRequests).toMatchObject([details]);
    expect(portalHome.projects).toMatchObject([{ id: project.id, waitingCount: 1 }]);
    expect(JSON.stringify(portalHome)).not.toContain("Private staffing plan");
    expect(portalHome.clientRequests[0]).not.toHaveProperty("privateNotes");
    expect(await errorCode(other.owner.clientRequest.get({ id: request.id }))).toBe("NOT_FOUND");
    expect((await peer.api.portal.home()).clientRequests).toEqual([]);
    expect((await peer.api.portal.home()).projects).toMatchObject([
      { id: project.id, waitingCount: 0 },
    ]);
    expect(await errorCode(peer.api.portal.requests.resolve({ id: request.id }))).toBe("NOT_FOUND");
    expect(await errorCode(viewer.api.portal.requests.resolve({ id: request.id }))).toBe(
      "FORBIDDEN",
    );
    expect(await errorCode(assignee.api.clientRequest.get({ id: request.id }))).toBe("FORBIDDEN");

    const raw = await database.withWorkspace(
      ws.id,
      async (tx) => ({
        requests: await tx.select().from(clientRequest),
        privateRows: await tx.select().from(clientRequestPrivate),
        reminders: await tx.select().from(clientRequestReminder),
      }),
      { client: true, clientCompanyId: company.id, membershipId: assignee.id },
    );
    expect(raw.requests.map(({ id }) => id)).toEqual([request.id]);
    expect(raw.privateRows).toEqual([]);
    expect(raw.reminders).toEqual([]);
    const peerRows = await database.withWorkspace(ws.id, (tx) => tx.select().from(clientRequest), {
      client: true,
      clientCompanyId: company.id,
      membershipId: peer.id,
    });
    expect(peerRows).toEqual([]);

    await assignee.api.portal.requests.resolve({ id: request.id });
    expect((await owner.inbox.list()).clientRequests).toEqual([]);
    expect((await owner.week.get()).waitingOnClients).toEqual([]);
    expect(await owner.company.get({ id: company.id })).toMatchObject({
      clientRequests: [],
      waitingCount: 0,
      projects: [{ id: project.id, waitingCount: 0 }],
    });
    expect((await owner.project.get({ id: project.id })).clientRequests).toEqual([]);
    expect((await assignee.api.portal.home()).clientRequests).toEqual([]);
    expect((await assignee.api.portal.project({ id: project.id })).clientRequests).toEqual([]);
    expect(await owner.clientRequest.get({ id: request.id })).toMatchObject({
      status: "resolved",
      resolvedAt: expect.any(Date),
      privateNotes: "Private staffing plan",
    });
    expect(await errorCode(owner.clientRequest.remind({ id: request.id }))).toBe("CONFLICT");
  });

  it("deduplicates reminders across callers and workers, and records skipped and interrupted delivery", async () => {
    const { owner, ws, assignee, create } = await setup();
    const request = await create();
    const nudges = await Promise.all([
      owner.clientRequest.remind({ id: request.id }),
      owner.clientRequest.remind({ id: request.id }),
    ]);
    expect(nudges.map((one) => one.id)).toEqual([nudges[0].id, nudges[0].id]);
    expect(nudges.filter((one) => one.deduplicated)).toHaveLength(1);

    const send = vi.fn(async () => {});
    await Promise.all([
      processClientRequestReminders(database.db, send),
      processClientRequestReminders(database.db, send),
    ]);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      workspaceId: ws.id,
      deliveryId: nudges[0].id,
      workspaceName: "Client requests",
      to: assignee.email,
    });
    expect((await owner.clientRequest.get({ id: request.id })).reminders).toMatchObject([
      { id: nudges[0].id, status: "sent", sentAt: expect.any(Date) },
    ]);

    const resolved = await create();
    await owner.clientRequest.remind({ id: resolved.id });
    await owner.clientRequest.resolve({ id: resolved.id });
    const revoked = await create();
    const interrupted = await create();
    const pending = await owner.clientRequest.remind({ id: interrupted.id });
    await database.withWorkspace(ws.id, (tx) =>
      tx
        .update(clientRequestReminder)
        .set({ status: "sending", nextAttemptAt: sql`now() - interval '1 minute'` })
        .where(eq(clientRequestReminder.id, pending.id)),
    );
    await owner.clientRequest.remind({ id: revoked.id });
    const [portalRole] = await presetIds(owner, "client");
    await owner.role.update({ id: portalRole, permissions: ["portal.channel"] });
    // Each poll handles one reminder for this workspace.
    for (let count = 0; count < 3; count += 1) {
      await processClientRequestReminders(database.db, send);
    }
    expect(send).toHaveBeenCalledTimes(1);
    for (const { id } of [resolved, revoked]) {
      expect((await owner.clientRequest.get({ id })).reminders).toMatchObject([
        { status: "skipped" },
      ]);
    }
    expect((await owner.clientRequest.get({ id: interrupted.id })).reminders).toMatchObject([
      { status: "unconfirmed", sentAt: null },
    ]);
    expect((await assignee.api.portal.home()).clientRequests).toEqual([]);
    expect(await errorCode(assignee.api.portal.requests.resolve({ id: revoked.id }))).toBe(
      "FORBIDDEN",
    );
  });

  it("applies current programme visibility to options, the portal, realtime, and reminders", async () => {
    const { owner, ws, company, project, assignee, peer, contact, create } = await setup();
    const programme = await owner.programme.create({ companyId: company.id, name: "Launches" });
    await owner.project.update({ id: project.id, programmeId: programme.id });
    await owner.programme.setMemberAccess({ membershipId: assignee.id, programmeIds: [] });
    expect(
      await owner.clientRequest.contacts({ companyId: company.id, projectId: project.id }),
    ).toEqual([]);
    await owner.programme.setMemberAccess({
      membershipId: assignee.id,
      programmeIds: [programme.id],
    });
    expect(await owner.clientRequest.contacts({ companyId: company.id })).toEqual([]);
    const request = await create();
    expect((await assignee.api.portal.home()).clientRequests[0].id).toBe(request.id);
    const recipient = vi.fn();
    const another = vi.fn();
    const hub = createHub({ database, publish: async () => {} });
    hub.add({
      id: "assignee",
      workspaceId: ws.id,
      membershipId: assignee.id,
      client: true,
      send: recipient,
    });
    hub.add({ id: "peer", workspaceId: ws.id, membershipId: peer.id, client: true, send: another });
    const published = events.findLast((one) => one.type === "clientRequest.changed" && "to" in one);
    expect(published).toMatchObject({ requestId: request.id, to: [assignee.id] });
    await hub.deliver(JSON.stringify(published));
    expect(recipient).toHaveBeenCalledTimes(1);
    expect(another).not.toHaveBeenCalled();

    await owner.clientRequest.remind({ id: request.id });
    await owner.programme.setMemberAccess({ membershipId: assignee.id, programmeIds: [] });
    expect((await assignee.api.portal.home()).clientRequests).toEqual([]);
    expect(await errorCode(assignee.api.portal.requests.resolve({ id: request.id }))).toBe(
      "NOT_FOUND",
    );
    await hub.deliver(JSON.stringify(published));
    expect(recipient).toHaveBeenCalledTimes(1);
    const send = vi.fn(async () => {});
    await processClientRequestReminders(database.db, send);
    expect(send).not.toHaveBeenCalled();
    expect((await owner.clientRequest.get({ id: request.id })).reminders).toMatchObject([
      { status: "skipped" },
    ]);

    expect(
      await errorCode(
        owner.clientRequest.create({
          companyId: company.id,
          contactId: contact.id,
          title: "Whole company request",
        }),
      ),
    ).toBe("BAD_REQUEST");
    await owner.programme.setMemberAccess({ membershipId: assignee.id, programmeIds: null });
    const standalone = await owner.clientRequest.create({
      companyId: company.id,
      contactId: contact.id,
      title: "Whole company request",
    });
    expect((await owner.company.get({ id: company.id })).clientRequests).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: standalone.id, project: null })]),
    );
    expect((await assignee.api.portal.home()).clientRequests.map(({ id }) => id)).toContain(
      standalone.id,
    );
  });
});
