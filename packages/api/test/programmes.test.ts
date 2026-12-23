import {
  approval,
  asset,
  channel,
  document,
  invoice,
  invoiceFirstView,
  message,
  project,
} from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { openDocumentLink } from "../src/document-links.ts";
import { openApiHandler } from "../src/index.ts";
import { processInvoiceDeliveries } from "../src/invoice-delivery-worker.ts";
import {
  accessCache,
  agency,
  auth,
  clientFor,
  closeAll,
  database,
  errorCode,
  files,
  limiter,
  newSession,
  presetIds,
  reminders,
} from "./harness.ts";

afterAll(closeAll);

const lines = [{ description: "Programme work", quantity: 1, unitPriceMinor: 10_000 }];
const tokenOf = (path: string) => path.split("/").at(-1)!;

const requestContext = (headers: Headers) => ({
  headers,
  auth,
  database,
  files,
  limiter,
  accessCache,
  realtime: { publish: async () => {} },
  mail: { sendInvitation: async () => {}, sendInvoiceReminder: async () => {} },
});

async function restGet(path: string, headers: Headers) {
  const { response } = await openApiHandler.handle(
    new Request(`http://localhost:3000/api/v1${path}`, { headers }),
    { prefix: "/api/v1", context: requestContext(headers) },
  );
  return response?.status;
}

async function studio() {
  const team = await agency();
  const { owner, join } = team;
  const company = await owner.company.create({ name: "Oro Coffee" });
  const other = await owner.company.create({ name: "Other company" });
  const north = await owner.programme.create({ companyId: company.id, name: "North" });
  const south = await owner.programme.create({ companyId: company.id, name: "South" });
  const foreign = await owner.programme.create({ companyId: other.id, name: "Foreign" });
  const ada = await join("ada-north", ["client_admin"], company.id);
  const ben = await join("ben-south", ["client_admin"], company.id);
  const legacy = await join("whole-company", "client", company.id);
  const outsider = await join("other-company", "client", other.id);
  await owner.programme.setMemberAccess({ membershipId: ada.id, programmeIds: [north.id] });
  await owner.programme.setMemberAccess({ membershipId: ben.id, programmeIds: [south.id] });
  return { ...team, company, other, north, south, foreign, ada, ben, legacy, outsider };
}

