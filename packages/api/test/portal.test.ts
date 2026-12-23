// The portal and client isolation (CONTEXT.md, Portal; ADR 0003). A client member of one company
// sees that company's projects, sent invoices and client channels, and nothing else: through the
// procedures, the REST API, the socket and row-level security itself. The access matrix checks
// every procedure for a client member, so a new one cannot open to clients by accident.
import {
  channel,
  company,
  contact,
  deal,
  invitation,
  invoice,
  journalLine,
  membership,
  message,
  project,
  projectMember,
  task,
  user,
} from "@basewyse/db/schema";
import { and, eq, ne } from "drizzle-orm";
import { traverseContractProcedures } from "@orpc/server";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { createHub } from "../src/hub.ts";
import { authorizeSocket, openApiHandler, router } from "../src/index.ts";
import {
  agency,
  auth,
  closeAll,
  database,
  errorCode,
  events,
  limiter,
  presetIds,
} from "./harness.ts";

afterAll(closeAll);

const lines = [{ description: "Design", quantity: 2, unitPriceMinor: 10_000 }];

/**
 * A studio with two client companies, X and Y, each with a project, a sent invoice and a client
 * channel with a message in it; a draft for X; a deal and a task; and a client member of each.
 */
async function twoCompanies() {
  const team = await agency("Studio");
  const { owner } = team;
  const staff = await team.join("staff", "staff");
  const x = await owner.company.create({ name: "Xeno" });
  const y = await owner.company.create({ name: "Yarrow" });
  const px = await owner.project.create({ name: "Xeno site", companyId: x.id });
  const py = await owner.project.create({ name: "Yarrow app", companyId: y.id });
  const own = await owner.project.create({ name: "Our own" });
  await owner.project.addMember({ projectId: px.id, membershipId: staff.id });
  const xPage = await owner.project.get({ id: px.id });
  const yPage = await owner.project.get({ id: py.id });
  const xClient = xPage.channels.find((one) => one.kind === "client")!.id;
  const xInternal = xPage.channels.find((one) => one.kind === "project")!.id;
  const yClient = yPage.channels.find((one) => one.kind === "client")!.id;

  const xInvoice = await owner.invoice.create({ companyId: x.id, projectId: px.id, lines });
  await owner.invoice.send({ id: xInvoice.id });
  await owner.payment.record({ invoiceId: xInvoice.id, amountMinor: 5000 });
  const xDraft = await owner.invoice.create({ companyId: x.id, lines });
  const yInvoice = await owner.invoice.create({ companyId: y.id, lines });
  await owner.invoice.send({ id: yInvoice.id });

  await owner.message.send({ channelId: xClient, body: "Hello Xeno" });
  await owner.message.send({ channelId: xInternal, body: "Internal only" });
  await owner.message.send({ channelId: yClient, body: "Hello Yarrow" });
  const theDeal = await owner.deal.create({ title: "Xeno phase 2", companyId: x.id });
  const theTask = await owner.task.create({ title: "Secret task", projectId: px.id });

  const a = await team.join("a", "client", x.id);
  const b = await team.join("b", "client", y.id);
  return {
    ...team,
    staff,
    x,
    y,
    px,
    py,
    own,
    xClient,
    xInternal,
    yClient,
    xInvoice,
    xDraft,
    yInvoice,
    theDeal,
    theTask,
    a,
    b,
  };
}

