import { projectFile, projectMilestone } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vite-plus/test";

import { openApiHandler } from "../src/index.ts";
import {
  agency,
  auth,
  closeAll,
  database,
  errorCode,
  events,
  files,
  limiter,
  presetIds,
} from "./harness.ts";

afterAll(closeAll);

const upload = (name = "handover.txt") =>
  new File(["Approved handover"], name, { type: "text/plain" });

function expectDeliveryEvent(workspaceId: string, projectId: string, recipients: Array<string>) {
  const event = events.at(-1);
  expect(event).toEqual({
    type: "project.changed",
    workspaceId,
    projectId,
    to: expect.arrayContaining(recipients),
  });
  expect(event && "to" in event ? event.to : []).toHaveLength(recipients.length);
}

async function download(id: string, headers: Headers) {
  const { response } = await openApiHandler.handle(
    new Request(`http://localhost:3000/api/v1/portal/project-files/${id}`, { headers }),
    {
      prefix: "/api/v1",
      context: {
        headers,
        auth,
        database,
        files,
        limiter,
        realtime: { publish: async () => {} },
        mail: { sendInvitation: async () => {}, sendInvoiceReminder: async () => {} },
      },
    },
  );
  return response;
}

it("publishes both milestone kinds and rechecks sharing on every file download", async () => {
  const { owner, ownerId, ws, join } = await agency();
  const company = await owner.company.create({ name: "Client" });
  const project = await owner.project.create({ name: "Website", companyId: company.id });
  const client = await join("client", ["client_viewer"], company.id);
  const manager = await join("manager", ["project_manager"]);
  const developer = await join("developer", ["developer"]);
  await owner.project.addMember({
    projectId: project.id,
    membershipId: manager.id,
    role: "manager",
  });
  await owner.project.addMember({
    projectId: project.id,
    membershipId: developer.id,
    role: "contributor",
  });
  const createMilestone = { projectId: project.id, kind: "completion" as const, title: "Handover" };
  expect(await errorCode(developer.api.projectMilestone.create(createMilestone))).toBe("FORBIDDEN");

  const milestone = await manager.api.projectMilestone.create(createMilestone);
  const staff = [ownerId, manager.id, developer.id];
  expectDeliveryEvent(ws.id, project.id, staff);
  const billing = await manager.api.projectMilestone.create({
    projectId: project.id,
    kind: "billing",
    title: "Deposit due",
    published: true,
  });
  expectDeliveryEvent(ws.id, project.id, [...staff, client.id]);
  const attachment = await manager.api.projectFile.upload({
    projectId: project.id,
    milestoneId: milestone.id,
    file: upload(),
    shared: true,
  });
  expectDeliveryEvent(ws.id, project.id, staff);
  const privateFile = await developer.api.projectFile.upload({
    projectId: project.id,
    file: upload("notes.txt"),
  });
  expectDeliveryEvent(ws.id, project.id, staff);
  expect(
    await errorCode(developer.api.projectFile.setShared({ id: privateFile.id, shared: true })),
  ).toBe("FORBIDDEN");
  expect(
    await errorCode(
      developer.api.projectFile.upload({ projectId: project.id, file: upload(), shared: true }),
    ),
  ).toBe("FORBIDDEN");
  expect(await client.api.portal.project({ id: project.id })).toMatchObject({
    milestones: [billing],
    files: [],
  });
  expect((await download(attachment.id, client.headers))?.status).toBe(404);
  expect(await errorCode(client.api.portal.projectFile({ id: privateFile.id }))).toBe("NOT_FOUND");

  const nowPublished = await manager.api.projectMilestone.update({
    id: milestone.id,
    published: true,
    completed: true,
  });
  expectDeliveryEvent(ws.id, project.id, [...staff, client.id]);
  expect(nowPublished.completedAt).toBeInstanceOf(Date);
  expect(await manager.api.projectMilestone.update({ id: milestone.id, completed: true })).toEqual(
    nowPublished,
  );
  expect(await client.api.portal.project({ id: project.id })).toMatchObject({
    milestones: expect.arrayContaining([nowPublished, billing]),
    files: [attachment],
  });
  const response = await download(attachment.id, client.headers);
  expect(response?.status).toBe(200);
  expect(response?.headers.get("content-disposition")).toContain("handover.txt");
  expect(response?.headers.get("cache-control")).toBe("private, no-store");
  expect(await response?.text()).toBe("Approved handover");

  await manager.api.projectMilestone.update({ id: milestone.id, published: false });
  expectDeliveryEvent(ws.id, project.id, [...staff, client.id]);
  expect(await errorCode(client.api.portal.projectFile({ id: attachment.id }))).toBe("NOT_FOUND");
  await manager.api.projectMilestone.update({ id: milestone.id, published: true });
  await manager.api.projectFile.setShared({ id: attachment.id, shared: false });
  expectDeliveryEvent(ws.id, project.id, [...staff, client.id]);
  expect((await download(attachment.id, client.headers))?.status).toBe(404);
  expect((await client.api.portal.project({ id: project.id })).files).toEqual([]);
  expect(await (await manager.api.projectFile.download({ id: attachment.id })).text()).toBe(
    "Approved handover",
  );

  const staffView = await database.withWorkspace(ws.id, (tx) => tx.select().from(projectFile));
  expect(staffView.find((file) => file.id === attachment.id)?.fileKey).toMatch(
    new RegExp(`^${ws.id}/project_files/`),
  );
  expect(attachment).not.toHaveProperty("fileKey");
});