describe("programme scope", () => {
  it("keeps company-wide access and direct projects, and attaches an invited contact's scope on acceptance", async () => {
    const { owner, company, other, north, south, foreign, ada, legacy, outsider } = await studio();
    const direct = await owner.project.create({ companyId: company.id, name: "Direct project" });
    const northProject = await owner.project.create({
      companyId: company.id,
      programmeId: north.id,
      name: "North project",
    });
    const southProject = await owner.project.create({
      companyId: company.id,
      programmeId: south.id,
      name: "South project",
    });
    expect(
      await errorCode(
        owner.project.create({
          companyId: other.id,
          programmeId: north.id,
          name: "Wrong company",
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.programme.setMemberAccess({
          membershipId: ada.id,
          programmeIds: [foreign.id],
        }),
      ),
    ).toBe("BAD_REQUEST");

    const scopedHome = await ada.api.portal.home();
    expect(scopedHome.programmes).toEqual([{ id: north.id, name: north.name }]);
    expect(scopedHome.projects.map((one) => one.id)).toEqual([northProject.id]);
    expect((await legacy.api.portal.home()).projects.map((one) => one.id).toSorted()).toEqual(
      [direct.id, northProject.id, southProject.id].toSorted(),
    );
    expect((await outsider.api.portal.home()).programmes.map((one) => one.id)).toEqual([
      foreign.id,
    ]);
    expect(await errorCode(ada.api.portal.project({ id: direct.id }))).toBe("NOT_FOUND");
    expect(await errorCode(ada.api.portal.project({ id: southProject.id }))).toBe("NOT_FOUND");
    expect(await restGet(`/portal/projects/${northProject.id}`, ada.headers)).toBe(200);
    expect(await restGet(`/portal/projects/${southProject.id}`, ada.headers)).toBe(404);

    const session = await newSession("prospective-client");
    const recipient = clientFor(session.headers);
    const contact = await owner.contact.create({
      companyId: company.id,
      name: "Invitee",
      email: session.user.email,
    });
    expect(await recipient.workspace.list()).toEqual([]);
    const roleIds = await presetIds(owner, "client");
    const invite = await owner.invitation.create({
      contactId: contact.id,
      roleIds,
      programmeIds: [south.id],
    });
    expect(await recipient.workspace.list()).toEqual([]);
    expect(await recipient.invitation.pending()).toMatchObject([{ id: invite.id }]);
    await recipient.invitation.accept({ id: invite.id });
    expect((await recipient.portal.home()).projects.map((item) => item.id)).toEqual([
      southProject.id,
    ]);
    expect(await errorCode(recipient.portal.project({ id: northProject.id }))).toBe("NOT_FOUND");

    await owner.programme.setMemberAccess({ membershipId: ada.id, programmeIds: [] });
    expect(await ada.api.portal.home()).toMatchObject({
      programmes: [],
      projects: [],
      invoices: [],
      channels: [],
    });
    await owner.programme.setMemberAccess({ membershipId: ada.id, programmeIds: null });
    expect((await ada.api.portal.home()).projects.map((one) => one.id).toSorted()).toEqual(
      [direct.id, northProject.id, southProject.id].toSorted(),
    );
  });

  it("enforces the scope in raw database reads and writes, and revokes files and previously issued links", async () => {
    const { owner, ownerId, join, ws, company, north, south, ada, ben, legacy } = await studio();
    const northProject = await owner.project.create({
      companyId: company.id,
      programmeId: north.id,
      name: "North project",
    });
    const southProject = await owner.project.create({
      companyId: company.id,
      programmeId: south.id,
      name: "South project",
    });
    await owner.company.updateOwner({ id: company.id, ownerId });
    expect((await ada.api.portal.home()).accountLead).toBeNull();
    await owner.project.update({ id: northProject.id, clientTeamVisible: true });
    const publicMilestone = await owner.projectMilestone.create({
      projectId: northProject.id,
      kind: "completion",
      title: "Review layouts",
      published: true,
      dueOn: "2027-02-10",
    });
    await owner.projectMilestone.create({
      projectId: northProject.id,
      kind: "completion",
      title: "Shared kickoff",
      published: true,
      completed: true,
      dueOn: "2027-01-01",
    });
    await owner.projectMilestone.create({
      projectId: northProject.id,
      kind: "completion",
      title: "Private deadline",
      dueOn: "2027-01-05",
    });
    const deliverable = await owner.projectFile.upload({
      projectId: northProject.id,
      milestoneId: publicMilestone.id,
      shared: true,
      file: new File(["Layout"], "layout.txt", { type: "text/plain" }),
    });
    const visibleTask = await owner.task.create({
      projectId: northProject.id,
      title: "Read the brief",
      dueOn: "2027-02-05",
    });
    await owner.task.update({ id: visibleTask.id, clientVisible: true });
    await owner.task.create({
      projectId: northProject.id,
      title: "Internal scope",
      dueOn: "2027-01-07",
    });
    const northChannel = await owner.channel.createProgramme({ programmeId: north.id });
    const southChannel = await owner.channel.createProgramme({ programmeId: south.id });
    const mentionChoices = (await ada.api.channel.get({ id: northChannel.id })).people;
    expect(mentionChoices).toContainEqual(expect.objectContaining({ id: ada.id }));
    expect(mentionChoices).not.toContainEqual(expect.objectContaining({ id: ben.id }));
    const sent = await owner.message.sendFile({
      channelId: northChannel.id,
      file: new File(["North only"], "north.txt", { type: "text/plain" }),
    });
    const southMessage = await owner.message.send({
      channelId: southChannel.id,
      body: "South only",
    });
    const attachmentId = sent.attachments[0].id;
    const bill = await owner.invoice.create({
      companyId: company.id,
      programmeId: north.id,
      lines,
    });
    const southBill = await owner.invoice.create({
      companyId: company.id,
      projectId: southProject.id,
      lines,
    });
    await owner.invoice.send({ id: bill.id });
    await owner.invoice.send({ id: southBill.id });
    const [nda] = await owner.template.addStarters({ keys: ["nda"] });
    const terms = await owner.document.create({
      companyId: company.id,
      projectId: northProject.id,
      templateVersionId: nda.latestVersionId,
      fields: { "effective-date": "2026-12-04", purpose: "Talk", "governing-law": "England" },
    });
    const issuedTerms = await owner.document.send({ id: terms.id });
    await owner.production.create({ projectId: northProject.id });
    const preview = await owner.asset.upload({
      projectId: northProject.id,
      file: new File([new Uint8Array([1])], "preview.mp4", { type: "video/mp4" }),
    });
    const request = {
      projectId: northProject.id,
      kind: "preview" as const,
      title: "Preview",
      assetId: preview.id,
    };
    expect(await errorCode(owner.approval.request({ ...request, approverId: ben.id }))).toBe(
      "BAD_REQUEST",
    );
    const asked = await owner.approval.request({ ...request, approverId: ada.id });
    const hub = await owner.company.get({ id: company.id });
    expect(hub.waitingCount).toBe(2);
    expect(hub.projects.find((one) => one.id === northProject.id)?.waitingCount).toBe(2);
    expect(hub.projects.find((one) => one.id === southProject.id)?.waitingCount).toBe(0);
    const week = (await owner.week.get()).waitingOnClients.find(
      (one) => one.company.id === company.id,
    );
    expect(week?.items.map((one) => one.id)).toEqual(expect.arrayContaining([terms.id, asked.id]));
    const finance = await join("Finance", ["cfo"]);
    expect((await finance.api.company.get({ id: company.id })).waitingCount).toBe(1);
    const home = await ada.api.portal.home();
    const otherHome = await ben.api.portal.home();
    expect(home).toMatchObject({
      accountLead: "owner",
      channels: [{ id: northChannel.id }],
      projects: [
        {
          id: northProject.id,
          progress: { kind: "milestones", completed: 1, total: 2 },
          next: { title: "Read the brief", dueOn: "2027-02-05" },
        },
      ],
      reply: { channelId: northChannel.id },
      signatures: [{ id: terms.id }],
    });
    expect(JSON.stringify(home)).not.toMatch(/Private deadline|Internal scope|South only/);
    expect(otherHome).toMatchObject({
      accountLead: null,
      signatures: [],
      reply: { channelId: southChannel.id },
    });
    expect(otherHome.messageChannels).not.toContainEqual(
      expect.objectContaining({ id: northChannel.id }),
    );
    expect(await ada.api.portal.files()).toMatchObject([
      { id: deliverable.id, project: { id: northProject.id } },
    ]);
    expect(await ben.api.portal.files()).toEqual([]);
    const openTask = (await ada.api.portal.project({ id: northProject.id })).tasks.find(
      (one) => one.id === visibleTask.id,
    );
    expect(openTask).toMatchObject({ title: "Read the brief" });
    expect(openTask).not.toHaveProperty("createdById");
    expect(await errorCode(ada.api.task.complete({ id: visibleTask.id }))).toBe("FORBIDDEN");
    const review = await ada.api.portal.approvals.get({ id: asked.id });
    expect(review).not.toHaveProperty("requestedBy");
    expect(review.asset).not.toHaveProperty("createdBy");
    expect(
      await errorCode(ben.api.portal.approvals.decide({ id: asked.id, decision: "approved" })),
    ).toBe("NOT_FOUND");
    expect(
      await errorCode(
        ben.api.portal.documents.sign({
          id: terms.id,
          expectedVersionId: issuedTerms.versions[0].id,
          typedName: "Ben",
          consent: true,
        }),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await errorCode(
        ada.api.message.send({ channelId: southChannel.id, body: "Outside my programme" }),
      ),
    ).toBe("NOT_FOUND");
    expect(await errorCode(ben.api.portal.invoice({ id: bill.id }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.api.message.attachment({ id: attachmentId }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.api.portal.documents.get({ id: terms.id }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.api.portal.approvals.file({ id: asked.id }))).toBe("NOT_FOUND");

    const rawScope = { client: true, clientCompanyId: company.id, membershipId: ada.id };
    const raw = await database.withWorkspace(
      ws.id,
      async (tx) => ({
        projects: await tx.select({ id: project.id }).from(project),
        invoices: await tx.select({ id: invoice.id }).from(invoice),
        documents: await tx.select({ id: document.id }).from(document),
        channels: await tx.select({ id: channel.id }).from(channel),
        messages: await tx.select({ id: message.id }).from(message),
        assets: await tx.select({ id: asset.id }).from(asset),
        approvals: await tx.select({ id: approval.id }).from(approval),
      }),
      rawScope,
    );
    expect(raw.projects).toEqual([{ id: northProject.id }]);
    expect(raw.invoices).toEqual([{ id: bill.id }]);
    expect(raw.documents).toEqual([{ id: terms.id }]);
    expect(raw.channels).toContainEqual({ id: northChannel.id });
    expect(raw.channels).not.toContainEqual({ id: southChannel.id });
    expect(raw.messages).toEqual([{ id: sent.id }]);
    expect(raw.messages).not.toContainEqual({ id: southMessage.id });
    expect(raw.assets).toContainEqual({ id: preview.id });
    expect(raw.approvals).toEqual([{ id: asked.id }]);
    await expect(
      database.withWorkspace(
        ws.id,
        (tx) =>
          tx.insert(message).values({
            workspaceId: ws.id,
            channelId: southChannel.id,
            authorId: ada.id,
            body: "Hidden scope",
          }),
        rawScope,
      ),
    ).rejects.toThrow();
    await expect(
      database.withWorkspace(
        ws.id,
        (tx) =>
          tx.insert(invoiceFirstView).values({
            workspaceId: ws.id,
            invoiceId: southBill.id,
            viewedById: ada.id,
          }),
        rawScope,
      ),
    ).rejects.toThrow();
    expect(
      await database.withWorkspace(ws.id, (tx) =>
        tx.select().from(invoiceFirstView).where(eq(invoiceFirstView.invoiceId, southBill.id)),
      ),
    ).toEqual([]);

    const print = await ada.api.portal.printLink({ id: bill.id });
    const pdf = await ada.api.portal.documents.link({ id: terms.id });
    expect(print.requiresSession).toBe(true);
    expect(pdf.requiresSession).toBe(true);
    const broadPrint = await legacy.api.portal.printLink({ id: bill.id });
    const broadPdf = await legacy.api.portal.documents.link({ id: terms.id });
    expect(broadPrint.requiresSession).toBe(true);
    expect(broadPdf.requiresSession).toBe(true);
    const anonymous = clientFor(new Headers());
    const broadPrintToken = { token: tokenOf(broadPrint.path) };
    const broadPdfToken = tokenOf(broadPdf.path);
    expect(await errorCode(anonymous.print.invoice(broadPrintToken))).toBe("NOT_FOUND");
    expect(await errorCode(ben.api.print.invoice(broadPrintToken))).toBe("NOT_FOUND");
    expect(await errorCode(legacy.api.print.invoice(broadPrintToken))).toBe("no error");
    expect(await openDocumentLink(requestContext(new Headers()), broadPdfToken)).toBeNull();
    expect(await openDocumentLink(requestContext(ben.headers), broadPdfToken)).toBeNull();
    expect(await openDocumentLink(requestContext(legacy.headers), broadPdfToken)).not.toBeNull();
    const printToken = { token: tokenOf(print.path) };
    const pdfToken = tokenOf(pdf.path);
    expect(await errorCode(anonymous.print.invoice(printToken))).toBe("NOT_FOUND");
    expect(await errorCode(legacy.api.print.invoice(printToken))).toBe("NOT_FOUND");
    expect(await errorCode(ada.api.print.invoice(printToken))).toBe("no error");
    expect(await openDocumentLink(requestContext(new Headers()), pdfToken)).toBeNull();
    expect(await openDocumentLink(requestContext(legacy.headers), pdfToken)).toBeNull();
    expect(await openDocumentLink(requestContext(ada.headers), pdfToken)).not.toBeNull();
    expect(await errorCode(ada.api.message.attachment({ id: attachmentId }))).toBe("no error");
    expect(await errorCode(ada.api.portal.approvals.file({ id: asked.id }))).toBe("no error");
    const reply = await ada.api.message.send({
      channelId: home.reply!.channelId,
      body: "I can see the layout",
    });
    expect((await ada.api.portal.home()).reply?.latest).toEqual({
      body: reply.body,
      createdAt: reply.createdAt,
    });

    await owner.programme.setMemberAccess({ membershipId: ada.id, programmeIds: [south.id] });
    expect(await errorCode(ada.api.print.invoice(printToken))).toBe("NOT_FOUND");
    expect(await openDocumentLink(requestContext(ada.headers), pdfToken)).toBeNull();
    expect(
      await errorCode(ada.api.portal.approvals.decide({ id: asked.id, decision: "approved" })),
    ).toBe("NOT_FOUND");
    expect(await errorCode(ada.api.portal.approvals.file({ id: asked.id }))).toBe("NOT_FOUND");
    expect(await ada.api.portal.files()).toEqual([]);
    expect((await ada.api.portal.home()).signatures).toEqual([]);
    expect(await errorCode(ada.api.message.get({ channelId: northChannel.id, id: sent.id }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(ada.api.message.attachment({ id: attachmentId }))).toBe("NOT_FOUND");
    expect(
      await database.withWorkspace(
        ws.id,
        (tx) => tx.select({ id: project.id }).from(project),
        rawScope,
      ),
    ).toEqual([{ id: southProject.id }]);

    await owner.project.update({ id: northProject.id, programmeId: south.id });
    expect(await errorCode(ada.api.portal.approvals.file({ id: asked.id }))).toBe("no error");
    expect(await errorCode(ada.api.portal.invoice({ id: bill.id }))).toBe("NOT_FOUND");
    await ada.api.portal.approvals.decide({ id: asked.id, decision: "approved" });
    expect((await owner.company.get({ id: company.id })).waitingCount).toBe(1);
    await ada.api.portal.documents.sign({
      id: terms.id,
      expectedVersionId: issuedTerms.versions[0].id,
      typedName: "Ada",
      consent: true,
    });
    expect((await owner.company.get({ id: company.id })).waitingCount).toBe(0);
    expect((await owner.week.get()).waitingOnClients).toEqual([]);
  }, 60_000);

  it("requires the issuer's session for old anonymous links once a project joins a programme", async () => {
    const { owner, ownerHeaders, company, north, ben, legacy } = await studio();
    const work = await owner.project.create({ companyId: company.id, name: "Direct project" });
    const bill = await owner.invoice.create({ companyId: company.id, projectId: work.id, lines });
    await owner.invoice.send({ id: bill.id });
    const [nda] = await owner.template.addStarters({ keys: ["nda"] });
    const terms = await owner.document.create({
      companyId: company.id,
      projectId: work.id,
      templateVersionId: nda.latestVersionId,
      fields: { "effective-date": "2026-12-04", purpose: "Talk", "governing-law": "England" },
    });
    await owner.document.send({ id: terms.id });

    const anonymous = clientFor(new Headers());
    const print = await legacy.api.portal.printLink({ id: bill.id });
    const pdf = await legacy.api.portal.documents.link({ id: terms.id });
    const agencyPrint = await owner.invoice.printLink({ id: bill.id });
    const agencyPdf = await owner.document.link({ id: terms.id });
    expect([print, pdf, agencyPrint, agencyPdf].every((link) => !link.requiresSession)).toBe(true);
    expect(await errorCode(anonymous.print.invoice({ token: tokenOf(print.path) }))).toBe(
      "no error",
    );
    expect(await openDocumentLink(requestContext(new Headers()), tokenOf(pdf.path))).not.toBeNull();

    await owner.project.update({ id: work.id, programmeId: north.id });
    expect((await legacy.api.portal.printLink({ id: bill.id })).requiresSession).toBe(true);
    expect((await legacy.api.portal.documents.link({ id: terms.id })).requiresSession).toBe(true);

    for (const link of [print, agencyPrint]) {
      const input = { token: tokenOf(link.path) };
      expect(await errorCode(anonymous.print.invoice(input))).toBe("NOT_FOUND");
      expect(await errorCode(ben.api.print.invoice(input))).toBe("NOT_FOUND");
    }
    for (const link of [pdf, agencyPdf]) {
      const token = tokenOf(link.path);
      expect(await openDocumentLink(requestContext(new Headers()), token)).toBeNull();
      expect(await openDocumentLink(requestContext(ben.headers), token)).toBeNull();
    }
    expect(await errorCode(legacy.api.print.invoice({ token: tokenOf(print.path) }))).toBe(
      "no error",
    );
    expect(await errorCode(owner.print.invoice({ token: tokenOf(agencyPrint.path) }))).toBe(
      "no error",
    );
    expect(
      await openDocumentLink(requestContext(legacy.headers), tokenOf(pdf.path)),
    ).not.toBeNull();
    expect(
      await openDocumentLink(requestContext(ownerHeaders), tokenOf(agencyPdf.path)),
    ).not.toBeNull();
  }, 60_000);

  it("lets project managers edit project details and requires company authority for programme moves", async () => {
    const { owner, join, company, north, south, ada, ben, legacy } = await studio();
    const manager = await join("programme-project-manager", ["project_manager"]);
    const item = await owner.project.create({
      name: "Retainer",
      companyId: company.id,
      programmeId: north.id,
    });
    await owner.project.addMember({
      projectId: item.id,
      membershipId: manager.id,
      role: "manager",
    });

    await manager.api.project.update({
      id: item.id,
      name: "Retainer delivery",
      programmeId: north.id,
    });
    await manager.api.project.update({ id: item.id, status: "on_hold" });
    expect(await manager.api.project.get({ id: item.id })).toMatchObject({
      name: "Retainer delivery",
      status: "on_hold",
      programme: { id: north.id },
    });
    expect(
      await errorCode(
        manager.api.project.update({ id: item.id, name: "Changed", programmeId: south.id }),
      ),
    ).toBe("FORBIDDEN");
    expect(await errorCode(manager.api.project.update({ id: item.id, programmeId: null }))).toBe(
      "FORBIDDEN",
    );
    expect(await ada.api.portal.project({ id: item.id })).toMatchObject({
      name: "Retainer delivery",
    });
    expect(await errorCode(ben.api.portal.project({ id: item.id }))).toBe("NOT_FOUND");
    expect(await errorCode(legacy.api.portal.project({ id: item.id }))).toBe("no error");

    await owner.project.update({ id: item.id, programmeId: south.id });
    expect(await errorCode(ada.api.portal.project({ id: item.id }))).toBe("NOT_FOUND");
    expect(await errorCode(ben.api.portal.project({ id: item.id }))).toBe("no error");
    expect(await errorCode(legacy.api.portal.project({ id: item.id }))).toBe("no error");
  });

  it("limits both invoice email audiences and rechecks queued deliveries after revocation", async () => {
    const { owner, company, north, ada, legacy } = await studio();
    await owner.party.update({ id: company.id, email: "billing@example.com" });
    const draft = await owner.invoice.create({
      companyId: company.id,
      programmeId: north.id,
      lines,
    });
    const preview = await owner.invoice.deliveryPreview({ id: draft.id });
    expect(preview.recipients).toEqual([ada.email, legacy.email].toSorted());
    await owner.invoice.send({ id: draft.id });
    await owner.programme.setMemberAccess({ membershipId: ada.id, programmeIds: [] });
    const sent: Array<string> = [];
    for (let attempt = 0; attempt < preview.recipients.length; attempt++) {
      await processInvoiceDeliveries(database.db, async (mail) => {
        if (mail.invoiceId === draft.id) {
          sent.push(mail.to);
        }
      });
    }
    expect(sent).toEqual([legacy.email]);
    await owner.invoice.remind({ id: draft.id });
    expect(reminders.at(-1)).toMatchObject({ invoiceId: draft.id, to: [legacy.email] });
  });
});