describe("the portal", () => {
  it("shows a client their company's projects and sent invoices, with what is paid and owed", async () => {
    const { a, x, px, xInvoice, xClient } = await twoCompanies();
    const home = await a.api.portal.home();
    expect(home.company).toEqual({ id: x.id, name: "Xeno" });
    expect(home.projects).toEqual([
      expect.objectContaining({
        id: px.id,
        name: "Xeno site",
        status: "active",
        channelId: xClient,
      }),
    ]);
    expect(home.projects[0].unreadCount).toBe(1);
    expect(home.invoices.map((one) => one.id)).toEqual([xInvoice.id]);
    expect(home.invoices[0]).toMatchObject({
      state: "partly_paid",
      totalMinor: 20_000,
      paidMinor: 5000,
      dueMinor: 15_000,
    });
    expect(home.owed).toEqual([{ currency: "USD", minor: 15_000 }]);

    const page = await a.api.portal.project({ id: px.id });
    expect(page).toMatchObject({ id: px.id, company: { id: x.id }, channelId: xClient });
    expect(page.invoices.map((one) => one.id)).toEqual([xInvoice.id]);
    // No tasks, no team, nothing of the agency's own work.
    expect(Object.keys(page).toSorted()).toEqual(
      [
        "channelId",
        "clientRequests",
        "clientTeam",
        "company",
        "files",
        "id",
        "invoices",
        "lastMessageAt",
        "milestones",
        "name",
        "next",
        "production",
        "productionStage",
        "progress",
        "programme",
        "status",
        "tasks",
        "unreadCount",
        "waitingCount",
      ].toSorted(),
    );

    const shown = await a.api.portal.invoice({ id: xInvoice.id });
    expect(shown).toMatchObject({ number: expect.any(Number), lines: [{ description: "Design" }] });
    expect(shown.payments).toEqual([
      {
        id: expect.any(String),
        amountMinor: 5000,
        receivedOn: expect.any(String),
        method: "bank_transfer",
        receiptUrl: null,
        refundedMinor: 0,
        customerCreditMinor: 0,
      },
    ]);
    expect(shown).not.toHaveProperty("entries");
    expect(shown).not.toHaveProperty("createdBy");
  });

  it("lets a client talk in their client channel, and the agency hears it live", async () => {
    const { a, b, staff, owner, ownerId, xClient, px, join } = await twoCompanies();
    const quiet = await join("Quiet", "staff");
    await owner.project.addMember({ projectId: px.id, membershipId: quiet.id });
    const { channels, others } = await a.api.channel.list();
    expect(channels.map((one) => one.id)).toEqual([xClient]);
    expect(others).toEqual([]);
    const page = await a.api.channel.get({ id: xClient });
    expect(page).toMatchObject({ kind: "client", joined: true, canPost: true });
    // The owner's visible message makes them available in chat. Silent staff are not disclosed.
    expect(page.people.map((one) => one.id).toSorted()).toEqual([ownerId, a.id].toSorted());
    await owner.project.update({ id: px.id, clientTeamVisible: true });
    expect((await a.api.channel.get({ id: xClient })).people.map((one) => one.id)).toContain(
      quiet.id,
    );
    await owner.project.update({ id: px.id, clientTeamVisible: false });
    const history = await a.api.message.list({ channelId: xClient });
    expect(history.messages.map((one) => one.body)).toEqual(["Hello Xeno"]);
    await staff.api.message.send({ channelId: xClient, body: "The latest artwork is in." });
    expect(
      (await a.api.channel.get({ id: xClient })).people.map((one) => one.id).toSorted(),
    ).toEqual([ownerId, staff.id, a.id].toSorted());

    const from = events.length;
    const sent = await a.api.message.send({
      channelId: xClient,
      body: "Thanks, looks great",
      mentionIds: [staff.id, quiet.id, b.id],
    });
    expect(sent.mentions.map((one) => one.id)).toEqual([staff.id]);
    const created = events.slice(from).find((one) => one.type === "message.created");
    expect(created).toBeDefined();
    const to = created && "to" in created ? created.to : [];
    expect(to.toSorted()).toEqual([ownerId, staff.id, quiet.id, a.id].toSorted());
    expect(to).not.toContain(b.id);
    // The staff member sees it in Needs you.
    expect((await staff.api.inbox.list()).mentions[0]).toMatchObject({
      excerpt: "Thanks, looks great",
    });
    await a.api.message.edit({ id: sent.id, body: "Thanks!" });
    await a.api.message.delete({ id: sent.id });
  });

  it("gives the workspace's brand to everyone in it, and lets only owners and admins change it", async () => {
    const { owner, a, staff, ws } = await twoCompanies();
    expect(await a.api.workspace.brand()).toEqual({
      id: ws.id,
      name: "Studio",
      logo: null,
      accentColor: null,
    });
    const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64")}`;
    const changed = await owner.workspace.update({ accentColor: "#7FD1AE", logo: png });
    expect(changed).toMatchObject({ accentColor: "#7fd1ae", logo: png });
    expect((await a.api.workspace.brand()).accentColor).toBe("#7fd1ae");
    await owner.workspace.update({ logo: "https://example.com/logo.png", accentColor: null });
    expect(await a.api.workspace.brand()).toMatchObject({
      logo: "https://example.com/logo.png",
      accentColor: null,
    });
    for (const bad of [
      { accentColor: "#123456" }, // too dark for ink text on it
      { accentColor: "red" },
      { logo: "javascript:alert(1)" },
      { logo: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
      { logo: `data:image/png;base64,${Buffer.from("<html>").toString("base64")}` },
      { name: "" },
    ]) {
      expect(await errorCode(owner.workspace.update(bad))).toBe("BAD_REQUEST");
    }
    expect(await errorCode(staff.api.workspace.update({ name: "Mine" }))).toBe("FORBIDDEN");
    expect(await errorCode(a.api.workspace.update({ name: "Mine" }))).toBe("FORBIDDEN");
  });
});

describe("client isolation", () => {
  it("keeps a client out of another company's projects, invoices and channels, through the API", async () => {
    const { a, py, own, yInvoice, xDraft, yClient, xInternal } = await twoCompanies();
    for (const id of [py.id, own.id]) {
      expect(await errorCode(a.api.portal.project({ id }))).toBe("NOT_FOUND");
    }
    for (const id of [yInvoice.id, xDraft.id]) {
      expect(await errorCode(a.api.portal.invoice({ id }))).toBe("NOT_FOUND");
    }
    for (const channelId of [yClient, xInternal]) {
      expect(await errorCode(a.api.channel.get({ id: channelId }))).toBe("NOT_FOUND");
      expect(await errorCode(a.api.message.list({ channelId }))).toBe("NOT_FOUND");
      expect(await errorCode(a.api.message.send({ channelId, body: "Hi" }))).toBe("NOT_FOUND");
      expect(
        await errorCode(a.api.channel.markRead({ id: channelId, messageId: crypto.randomUUID() })),
      ).toBe("NOT_FOUND");
    }
  });

  it("does the same through the REST API", async () => {
    const { a, py, yInvoice, yClient, xInvoice } = await twoCompanies();
    async function get(path: string) {
      const { response } = await openApiHandler.handle(
        new Request(`http://localhost:3000/api/v1${path}`, { headers: a.headers }),
        {
          prefix: "/api/v1",
          context: {
            headers: a.headers,
            auth,
            database,
            realtime: { publish: async () => {} },
            mail: { sendInvitation: async () => {}, sendInvoiceReminder: async () => {} },
            limiter,
          },
        },
      );
      return response?.status;
    }
    expect(await get("/portal")).toBe(200);
    expect(await get(`/portal/invoices/${xInvoice.id}`)).toBe(200);
    expect(await get(`/portal/invoices/${yInvoice.id}`)).toBe(404);
    expect(await get(`/portal/projects/${py.id}`)).toBe(404);
    expect(await get(`/channels/${yClient}/messages`)).toBe(404);
    for (const path of [
      "/projects",
      "/invoices",
      "/members",
      "/people",
      "/deals",
      "/inbox",
      "/companies",
      "/contacts",
      "/invitations",
    ]) {
      expect(await get(path)).toBe(403);
    }
  });

  it("does the same on the socket: only events addressed to them, and no typing elsewhere", async () => {
    const { owner, a, b, staff, ws, px, xClient, yClient, xInvoice, xDraft } = await twoCompanies();
    const access = await authorizeSocket({
      headers: a.headers,
      auth,
      database,
      trustedOrigins: ["http://localhost:3000"],
    });
    expect(access).toMatchObject({ ok: true, client: true, membershipId: a.id });

    const Received = z.object({ type: z.string() }).loose();
    const received = new Map<string, Array<string>>();
    const hub = createHub({
      database,
      publish: async (event) => hub.deliver(JSON.stringify(event)),
    });
    for (const [who, id, client] of [
      ["a", a.id, true],
      ["b", b.id, true],
      ["staff", staff.id, false],
    ] as const) {
      received.set(who, []);
      hub.add({
        id: `${who}-${crypto.randomUUID()}`,
        workspaceId: ws.id,
        membershipId: id,
        client,
        send: (data) => received.get(who)!.push(Received.parse(JSON.parse(data)).type),
      });
    }
    const from = events.length;
    await owner.task.create({ title: "Another secret", projectId: px.id });
    await owner.deal.create({ title: "Another deal", companyName: "Zed" });
    await owner.project.update({ id: px.id, status: "on_hold" });
    await owner.message.send({ channelId: xClient, body: "For Xeno" });
    await owner.message.send({ channelId: yClient, body: "For Yarrow" });
    await owner.invoice.update({ id: xDraft.id, notes: "Still a draft" });
    await owner.payment.record({ invoiceId: xInvoice.id, amountMinor: 100 });
    for (const event of events.slice(from)) {
      await hub.deliver(JSON.stringify(event));
    }
    expect(received.get("staff")).toEqual(
      expect.arrayContaining([
        "task.changed",
        "deal.changed",
        "project.changed",
        "message.created",
      ]),
    );
    // Clients hear about their own project, channel and sent invoice, never tasks, deals, drafts
    // or the other company.
    expect(received.get("a")).toEqual(["project.changed", "message.created", "invoice.changed"]);
    expect(received.get("b")).toEqual(["message.created"]);

    // Typing goes only where the typist may post.
    const peer = {
      id: "a-typing",
      workspaceId: ws.id,
      membershipId: a.id,
      client: true,
      send: () => {},
    };
    hub.add(peer);
    const before = received.get("b")!.length;
    await hub.receive(peer, JSON.stringify({ type: "typing", channelId: yClient }));
    expect(received.get("b")).toHaveLength(before);
    await hub.receive(peer, JSON.stringify({ type: "typing", channelId: xClient }));
    expect(received.get("staff")).toContain("typing");
    expect(received.get("b")).toHaveLength(before);
  });

  it("does the same in row-level security, for a query that forgot to check", async () => {
    const { ws, owner, x, y, px, xInvoice, xClient, xInternal, a, b } = await twoCompanies();
    await owner.contact.create({ companyId: x.id, name: "Contact for Xeno" });
    await owner.contact.create({ companyId: y.id, name: "Contact for Yarrow" });
    const asClient = <T>(
      companyId: string | null,
      fn: Parameters<typeof database.withWorkspace<T>>[1],
    ) =>
      database.withWorkspace(ws.id, fn, {
        client: true,
        clientCompanyId: companyId,
        membershipId: companyId === y.id ? b.id : a.id,
      });

    const seen = await asClient(x.id, async (tx) => ({
      companies: await tx.select({ id: company.id }).from(company),
      contacts: await tx.select({ id: contact.id }).from(contact),
      projects: await tx.select({ id: project.id }).from(project),
      invoices: await tx.select({ id: invoice.id }).from(invoice),
      channels: await tx.select({ id: channel.id }).from(channel),
      messages: await tx.select({ body: message.body }).from(message),
      tasks: await tx.select({ id: task.id }).from(task),
      deals: await tx.select({ id: deal.id }).from(deal),
      invitations: await tx.select({ id: invitation.id }).from(invitation),
      onProjects: await tx.select({ id: projectMember.projectId }).from(projectMember),
      ledgerLines: await tx.select({ id: journalLine.id }).from(journalLine),
      clients: await tx
        .select({ id: membership.id })
        .from(membership)
        .where(eq(membership.role, "client")),
      emails: await tx.select({ email: user.email }).from(user),
    }));
    expect(seen.companies).toEqual([{ id: x.id }]);
    expect(seen.contacts).toEqual([]);
    expect(seen.projects).toEqual([{ id: px.id }]);
    expect(seen.invoices).toEqual([{ id: xInvoice.id }]);
    expect(seen.channels).toEqual([{ id: xClient }]);
    expect(seen.messages.map((one) => one.body)).toEqual(["Hello Xeno"]);
    expect(seen.tasks).toEqual([]);
    expect(seen.deals).toEqual([]);
    expect(seen.invitations).toEqual([]);
    expect(seen.onProjects).toEqual([]);
    // The sending entry and the payment's, two lines each: their own invoice's, nothing more.
    expect(seen.ledgerLines).toHaveLength(4);
    expect(seen.clients).toEqual([{ id: a.id }]);
    expect(seen.emails.some((one) => one.email.startsWith("b-"))).toBe(false);
    expect(seen.channels).not.toContainEqual({ id: xInternal });

    // A client writes only where they may: not into another company's channel.
    const [them] = await database.db
      .select({ id: channel.id })
      .from(channel)
      .where(
        and(eq(channel.workspaceId, ws.id), eq(channel.kind, "client"), ne(channel.id, xClient)),
      );
    const written = await asClient(x.id, (tx) =>
      tx
        .insert(message)
        .values({ workspaceId: ws.id, channelId: them.id, authorId: a.id, body: "Sneaky" }),
    ).then(
      () => "no error",
      (error: unknown) => {
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        return cause instanceof Error ? cause.message : String(cause);
      },
    );
    expect(written).toMatch(/row-level security/);

    // Y's client sees Y; a client with no company sees no company's anything.
    const ys = await asClient(y.id, (tx) => tx.select({ id: company.id }).from(company));
    expect(ys).toEqual([{ id: y.id }]);
    const none = await asClient(null, async (tx) => ({
      projects: await tx.select({ id: project.id }).from(project),
      channels: await tx.select({ id: channel.id }).from(channel),
      invoices: await tx.select({ id: invoice.id }).from(invoice),
    }));
    expect(none).toEqual({ projects: [], channels: [], invoices: [] });

    // Everyone who does the work is not narrowed at all.
    const staffView = await database.withWorkspace(ws.id, (tx) =>
      tx.select({ id: project.id }).from(project),
    );
    expect(staffView.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------
// The access matrix: every procedure, called as a client member of company X.

/** What a client member gets from each procedure. Every procedure must be listed. */
const CLIENT_MAY = new Set([
  "me",
  "setName",
  "workspace.create",
  "workspace.list",
  "workspace.setActive",
  "workspace.brand",
  "invitation.pending",
  "channel.list",
  "channel.get",
  "channel.markRead",
  "message.get",
  "message.list",
  "message.send",
  "message.edit",
  "message.delete",
  "portal.home",
  "portal.files",
  "portal.project",
  "portal.projectFile",
  "portal.requests.resolve",
  "portal.invoice",
  "portal.printLink",
  "print.invoice",
  "portal.documents.list",
  "portal.documents.get",
  "portal.documents.pdf",
  "portal.documents.link",
  "message.sendFile",
  "message.attachment",
  "portal.approvals.list",
  "portal.approvals.get",
  "portal.approvals.file",
  "portal.approvals.decide",
]);

/** Every procedure's path in the router, such as `invoice.send`. */
function procedurePaths() {
  const paths: Array<string> = [];
  traverseContractProcedures({ router, path: [] }, ({ path }) => paths.push(path.join(".")));
  return paths;
}

describe("the access matrix for client members", () => {
  it("allows a client only the portal, their client channels and their own account", async () => {
    const f = await twoCompanies();
    const { a, ws } = f;
    const api = a.api;
    const general = await f.owner.channel.list().then((list) => list.channels[0].id);
    const mine = await api.message.send({ channelId: f.xClient, body: "Mine" });
    const inviteEmail = `matrix-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const staffRoles = await presetIds(f.owner, "staff");
    const pending = await f.owner.invitation.create({ email: inviteEmail, roleIds: staffRoles });
    const ownContact = await f.owner.contact.create({ companyId: f.x.id, name: "Xeno contact" });
    const deal = f.theDeal.id;
    const task = f.theTask.id;
    const milestone = await f.owner.projectMilestone.create({
      projectId: f.px.id,
      kind: "completion",
      title: "Handover",
      published: true,
    });
    const sharedFile = await f.owner.projectFile.upload({
      projectId: f.px.id,
      milestoneId: milestone.id,
      file: new File(["Shared"], "handover.txt"),
      shared: true,
    });
    // A production on the client's project, with a preview the client is asked to approve.
    const { projectId: production } = await f.owner.production.create({ projectId: f.px.id });
    const preview = await f.owner.asset.upload({
      projectId: production,
      file: new File([new Uint8Array([1])], "preview.mp4", { type: "video/mp4" }),
    });
    const asked = await f.owner.approval.request({
      projectId: production,
      kind: "preview",
      title: "Preview",
      assetId: preview.id,
      approverId: a.id,
    });
    // A document sent to the client's company, from a starter template.
    const [nda] = await f.owner.template.addStarters({ keys: ["nda"] });
    const ndaDoc = await f.owner.document.create({
      templateVersionId: nda.latestVersionId,
      companyId: f.x.id,
      fields: { "effective-date": "2026-12-04", purpose: "talk", "governing-law": "England" },
    });
    const issued = await f.owner.document.send({ id: ndaDoc.id });
    const sent = { id: ndaDoc.id, templateId: nda.id, versionId: nda.latestVersionId };
    const requestContact = await f.owner.contact.create({
      companyId: f.x.id,
      name: "Portal contact",
      email: a.email,
    });
    const request = await f.owner.clientRequest.create({
      companyId: f.x.id,
      projectId: f.px.id,
      contactId: requestContact.id,
      title: "Confirm details",
    });

    /** Each procedure, called with a valid input, so only access decides the answer. */
    const calls = new Map<string, () => Promise<string>>([
      ["me", () => errorCode(api.me())],
      ["setName", () => errorCode(api.setName({ name: "Mia" }))],
      ["workspace.list", () => errorCode(api.workspace.list())],
      ["workspace.setActive", () => errorCode(api.workspace.setActive({ workspaceId: ws.id }))],
      ["workspace.brand", () => errorCode(api.workspace.brand())],
      ["workspace.update", () => errorCode(api.workspace.update({ name: "Taken over" }))],
      ["inbox.list", () => errorCode(api.inbox.list())],
      [
        "inbox.dismissClientAsk",
        () => errorCode(api.inbox.dismissClientAsk({ messageId: mine.id })),
      ],
      [
        "inbox.convertClientAsk",
        () => errorCode(api.inbox.convertClientAsk({ messageId: mine.id })),
      ],
      ["myWork.list", () => errorCode(api.myWork.list())],
      ["myWork.done", () => errorCode(api.myWork.done())],
      ["week.get", () => errorCode(api.week.get())],
      ["member.list", () => errorCode(api.member.list())],
      ["member.remove", () => errorCode(api.member.remove({ id: f.staff.id }))],
      ["member.people", () => errorCode(api.member.people())],
      [
        "member.setRoles",
        () => errorCode(api.member.setRoles({ id: f.staff.id, roleIds: staffRoles })),
      ],
      ["member.setOwner", () => errorCode(api.member.setOwner({ id: a.id, owner: true }))],
      ["role.catalogue", () => errorCode(api.role.catalogue())],
      ["role.list", () => errorCode(api.role.list())],
      [
        "role.update",
        () => errorCode(api.role.update({ id: staffRoles[0], permissions: ["deal.view.all"] })),
      ],
      ["role.reset", () => errorCode(api.role.reset({ id: staffRoles[0] }))],
      ["role.create", () => errorCode(api.role.create({ name: "Mine" }))],
      ["invitation.pending", () => errorCode(api.invitation.pending())],
      ["invitation.accept", () => errorCode(api.invitation.accept({ id: pending.id }))],
      ["invitation.list", () => errorCode(api.invitation.list())],
      [
        "invitation.create",
        () => errorCode(api.invitation.create({ email: "x@example.com", roleIds: staffRoles })),
      ],
      ["invitation.resend", () => errorCode(api.invitation.resend({ id: pending.id }))],
      ["invitation.cancel", () => errorCode(api.invitation.cancel({ id: pending.id }))],
      ["portal.home", () => errorCode(api.portal.home())],
      ["portal.files", () => errorCode(api.portal.files())],
      ["portal.project", () => errorCode(api.portal.project({ id: f.px.id }))],
      ["portal.projectFile", () => errorCode(api.portal.projectFile({ id: sharedFile.id }))],
      ["portal.requests.resolve", () => errorCode(api.portal.requests.resolve({ id: request.id }))],
      [
        "clientRequest.contacts",
        () => errorCode(api.clientRequest.contacts({ companyId: f.x.id })),
      ],
      [
        "clientRequest.create",
        () =>
          errorCode(
            api.clientRequest.create({
              companyId: f.x.id,
              contactId: requestContact.id,
              title: "Cannot create",
            }),
          ),
      ],
      ["clientRequest.get", () => errorCode(api.clientRequest.get({ id: request.id }))],
      ["clientRequest.remind", () => errorCode(api.clientRequest.remind({ id: request.id }))],
      ["clientRequest.resolve", () => errorCode(api.clientRequest.resolve({ id: request.id }))],
      ["portal.invoice", () => errorCode(api.portal.invoice({ id: f.xInvoice.id }))],
      ["portal.pay", () => errorCode(api.portal.pay({ id: f.xInvoice.id }))],
      ["company.list", () => errorCode(api.company.list())],
      ["company.get", () => errorCode(api.company.get({ id: f.x.id }))],
      [
        "company.updateOwner",
        () => errorCode(api.company.updateOwner({ id: f.x.id, ownerId: null })),
      ],
      ["company.owed", () => errorCode(api.company.owed())],
      ["company.create", () => errorCode(api.company.create({ name: "Another" }))],
      ["programme.list", () => errorCode(api.programme.list({ companyId: f.x.id }))],
      [
        "programme.create",
        () => errorCode(api.programme.create({ companyId: f.x.id, name: "Mine" })),
      ],
      ["programme.update", () => errorCode(api.programme.update({ id: f.x.id, name: "Mine" }))],
      [
        "programme.memberAccess",
        () => errorCode(api.programme.memberAccess({ companyId: f.x.id })),
      ],
      [
        "programme.setMemberAccess",
        () => errorCode(api.programme.setMemberAccess({ membershipId: a.id, programmeIds: [] })),
      ],
      ["contact.list", () => errorCode(api.contact.list({ companyId: f.x.id }))],
      ["contact.get", () => errorCode(api.contact.get({ id: ownContact.id }))],
      ["contact.create", () => errorCode(api.contact.create({ companyId: f.x.id, name: "Mine" }))],
      ["contact.update", () => errorCode(api.contact.update({ id: ownContact.id, name: "Mine" }))],
      ["project.list", () => errorCode(api.project.list())],
      ["project.get", () => errorCode(api.project.get({ id: f.px.id }))],
      [
        "projectMilestone.create",
        () =>
          errorCode(
            api.projectMilestone.create({ projectId: f.px.id, kind: "billing", title: "Mine" }),
          ),
      ],
      [
        "projectMilestone.update",
        () => errorCode(api.projectMilestone.update({ id: milestone.id, title: "Mine" })),
      ],
      [
        "projectFile.upload",
        () =>
          errorCode(
            api.projectFile.upload({ projectId: f.px.id, file: new File(["Mine"], "mine.txt") }),
          ),
      ],
      [
        "projectFile.setShared",
        () => errorCode(api.projectFile.setShared({ id: sharedFile.id, shared: false })),
      ],
      ["projectFile.download", () => errorCode(api.projectFile.download({ id: sharedFile.id }))],
      ["project.create", () => errorCode(api.project.create({ name: "Mine", companyId: f.x.id }))],
      ["project.update", () => errorCode(api.project.update({ id: f.px.id, status: "done" }))],
      [
        "project.addUpdate",
        () => errorCode(api.project.addUpdate({ id: f.px.id, health: "on_track", body: "Mine" })),
      ],
      [
        "project.addMember",
        () => errorCode(api.project.addMember({ projectId: f.px.id, membershipId: a.id })),
      ],
      [
        "project.removeMember",
        () => errorCode(api.project.removeMember({ projectId: f.px.id, membershipId: f.staff.id })),
      ],
      ["task.get", () => errorCode(api.task.get({ id: task }))],
      ["task.eligiblePeople", () => errorCode(api.task.eligiblePeople({ taskId: task }))],
      ["task.create", () => errorCode(api.task.create({ title: "Mine" }))],
      ["task.setAssignees", () => errorCode(api.task.setAssignees({ id: task, assigneeIds: [] }))],
      ["task.claim", () => errorCode(api.task.claim({ id: task }))],
      ["task.update", () => errorCode(api.task.update({ id: task, title: "Mine" }))],
      ["task.setStatus", () => errorCode(api.task.setStatus({ id: task, status: "doing" }))],
      ["task.complete", () => errorCode(api.task.complete({ id: task }))],
      ["deal.list", () => errorCode(api.deal.list())],
      ["deal.get", () => errorCode(api.deal.get({ id: deal }))],
      ["deal.create", () => errorCode(api.deal.create({ title: "Mine", companyId: f.x.id }))],
      ["deal.update", () => errorCode(api.deal.update({ id: deal, title: "Mine" }))],
      ["deal.move", () => errorCode(api.deal.move({ id: deal, stageId: deal }))],
      ["deal.win", () => errorCode(api.deal.win({ id: deal }))],
      ["deal.lose", () => errorCode(api.deal.lose({ id: deal, reason: "Mine" }))],
      ["channel.list", () => errorCode(api.channel.list())],
      ["channel.get", () => errorCode(api.channel.get({ id: f.xClient }))],
      ["channel.create", () => errorCode(api.channel.create({ name: "mine" }))],
      ["channel.openDirect", () => errorCode(api.channel.openDirect({ memberIds: [f.ownerId] }))],
      ["channel.join", () => errorCode(api.channel.join({ id: general }))],
      ["channel.leave", () => errorCode(api.channel.leave({ id: general }))],
      [
        "channel.addMember",
        () => errorCode(api.channel.addMember({ id: general, membershipId: a.id })),
      ],
      [
        "channel.markRead",
        () => errorCode(api.channel.markRead({ id: f.xClient, messageId: mine.id })),
      ],
      ["message.get", () => errorCode(api.message.get({ channelId: f.xClient, id: mine.id }))],
      ["message.list", () => errorCode(api.message.list({ channelId: f.xClient }))],
      ["message.flagAsk", () => errorCode(api.message.flagAsk({ id: mine.id }))],
      [
        "channel.createProgramme",
        () => errorCode(api.channel.createProgramme({ programmeId: f.x.id })),
      ],
      ["message.send", () => errorCode(api.message.send({ channelId: f.xClient, body: "Hello" }))],
      ["message.edit", () => errorCode(api.message.edit({ id: mine.id, body: "Edited" }))],
      ["message.delete", () => errorCode(api.message.delete({ id: mine.id }))],
      ["money.summary", () => errorCode(api.money.summary())],
      ["invoice.list", () => errorCode(api.invoice.list({}))],
      ["invoice.get", () => errorCode(api.invoice.get({ id: f.xInvoice.id }))],
      [
        "invoice.deliveryPreview",
        () => errorCode(api.invoice.deliveryPreview({ id: f.xDraft.id })),
      ],
      ["invoice.retryDelivery", () => errorCode(api.invoice.retryDelivery({ id: f.xInvoice.id }))],
      ["invoice.printLink", () => errorCode(api.invoice.printLink({ id: f.xInvoice.id }))],
      ["portal.printLink", () => errorCode(api.portal.printLink({ id: f.xInvoice.id }))],
      [
        "print.invoice",
        async () => {
          const { path } = await api.portal.printLink({ id: f.xInvoice.id });
          return errorCode(api.print.invoice({ token: path.split("/").at(-1)! }));
        },
      ],
      ["invoice.create", () => errorCode(api.invoice.create({ companyId: f.x.id, lines }))],
      ["invoice.dealOptions", () => errorCode(api.invoice.dealOptions({ companyId: f.x.id }))],
      ["invoice.update", () => errorCode(api.invoice.update({ id: f.xDraft.id, notes: "Mine" }))],
      ["invoice.send", () => errorCode(api.invoice.send({ id: f.xDraft.id }))],
      ["invoice.void", () => errorCode(api.invoice.void({ id: f.xInvoice.id, reason: "Mine" }))],
      ["invoice.remind", () => errorCode(api.invoice.remind({ id: f.xInvoice.id }))],
      [
        "payment.record",
        () => errorCode(api.payment.record({ invoiceId: f.xInvoice.id, amountMinor: 1 })),
      ],
      // Templates, parties, documents and records: the agency's, never a client's. The client here
      // is a contributor, who sees their company's documents in the portal but does not sign.
      ["template.list", () => errorCode(api.template.list())],
      ["template.get", () => errorCode(api.template.get({ id: sent.templateId }))],
      ["template.addStarters", () => errorCode(api.template.addStarters({}))],
      [
        "template.create",
        () => errorCode(api.template.create({ key: "mine", name: "Mine", source: "x" })),
      ],
      ["template.update", () => errorCode(api.template.update({ id: sent.templateId, name: "X" }))],
      [
        "template.addVersion",
        () => errorCode(api.template.addVersion({ id: sent.templateId, source: "x", fields: [] })),
      ],
      ["template.preview", () => errorCode(api.template.preview({ versionId: sent.versionId }))],
      ["template.previewStarter", () => errorCode(api.template.previewStarter({ key: "invoice" }))],
      ["template.files.list", () => errorCode(api.template.files.list())],
      ["template.files.get", () => errorCode(api.template.files.get({ id: sent.templateId }))],
      [
        "template.files.put",
        () => errorCode(api.template.files.put({ path: "lib/x.typ", file: new Blob(["x"]) })),
      ],
      [
        "template.files.remove",
        () => errorCode(api.template.files.remove({ id: sent.templateId })),
      ],
      ["party.list", () => errorCode(api.party.list({}))],
      ["party.get", () => errorCode(api.party.get({ id: f.x.id }))],
      ["party.update", () => errorCode(api.party.update({ id: f.x.id, country: "GB" }))],
      ["party.countryRules", () => errorCode(api.party.countryRules({ country: "GB" }))],
      ["party.restricted.list", () => errorCode(api.party.restricted.list({ companyId: f.x.id }))],
      [
        "party.restricted.add",
        () =>
          errorCode(
            api.party.restricted.add({
              companyId: f.x.id,
              kind: "tax",
              label: "VAT",
              value: "1",
              reason: "Mine",
            }),
          ),
      ],
      ["audit.list", () => errorCode(api.audit.list({}))],
      ["document.list", () => errorCode(api.document.list({}))],
      ["document.get", () => errorCode(api.document.get({ id: sent.id }))],
      [
        "document.create",
        () => errorCode(api.document.create({ templateVersionId: sent.versionId })),
      ],
      [
        "document.upload",
        () =>
          errorCode(api.document.upload({ title: "Mine", file: new File(["%PDF-1.4"], "x.pdf") })),
      ],
      ["document.update", () => errorCode(api.document.update({ id: sent.id, title: "Mine" }))],
      [
        "document.setSigners",
        () => errorCode(api.document.setSigners({ id: sent.id, signers: [{ side: "agency" }] })),
      ],
      ["document.requestReview", () => errorCode(api.document.requestReview({ id: sent.id }))],
      ["document.review", () => errorCode(api.document.review({ id: sent.id, flag: "green" }))],
      ["document.comment", () => errorCode(api.document.comment({ id: sent.id, body: "Mine" }))],
      ["document.remind", () => errorCode(api.document.remind({ id: sent.id }))],
      ["document.send", () => errorCode(api.document.send({ id: sent.id }))],
      ["document.withdraw", () => errorCode(api.document.withdraw({ id: sent.id }))],
      [
        "document.sign",
        () =>
          errorCode(
            api.document.sign({
              id: sent.id,
              expectedVersionId: issued.versions[0].id,
              typedName: "Mia",
              consent: true,
            }),
          ),
      ],
      [
        "document.uploadSigned",
        () =>
          errorCode(
            api.document.uploadSigned({ id: sent.id, file: new File(["%PDF-1.4"], "x.pdf") }),
          ),
      ],
      ["document.void", () => errorCode(api.document.void({ id: sent.id, reason: "Mine" }))],
      ["document.expire", () => errorCode(api.document.expire({ id: sent.id }))],
      ["document.remove", () => errorCode(api.document.remove({ id: sent.id }))],
      ["document.pdf", () => errorCode(api.document.pdf({ id: sent.id }))],
      ["document.link", () => errorCode(api.document.link({ id: sent.id }))],
      ["document.fromDeal", () => errorCode(api.document.fromDeal({ dealId: deal }))],
      ["document.toSow", () => errorCode(api.document.toSow({ id: sent.id }))],
      ["portal.documents.list", () => errorCode(api.portal.documents.list())],
      ["portal.documents.get", () => errorCode(api.portal.documents.get({ id: sent.id }))],
      ["portal.documents.pdf", () => errorCode(api.portal.documents.pdf({ id: sent.id }))],
      ["portal.documents.link", () => errorCode(api.portal.documents.link({ id: sent.id }))],
      [
        "portal.documents.sign",
        () =>
          errorCode(
            api.portal.documents.sign({
              id: sent.id,
              expectedVersionId: issued.versions[0].id,
              typedName: "Mia",
              consent: true,
            }),
          ),
      ],
      ["records.profile.get", () => errorCode(api.records.profile.get({}))],
      [
        "records.profile.set",
        () =>
          errorCode(
            api.records.profile.set({ key: "name", value: "Mine", validFrom: "2026-01-01" }),
          ),
      ],
      ["records.files.list", () => errorCode(api.records.files.list({ archived: false }))],
      [
        "records.files.upload",
        () =>
          errorCode(api.records.files.upload({ title: "Mine", file: new File(["x"], "x.pdf") })),
      ],
      ["records.files.download", () => errorCode(api.records.files.download({ id: sent.id }))],
      [
        "records.files.archive",
        () => errorCode(api.records.files.archive({ id: sent.id, archived: true })),
      ],
      ["records.resolutions.list", () => errorCode(api.records.resolutions.list())],
      [
        "records.resolutions.create",
        () => errorCode(api.records.resolutions.create({ title: "Mine", passedOn: "2026-01-01" })),
      ],
      ["records.policies.list", () => errorCode(api.records.policies.list())],
      [
        "records.policies.publish",
        () =>
          errorCode(
            api.records.policies.publish({
              key: "mine",
              title: "Mine",
              body: "Mine",
              effectiveOn: "2026-01-01",
            }),
          ),
      ],
      [
        "records.policies.acknowledge",
        () => errorCode(api.records.policies.acknowledge({ versionId: sent.versionId })),
      ],
      // Finance: the agency's books, never a client's.
      ["finance.settings", () => errorCode(api.finance.settings())],
      ["finance.setup", () => errorCode(api.finance.setup({ reportingCurrency: "EUR" }))],
      ["fx.list", () => errorCode(api.fx.list())],
      ["fx.set", () => errorCode(api.fx.set({ currency: "EUR", on: "2026-01-01", rate: "1.1" }))],
      ["fx.remove", () => errorCode(api.fx.remove({ id: f.x.id }))],
      ["ledger.accounts.list", () => errorCode(api.ledger.accounts.list())],
      [
        "ledger.accounts.memberLiabilities",
        () => errorCode(api.ledger.accounts.memberLiabilities()),
      ],
      [
        "ledger.accounts.mapMember",
        () =>
          errorCode(
            api.ledger.accounts.mapMember({
              id: f.x.id,
              memberId: null,
              expectedMemberId: null,
              reason: "Wrong account",
            }),
          ),
      ],
      [
        "ledger.accounts.memberMappingHistory",
        () => errorCode(api.ledger.accounts.memberMappingHistory({ id: f.x.id })),
      ],
      ["ledger.accounts.seed", () => errorCode(api.ledger.accounts.seed({}))],
      [
        "ledger.accounts.create",
        () => errorCode(api.ledger.accounts.create({ path: "Assets:Mine" })),
      ],
      [
        "ledger.accounts.update",
        () => errorCode(api.ledger.accounts.update({ id: f.x.id, name: "X" })),
      ],
      ["ledger.entries.list", () => errorCode(api.ledger.entries.list())],
      ["ledger.entries.get", () => errorCode(api.ledger.entries.get({ id: f.x.id }))],
      [
        "ledger.reconciliation.preview",
        () => errorCode(api.ledger.reconciliation.preview({ accountId: f.x.id, csv: "" })),
      ],
      [
        "ledger.reconciliation.import",
        () => errorCode(api.ledger.reconciliation.import({ accountId: f.x.id, csv: "" })),
      ],
      [
        "ledger.reconciliation.list",
        () => errorCode(api.ledger.reconciliation.list({ accountId: f.x.id })),
      ],
      [
        "ledger.reconciliation.candidates",
        () => errorCode(api.ledger.reconciliation.candidates({ rowId: f.x.id })),
      ],
      [
        "ledger.reconciliation.match",
        () =>
          errorCode(
            api.ledger.reconciliation.match({
              rowId: f.x.id,
              allocations: [{ lineId: f.x.id, amountMinor: 1 }],
            }),
          ),
      ],
      [
        "ledger.reconciliation.unmatch",
        () => errorCode(api.ledger.reconciliation.unmatch({ rowId: f.x.id })),
      ],
      [
        "ledger.post",
        () =>
          errorCode(
            api.ledger.post({
              postedOn: "2026-01-01",
              memo: "Mine",
              lines: [
                { accountId: f.x.id, currency: "USD", amountMinor: 1 },
                { accountId: f.x.id, currency: "USD", amountMinor: -1 },
              ],
            }),
          ),
      ],
      ["ledger.reverse", () => errorCode(api.ledger.reverse({ id: f.x.id, reason: "Mine" }))],
      [
        "ledger.receipts.add",
        () =>
          errorCode(
            api.ledger.receipts.add({
              id: f.x.id,
              files: [new File(["x"], "x.pdf", { type: "application/pdf" })],
            }),
          ),
      ],
      ["ledger.receipts.get", () => errorCode(api.ledger.receipts.get({ id: f.x.id }))],
      ["ledger.receipts.remove", () => errorCode(api.ledger.receipts.remove({ id: f.x.id }))],
      ["period.list", () => errorCode(api.period.list())],
      ["period.close", () => errorCode(api.period.close({ month: "2026-01" }))],
      ["period.reopen", () => errorCode(api.period.reopen({ month: "2026-01", reason: "Mine" }))],
      ["invoice.recognise", () => errorCode(api.invoice.recognise({ id: f.xInvoice.id }))],
      ["expense.list", () => errorCode(api.expense.list())],
      ["expense.get", () => errorCode(api.expense.get({ id: f.x.id }))],
      [
        "expense.submit",
        () =>
          errorCode(
            api.expense.submit({
              spentOn: "2026-01-01",
              vendor: "Mine",
              currency: "USD",
              totalMinor: 1,
              receipt: new File(["x"], "x.pdf", { type: "application/pdf" }),
            }),
          ),
      ],
      ["expense.approve", () => errorCode(api.expense.approve({ id: f.x.id }))],
      ["expense.reject", () => errorCode(api.expense.reject({ id: f.x.id, reason: "No" }))],
      ["expense.reimburse", () => errorCode(api.expense.reimburse({ id: f.x.id }))],
      ["expense.receipt", () => errorCode(api.expense.receipt({ id: f.x.id }))],
      ["bill.list", () => errorCode(api.bill.list())],
      [
        "bill.create",
        () =>
          errorCode(
            api.bill.create({
              vendor: "Mine",
              issuedOn: "2026-01-01",
              dueOn: "2026-01-02",
              currency: "USD",
              totalMinor: 1,
              accountId: f.x.id,
            }),
          ),
      ],
      ["bill.pay", () => errorCode(api.bill.pay({ id: f.x.id }))],
      ["subscription.list", () => errorCode(api.subscription.list())],
      [
        "subscription.save",
        () =>
          errorCode(
            api.subscription.save({
              vendor: "Mine",
              currency: "USD",
              amountMinor: 1,
              nextOn: "2026-01-01",
            }),
          ),
      ],
      ["subscription.remove", () => errorCode(api.subscription.remove({ id: f.x.id }))],
      ["tax.packs", () => errorCode(api.tax.packs())],
      ["tax.summary", () => errorCode(api.tax.summary())],
      [
        "tax.withholding",
        () => errorCode(api.tax.withholding({ code: "wht_services", amountMinor: 1 })),
      ],
      ["tax.setStatus", () => errorCode(api.tax.setStatus({ companyId: f.x.id, status: "filer" }))],
      ["tax.deposit", () => errorCode(api.tax.deposit({ amountMinor: 1, reference: "Mine" }))],
      ["tax.createTasks", () => errorCode(api.tax.createTasks({}))],
      ["report.overview", () => errorCode(api.report.overview())],
      ["report.statement", () => errorCode(api.report.statement({ kind: "pl" }))],
      ["report.aging", () => errorCode(api.report.aging())],
      ["report.routes", () => errorCode(api.report.routes())],
      ["report.people", () => errorCode(api.report.people())],
      ["report.target", () => errorCode(api.report.target())],
      ["target.set", () => errorCode(api.target.set({ year: 2026, amountMinor: 1 }))],
      [
        "invoice.writeOff",
        () => errorCode(api.invoice.writeOff({ id: f.xInvoice.id, reason: "Mine" })),
      ],
      ["export.statement", () => errorCode(api.export.statement({ kind: "pl" }))],
      ["export.journal", () => errorCode(api.export.journal({}))],
      [
        "ledger.import.journal",
        () => errorCode(api.ledger.import.journal({ files: [{ name: "x.journal", text: "" }] })),
      ],
      // FINANCE-MATRIX-END
      ["pipeline.get", () => errorCode(api.pipeline.get())],
      [
        "pipeline.saveStages",
        () => errorCode(api.pipeline.saveStages({ open: [{ name: "Mine", probability: 1 }] })),
      ],
      ["pipeline.saveLostReasons", () => errorCode(api.pipeline.saveLostReasons({ reasons: [] }))],
      ["source.list", () => errorCode(api.source.list())],
      ["source.save", () => errorCode(api.source.save({ sources: [] }))],
      ["lead.list", () => errorCode(api.lead.list())],
      ["lead.get", () => errorCode(api.lead.get({ id: deal }))],
      ["lead.create", () => errorCode(api.lead.create({ name: "Mine" }))],
      ["lead.update", () => errorCode(api.lead.update({ id: deal, name: "Mine" }))],
      ["lead.assign", () => errorCode(api.lead.assign({ id: deal, ownerId: null }))],
      ["lead.check", () => errorCode(api.lead.check({ id: deal, checks: {} }))],
      ["lead.disqualify", () => errorCode(api.lead.disqualify({ id: deal, reason: "Mine" }))],
      ["lead.reopen", () => errorCode(api.lead.reopen({ id: deal }))],
      ["lead.convert", () => errorCode(api.lead.convert({ id: deal }))],
      [
        "lead.promoteContact",
        () => errorCode(api.lead.promoteContact({ id: deal, contactId: ownContact.id })),
      ],
      [
        "outreach.log",
        () => errorCode(api.outreach.log({ dealId: deal, channel: "email", direction: "in" })),
      ],
      ["outreach.list", () => errorCode(api.outreach.list())],
      ["outreach.proof", () => errorCode(api.outreach.proof({ id: deal }))],
      ["sales.settings", () => errorCode(api.sales.settings())],
      ["sales.updateSettings", () => errorCode(api.sales.updateSettings({ briefDailyCap: 1 }))],
      [
        "brief.create",
        () => errorCode(api.brief.create({ leadId: deal, summary: "Mine", body: "Mine" })),
      ],
      ["brief.list", () => errorCode(api.brief.list())],
      ["brief.done", () => errorCode(api.brief.done({ id: deal }))],
      ["commission.rules", () => errorCode(api.commission.rules())],
      [
        "commission.setRule",
        () =>
          errorCode(
            api.commission.setRule({
              memberId: a.id,
              startsOn: "2026-01-01",
              tiers: [{ upToMinor: null, basisPoints: 1 }],
            }),
          ),
      ],
      [
        "commission.attributionHistory",
        () => errorCode(api.commission.attributionHistory({ dealId: deal, memberId: a.id })),
      ],
      [
        "commission.setAttributionException",
        () =>
          errorCode(
            api.commission.setAttributionException({
              dealId: deal,
              memberId: a.id,
              action: "grant",
              reason: "Access check",
              expectedId: null,
            }),
          ),
      ],
      ["commission.overview", () => errorCode(api.commission.overview())],
      ["commission.statement", () => errorCode(api.commission.statement({ paymentId: deal }))],
      [
        "commission.attributionHistory",
        () => errorCode(api.commission.attributionHistory({ dealId: deal, memberId: deal })),
      ],
      [
        "commission.setAttributionException",
        () =>
          errorCode(
            api.commission.setAttributionException({
              dealId: deal,
              memberId: deal,
              action: "grant",
              reason: "Reviewed introduction",
              expectedId: null,
            }),
          ),
      ],
      ["sales.overview", () => errorCode(api.sales.overview())],
      // SALES-MATRIX-END
      [
        "message.sendFile",
        () =>
          errorCode(
            api.message.sendFile({
              channelId: f.xClient,
              file: new File([new Uint8Array([1, 2])], "brief.pdf", { type: "application/pdf" }),
            }),
          ),
      ],
      [
        "message.attachment",
        () =>
          errorCode(
            f.owner.message
              .sendFile({
                channelId: f.xClient,
                file: new File([new Uint8Array([3])], "note.txt", { type: "text/plain" }),
              })
              .then((sent) => api.message.attachment({ id: sent.attachments[0].id })),
          ),
      ],
      ["production.list", () => errorCode(api.production.list())],
      ["production.get", () => errorCode(api.production.get({ projectId: production }))],
      ["production.create", () => errorCode(api.production.create({ name: "Mine" }))],
      ["production.update", () => errorCode(api.production.update({ projectId: production }))],
      [
        "production.setStage",
        () => errorCode(api.production.setStage({ projectId: production, stage: "script" })),
      ],
      [
        "production.addDeliverable",
        () =>
          errorCode(
            api.production.addDeliverable({
              projectId: production,
              name: "Square",
              aspectRatio: "1:1",
              width: 1080,
              height: 1080,
            }),
          ),
      ],
      [
        "production.updateDeliverable",
        () => errorCode(api.production.updateDeliverable({ id: production })),
      ],
      [
        "production.removeDeliverable",
        () => errorCode(api.production.removeDeliverable({ id: production })),
      ],
      ["production.margin", () => errorCode(api.production.margin({ projectId: production }))],
      ["brandKit.get", () => errorCode(api.brandKit.get({ companyId: f.x.id }))],
      ["brandKit.save", () => errorCode(api.brandKit.save({ companyId: f.x.id, notes: "x" }))],
      [
        "brandKit.uploadLogo",
        () =>
          errorCode(
            api.brandKit.uploadLogo({
              companyId: f.x.id,
              file: new File([new Uint8Array([1])], "l.png", { type: "image/png" }),
            }),
          ),
      ],
      ["brandKit.logo", () => errorCode(api.brandKit.logo({ companyId: f.x.id }))],
      ["asset.list", () => errorCode(api.asset.list({ projectId: production }))],
      [
        "asset.upload",
        () =>
          errorCode(
            api.asset.upload({
              projectId: production,
              file: new File([new Uint8Array([1])], "x.mp4", { type: "video/mp4" }),
            }),
          ),
      ],
      ["asset.update", () => errorCode(api.asset.update({ id: preview.id, name: "Mine" }))],
      ["asset.archive", () => errorCode(api.asset.archive({ id: preview.id }))],
      ["asset.file", () => errorCode(api.asset.file({ id: preview.id }))],
      ["approval.list", () => errorCode(api.approval.list({}))],
      [
        "approval.request",
        () => errorCode(api.approval.request({ title: "x", approverId: f.staff.id })),
      ],
      [
        "approval.decide",
        () => errorCode(api.approval.decide({ id: asked.id, decision: "approved" })),
      ],
      ["approval.withdraw", () => errorCode(api.approval.withdraw({ id: asked.id }))],
      ["portal.approvals.list", () => errorCode(api.portal.approvals.list())],
      ["portal.approvals.get", () => errorCode(api.portal.approvals.get({ id: asked.id }))],
      ["portal.approvals.file", () => errorCode(api.portal.approvals.file({ id: asked.id }))],
      [
        "portal.approvals.decide",
        () => errorCode(api.portal.approvals.decide({ id: asked.id, decision: "approved" })),
      ],
      // Last: signing up switches the active workspace to the new one.
      ["workspace.create", () => errorCode(api.workspace.create({ name: "Mia's own" }))],
    ]);

    // Every procedure is in the matrix, so a new one must be decided for clients.
    expect([...calls.keys()].toSorted()).toEqual(procedurePaths().toSorted());
    const outcome = new Map<string, string>();
    for (const [path, call] of calls) {
      outcome.set(path, await call());
    }
    const expected = new Map(
      [...calls.keys()].map((path) => [path, CLIENT_MAY.has(path) ? "no error" : "FORBIDDEN"]),
    );
    // The invite exists, but is addressed to someone else.
    expected.set("invitation.accept", "NOT_FOUND");
    expect(Object.fromEntries(outcome)).toEqual(Object.fromEntries(expected));
  }, 60_000);
});