it("isolates programme-restricted clients, roles, projects and workspaces", async () => {
  const { owner, ownerId, ws, join } = await agency();
  const company = await owner.company.create({ name: "Client" });
  const outsiderCompany = await owner.company.create({ name: "Other client" });
  const programme = await owner.programme.create({ companyId: company.id, name: "Selected work" });
  const restricted = await join("restricted", ["client_viewer"], company.id);
  const noFiles = await join("no-files", ["client_admin"], company.id);
  const outsider = await join("outsider", ["client_viewer"], outsiderCompany.id);
  const [clientAdmin] = await presetIds(owner, ["client_admin"]);
  await owner.role.update({ id: clientAdmin, permissions: ["portal.projects"] });
  await owner.programme.setMemberAccess({ membershipId: restricted.id, programmeIds: [] });
  const project = await owner.project.create({
    name: "Website",
    companyId: company.id,
    programmeId: programme.id,
  });
  const otherProject = await owner.project.create({ name: "Other project", companyId: company.id });
  const milestone = await owner.projectMilestone.create({
    projectId: project.id,
    kind: "billing",
    title: "Deposit",
    published: true,
  });
  expectDeliveryEvent(ws.id, project.id, [ownerId, noFiles.id]);
  expect(
    await errorCode(
      owner.projectFile.upload({
        projectId: otherProject.id,
        milestoneId: milestone.id,
        file: upload(),
      }),
    ),
  ).toBe("NOT_FOUND");
  const file = await owner.projectFile.upload({
    projectId: project.id,
    milestoneId: milestone.id,
    file: upload(),
    shared: true,
  });
  expectDeliveryEvent(ws.id, project.id, [ownerId]);
  const scope = { membershipId: restricted.id, client: true, clientCompanyId: company.id };
  const raw = () =>
    database.withWorkspace(
      ws.id,
      async (tx) => ({
        files: await tx.select({ id: projectFile.id }).from(projectFile),
        milestones: await tx.select({ id: projectMilestone.id }).from(projectMilestone),
      }),
      scope,
    );
  expect(await raw()).toEqual({ files: [], milestones: [] });
  expect(await errorCode(restricted.api.portal.projectFile({ id: file.id }))).toBe("NOT_FOUND");
  expect(await errorCode(outsider.api.portal.projectFile({ id: file.id }))).toBe("NOT_FOUND");
  expect(await noFiles.api.portal.project({ id: project.id })).toMatchObject({
    milestones: [milestone],
    files: [],
  });
  expect(await errorCode(noFiles.api.portal.projectFile({ id: file.id }))).toBe("FORBIDDEN");

  await owner.programme.setMemberAccess({
    membershipId: restricted.id,
    programmeIds: [programme.id],
  });
  expect(await raw()).toEqual({ files: [{ id: file.id }], milestones: [{ id: milestone.id }] });
  await expect(
    database.withWorkspace(
      ws.id,
      async (tx) =>
        tx.update(projectFile).set({ shared: false }).where(eq(projectFile.id, file.id)),
      scope,
    ),
  ).rejects.toMatchObject({ cause: { code: "42501" } });
  expect(await (await restricted.api.portal.projectFile({ id: file.id })).text()).toBe(
    "Approved handover",
  );
  await owner.projectFile.setShared({ id: file.id, shared: false });
  expectDeliveryEvent(ws.id, project.id, [ownerId, restricted.id]);
  await owner.projectFile.setShared({ id: file.id, shared: true });
  expectDeliveryEvent(ws.id, project.id, [ownerId, restricted.id]);
  await owner.programme.setMemberAccess({ membershipId: restricted.id, programmeIds: [] });
  expect((await download(file.id, restricted.headers))?.status).toBe(404);

  const other = await agency("Other workspace");
  const otherCompany = await other.owner.company.create({ name: "Client" });
  const otherClient = await other.join("other-client", ["client_viewer"], otherCompany.id);
  expect(
    await errorCode(other.owner.projectMilestone.update({ id: milestone.id, published: false })),
  ).toBe("NOT_FOUND");
  expect(await errorCode(other.owner.projectFile.download({ id: file.id }))).toBe("NOT_FOUND");
  expect(await errorCode(otherClient.api.portal.projectFile({ id: file.id }))).toBe("NOT_FOUND");
});

it("restricts NDA delivery to the assigned team and keeps existing shares off the portal", async () => {
  const { owner, ownerId, ws, join } = await agency();
  const company = await owner.company.create({ name: "Client" });
  const project = await owner.project.create({ name: "Launch", companyId: company.id });
  const client = await join("client", ["client_viewer"], company.id);
  const manager = await join("manager", ["project_manager"]);
  const broadReader = await join("broad reader", ["developer"]);
  const [readerRole] = await presetIds(owner, ["developer"]);
  await owner.role.update({
    id: readerRole,
    permissions: ["project.view.all", "file.view.all"],
  });
  await owner.project.addMember({
    projectId: project.id,
    membershipId: manager.id,
    role: "manager",
  });
  await owner.project.addMember({
    projectId: project.id,
    membershipId: broadReader.id,
    role: "viewer",
  });
  await manager.api.production.create({ projectId: project.id });
  const milestone = await manager.api.projectMilestone.create({
    projectId: project.id,
    kind: "completion",
    title: "Launch",
    published: true,
  });
  const file = await manager.api.projectFile.upload({
    projectId: project.id,
    file: upload(),
    shared: true,
  });
  await owner.project.removeMember({ projectId: project.id, membershipId: ownerId });
  await manager.api.production.update({ projectId: project.id, nda: true });
  expect(await owner.project.get({ id: project.id })).toMatchObject({
    milestones: [],
    files: [],
    canManageMilestones: false,
    canUploadFiles: false,
    canShareFiles: false,
    canShareDelivery: false,
    deliveryUnderNda: true,
  });
  expect(await errorCode(owner.projectFile.download({ id: file.id }))).toBe("NOT_FOUND");
  expect(
    await errorCode(owner.projectMilestone.update({ id: milestone.id, published: false })),
  ).toBe("NOT_FOUND");
  expect(
    await database.withWorkspace(ws.id, (tx) => tx.select().from(projectFile), {
      membershipId: ownerId,
    }),
  ).toEqual([]);
  expect(await client.api.portal.project({ id: project.id })).toMatchObject({
    milestones: [],
    files: [],
  });
  expect((await download(file.id, client.headers))?.status).toBe(404);
  expect(await manager.api.project.get({ id: project.id })).toMatchObject({
    milestones: [milestone],
    files: [file],
    canManageMilestones: true,
    canUploadFiles: true,
    canShareFiles: true,
    canShareDelivery: false,
    deliveryUnderNda: true,
  });
  expect(await broadReader.api.project.get({ id: project.id })).toMatchObject({
    milestones: [milestone],
    files: [file],
  });
  expect(
    await errorCode(manager.api.projectMilestone.update({ id: milestone.id, published: true })),
  ).toBe("BAD_REQUEST");
  expect(
    await errorCode(
      manager.api.projectFile.upload({ projectId: project.id, file: upload(), shared: true }),
    ),
  ).toBe("BAD_REQUEST");
  await manager.api.projectMilestone.update({ id: milestone.id, published: false });
  expectDeliveryEvent(ws.id, project.id, [manager.id, broadReader.id]);
  await manager.api.projectFile.setShared({ id: file.id, shared: false });
  expectDeliveryEvent(ws.id, project.id, [manager.id, broadReader.id]);
  await owner.project.removeMember({ projectId: project.id, membershipId: broadReader.id });
  expect(await broadReader.api.project.get({ id: project.id })).toMatchObject({
    milestones: [],
    files: [],
  });
  await manager.api.projectMilestone.update({ id: milestone.id, title: "Final handover" });
  expectDeliveryEvent(ws.id, project.id, [manager.id]);
});
