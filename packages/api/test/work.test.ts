import {
  company,
  membership,
  project,
  projectMember,
  task,
  taskAssignee,
} from "@basewyse/db/schema";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode, events } from "./harness.ts";

afterAll(closeAll);

describe("companies and projects", () => {
  it("lets an owner add a company, start a project for it and see it listed", async () => {
    const { owner, ownerId, ws } = await agency();
    const oro = await owner.company.create({ name: "Oro Coffee" });
    expect(events).toContainEqual({
      type: "company.changed",
      workspaceId: ws.id,
      companyId: oro.id,
    });
    const { id } = await owner.project.create({ name: "Website", companyId: oro.id });
    expect(events).toContainEqual({ type: "project.changed", workspaceId: ws.id, projectId: id });
    await owner.project.create({ name: "Hiring" });

    const projects = await owner.project.list();
    expect(projects.map((one) => [one.name, one.company?.name ?? null])).toEqual([
      ["Hiring", null],
      ["Website", "Oro Coffee"],
    ]);
    expect((await owner.company.list())[0]).toMatchObject({
      name: "Oro Coffee",
      projectCount: 1,
      activeProjectCount: 1,
      openTaskCount: 0,
    });

    const page = await owner.project.get({ id });
    expect(page).toMatchObject({
      name: "Website",
      status: "active",
      myRole: "manager",
      canWork: true,
      canManage: true,
      members: [{ id: ownerId, role: "manager" }],
      tasks: [],
    });

    await owner.project.update({ id, status: "on_hold" });
    expect((await owner.project.get({ id })).status).toBe("on_hold");

    // The clients list counts running work and moves with the latest change to it.
    const before = (await owner.company.list())[0];
    await owner.task.create({ title: "Menu page", projectId: id });
    const after = (await owner.company.list())[0];
    expect(after).toMatchObject({ activeProjectCount: 0, openTaskCount: 1 });
    expect(after?.lastActivityAt.getTime()).toBeGreaterThanOrEqual(
      before?.lastActivityAt.getTime() ?? Infinity,
    );
  });

  it("will not put a project on another workspace's company", async () => {
    const theirs = await agency("Theirs");
    const elsewhere = await theirs.owner.company.create({ name: "Not yours" });
    const { owner } = await agency("Ours");
    expect(await errorCode(owner.project.create({ name: "Sneaky", companyId: elsewhere.id }))).toBe(
      "BAD_REQUEST",
    );
  });

  it("shows staff only the projects they are on, and their project role decides the rest", async () => {
    const { owner, join } = await agency();
    const { id } = await owner.project.create({ name: "App build" });
    const sana = await join("sana", "staff");
    const vic = await join("vic", "staff");

    // Not on it yet: it does not exist for them.
    expect(await sana.api.project.list()).toEqual([]);
    expect(await errorCode(sana.api.project.get({ id }))).toBe("NOT_FOUND");
    expect(await errorCode(sana.api.task.create({ title: "Hi", projectId: id }))).toBe("NOT_FOUND");

    // Staff do not start projects or add companies.
    expect(await errorCode(sana.api.project.create({ name: "Mine" }))).toBe("FORBIDDEN");
    expect(await errorCode(sana.api.company.create({ name: "Acme" }))).toBe("FORBIDDEN");

    await owner.project.addMember({ projectId: id, membershipId: sana.id, role: "contributor" });
    await owner.project.addMember({ projectId: id, membershipId: vic.id, role: "viewer" });

    expect((await sana.api.project.list()).map((one) => one.myRole)).toEqual(["contributor"]);
    const added = await sana.api.task.create({ title: "Wire up sign-in", projectId: id });
    expect(added.project).toEqual({ id, name: "App build" });
    expect(await errorCode(sana.api.project.update({ id, status: "done" }))).toBe("FORBIDDEN");

    const viewed = await vic.api.project.get({ id });
    expect(viewed).toMatchObject({ canWork: false, canManage: false });
    expect(viewed.tasks.map((one) => one.title)).toEqual(["Wire up sign-in"]);
    expect(await errorCode(vic.api.task.create({ title: "Nope", projectId: id }))).toBe(
      "FORBIDDEN",
    );
    expect(await errorCode(vic.api.task.complete({ id: added.id }))).toBe("FORBIDDEN");

    await owner.project.removeMember({ projectId: id, membershipId: vic.id });
    expect(await errorCode(vic.api.project.get({ id }))).toBe("NOT_FOUND");
  });

  it("shows a client's page with only that client's projects, to those who see every client", async () => {
    const { owner, join } = await agency();
    const acme = await owner.company.create({ name: "Acme" });
    const oro = await owner.company.create({ name: "Oro" });
    await owner.project.create({ name: "Acme site", companyId: acme.id });
    await owner.project.create({ name: "Oro app", companyId: oro.id });
    await owner.project.create({ name: "Internal tools" });

    const page = await owner.company.get({ id: acme.id });
    expect(page).toMatchObject({ id: acme.id, name: "Acme", deals: [] });
    expect(page.projects.map((one) => one.name)).toEqual(["Acme site"]);

    const theirs = await agency("Theirs");
    expect(await errorCode(theirs.owner.company.get({ id: acme.id }))).toBe("NOT_FOUND");

    // A contractor sees their projects' tasks, nothing of the wider workspace.
    const cleo = await join("cleo", ["contractor"]);
    expect((await cleo.api.me()).membership?.permissions).not.toContain("company.view.all");
    expect(await errorCode(cleo.api.company.get({ id: acme.id }))).toBe("FORBIDDEN");
  });

  it("lets a project manager who sees only their own projects start one and read it back", async () => {
    const { owner, join } = await agency();
    const acme = await owner.company.create({ name: "Acme" });
    const pia = await join("pia", ["project_manager"]);
    expect((await pia.api.me()).membership?.permissions).not.toContain("project.view.all");

    const { id } = await pia.api.project.create({ name: "Brand refresh", companyId: acme.id });
    expect(await pia.api.project.get({ id })).toMatchObject({
      name: "Brand refresh",
      company: { name: "Acme" },
      myRole: "manager",
      canManage: true,
      members: [{ id: pia.id, role: "manager" }],
    });
    expect((await pia.api.project.list()).map((one) => one.name)).toEqual(["Brand refresh"]);
    await pia.api.project.update({ id, status: "on_hold" });
    expect((await pia.api.project.get({ id })).status).toBe("on_hold");
  });
});

describe("tasks on projects", () => {
  it("puts a task on several people, shows it in their My work and in the creator's Waiting on others", async () => {
    const { owner, join } = await agency();
    const { id } = await owner.project.create({ name: "Brand refresh" });
    const ali = await join("ali", "staff");
    const zara = await join("zara", "staff");
    await owner.project.addMember({ projectId: id, membershipId: ali.id });
    await owner.project.addMember({ projectId: id, membershipId: zara.id });

    const created = await owner.task.create({
      title: "Draw the new logo",
      projectId: id,
      assigneeIds: [ali.id, zara.id, ali.id],
    });
    expect(created.assigneeIds.toSorted()).toEqual([ali.id, zara.id].toSorted());
    expect(created.assignees.map((one) => one.name).toSorted()).toEqual(["ali", "zara"]);

    for (const person of [ali, zara]) {
      const work = await person.api.myWork.list();
      expect(work.groups).toHaveLength(1);
      expect(work.groups[0].project).toMatchObject({ id, name: "Brand refresh", company: null });
      expect(work.groups[0].tasks.map((one) => one.id)).toEqual([created.id]);
      expect((await person.api.inbox.list()).items.map((one) => one.id)).toEqual([created.id]);
    }
    const ownerInbox = await owner.inbox.list();
    expect(ownerInbox.items).toEqual([]);
    expect(ownerInbox.waitingOnOthers.map((one) => one.id)).toEqual([created.id]);

    // Ali finishes it: it leaves everyone's lists.
    await ali.api.task.complete({ id: created.id });
    expect((await zara.api.myWork.list()).groups).toEqual([]);
    expect((await owner.inbox.list()).waitingOnOthers).toEqual([]);
    expect((await owner.project.get({ id })).tasks[0]).toMatchObject({ status: "done" });
  });

  it("lists the caller's recently closed tasks in My work's Done", async () => {
    const { owner } = await agency();
    const open = await owner.task.create({ title: "Still open" });
    const done = await owner.task.create({ title: "Shipped" });
    const dropped = await owner.task.create({ title: "Dropped" });
    await owner.task.complete({ id: done.id });
    await owner.task.setStatus({ id: dropped.id, status: "wont_do" });
    const closed = await owner.myWork.done();
    expect(closed.map((one) => one.title).toSorted()).toEqual(["Dropped", "Shipped"]);
    expect(closed.some((one) => one.id === open.id)).toBe(false);
  });

  it("briefs This week: urgent work across the team, what slipped, and only what the caller sees", async () => {
    const { owner, join } = await agency();
    const ali = await join("ali", "staff");
    const web = await owner.project.create({ name: "Website" });
    const hidden = await owner.project.create({ name: "Hidden" });
    await owner.project.addMember({ projectId: web.id, membershipId: ali.id });
    const hot = await owner.task.create({
      title: "Fix checkout",
      projectId: web.id,
      priority: "urgent",
    });
    await owner.task.create({ title: "Secret", projectId: hidden.id, priority: "high" });
    await owner.task.create({ title: "Calm", projectId: web.id, priority: "low" });

    const mine = await owner.week.get();
    expect(mine.urgent.map((one) => one.title).toSorted()).toEqual(["Fix checkout", "Secret"]);
    expect(mine.dueThisWeek).toHaveLength(7);
    expect(mine.dueThisWeek[0].day).toBe(mine.weekStart);
    expect(mine.lastWeek.to < mine.weekStart).toBe(true);

    // Ali is on Website only: the hidden project's task stays out of his briefing.
    const his = await ali.api.week.get();
    expect(his.urgent.map((one) => one.id)).toEqual([hot.id]);
    // Staff without the finance reports see no money.
    expect(his.money).toBeNull();
  });

  it("groups My work by project, with tasks on no project last", async () => {
    const { owner } = await agency();
    const oro = await owner.company.create({ name: "Oro Coffee" });
    const web = await owner.project.create({ name: "Website", companyId: oro.id });
    const app = await owner.project.create({ name: "App" });
    await owner.task.create({ title: "Loose end" });
    await owner.task.create({ title: "Hero copy", projectId: web.id });
    await owner.task.create({ title: "Splash screen", projectId: app.id });
    const work = await owner.myWork.list();
    expect(
      work.groups.map((group) => [
        group.project?.name ?? null,
        group.project?.company?.name ?? null,
        group.tasks.map((one) => one.title),
      ]),
    ).toEqual([
      ["App", null, ["Splash screen"]],
      ["Website", "Oro Coffee", ["Hero copy"]],
      [null, null, ["Loose end"]],
    ]);
  });

  it("leaves a task open to anyone until someone claims it", async () => {
    const { owner, join } = await agency();
    const { id } = await owner.project.create({ name: "Support" });
    const sana = await join("sana", "staff");
    await owner.project.addMember({ projectId: id, membershipId: sana.id });
    const open = await owner.task.create({ title: "Answer Oro", projectId: id, assigneeIds: [] });
    expect(open.assigneeIds).toEqual([]);
    expect((await owner.inbox.list()).waitingOnOthers).toEqual([]);

    const claimed = await sana.api.task.claim({ id: open.id });
    expect(claimed.assigneeIds).toEqual([sana.id]);
    expect(await errorCode(owner.task.claim({ id: open.id }))).toBe("CONFLICT");
    expect((await owner.inbox.list()).waitingOnOthers.map((one) => one.id)).toEqual([open.id]);
  });

  it("reassigns a task, and only to people on its project", async () => {
    const { owner, ownerId, join } = await agency();
    const { id } = await owner.project.create({ name: "Audit" });
    const onIt = await join("on-it", "staff");
    const offIt = await join("off-it", "staff");
    await owner.project.addMember({ projectId: id, membershipId: onIt.id });
    const created = await owner.task.create({ title: "Check the logs", projectId: id });
    expect(created.assigneeIds).toEqual([ownerId]);

    expect(
      await errorCode(owner.task.setAssignees({ id: created.id, assigneeIds: [offIt.id] })),
    ).toBe("BAD_REQUEST");
    const moved = await owner.task.setAssignees({ id: created.id, assigneeIds: [onIt.id] });
    expect(moved.assigneeIds).toEqual([onIt.id]);
    expect((await onIt.api.inbox.list()).items.map((one) => one.id)).toEqual([created.id]);
    expect(await errorCode(offIt.api.task.complete({ id: created.id }))).toBe("NOT_FOUND");
  });

  it("lists the people who do the work, without clients", async () => {
    const { owner, join } = await agency();
    await join("sana", "staff");
    await join("oro-client", "client");
    expect((await owner.member.list()).map((one) => [one.name, one.owner])).toEqual([
      ["owner", true],
      ["sana", false],
    ]);
  });
});

describe("client members and projects", () => {
  it("get nothing from companies, projects, My work or task changes (ADR 0003)", async () => {
    const { owner, join } = await agency();
    const oro = await owner.company.create({ name: "Oro Coffee" });
    const { id } = await owner.project.create({ name: "Website", companyId: oro.id });
    const ownersTask = await owner.task.create({
      title: "Internal",
      projectId: id,
      assigneeIds: [],
    });
    const client = await join("oro-client", "client");

    const calls: Array<() => Promise<object>> = [
      () => client.api.company.list(),
      () => client.api.company.create({ name: "Mine" }),
      () => client.api.project.list(),
      () => client.api.project.get({ id }),
      () => client.api.project.create({ name: "Mine" }),
      () => client.api.project.update({ id, status: "done" }),
      () => client.api.project.addMember({ projectId: id, membershipId: client.id }),
      () => client.api.myWork.list(),
      () => client.api.member.list(),
      () => client.api.task.create({ title: "From the client", projectId: id }),
      () => client.api.task.claim({ id: ownersTask.id }),
      () => client.api.task.setAssignees({ id: ownersTask.id, assigneeIds: [client.id] }),
    ];
    for (const call of calls) {
      expect(await errorCode(call())).toBe("FORBIDDEN");
    }
  });

  it("are never put on a project or a task", async () => {
    const { owner, join } = await agency();
    const { id } = await owner.project.create({ name: "Website" });
    const client = await join("oro-client", "client");
    expect(
      await errorCode(owner.project.addMember({ projectId: id, membershipId: client.id })),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.task.create({ title: "For the client", projectId: id, assigneeIds: [client.id] }),
      ),
    ).toBe("BAD_REQUEST");
  });
});

describe("row-level security for companies and projects", () => {
  it("keeps one workspace's companies, projects and assignees out of another", async () => {
    const alpha = await agency("Alpha");
    const secretCompany = await alpha.owner.company.create({ name: "Alpha's client" });
    const secret = await alpha.owner.project.create({
      name: "Alpha's project",
      companyId: secretCompany.id,
    });
    const secretTask = await alpha.owner.task.create({ title: "Alpha", projectId: secret.id });

    const bravo = await agency("Bravo");
    await bravo.owner.company.create({ name: "Bravo's client" });
    await bravo.owner.project.create({ name: "Bravo's project" });
    await bravo.owner.task.create({ title: "Bravo" });

    // Through the API.
    expect((await bravo.owner.company.list()).map((one) => one.name)).toEqual(["Bravo's client"]);
    expect((await bravo.owner.project.list()).map((one) => one.name)).toEqual(["Bravo's project"]);
    expect(await errorCode(bravo.owner.project.get({ id: secret.id }))).toBe("NOT_FOUND");
    expect(await errorCode(bravo.owner.task.create({ title: "x", projectId: secret.id }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(bravo.owner.task.claim({ id: secretTask.id }))).toBe("NOT_FOUND");
    expect(
      await errorCode(
        bravo.owner.project.addMember({ projectId: secret.id, membershipId: bravo.ownerId }),
      ),
    ).toBe("NOT_FOUND");

    // Straight at the database with no filter at all: the policies alone hide Alpha's rows.
    const seen = await database.withWorkspace(bravo.ws.id, async (tx) => ({
      companies: await tx.select().from(company),
      projects: await tx.select().from(project),
      members: await tx.select().from(projectMember),
      assignees: await tx.select().from(taskAssignee),
    }));
    for (const rows of Object.values(seen)) {
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.workspaceId === bravo.ws.id)).toBe(true);
    }

    // Nor can Bravo write rows into Alpha.
    const writes = [
      () =>
        database.withWorkspace(bravo.ws.id, (tx) =>
          tx
            .insert(company)
            .values({ workspaceId: alpha.ws.id, name: "Sneaky", createdById: alpha.ownerId }),
        ),
      () =>
        database.withWorkspace(bravo.ws.id, (tx) =>
          tx
            .insert(project)
            .values({ workspaceId: alpha.ws.id, name: "Sneaky", createdById: alpha.ownerId }),
        ),
      () =>
        database.withWorkspace(bravo.ws.id, (tx) =>
          tx.insert(taskAssignee).values({
            workspaceId: alpha.ws.id,
            taskId: secretTask.id,
            membershipId: alpha.ownerId,
          }),
        ),
    ];
    for (const write of writes) {
      await expect(write()).rejects.toThrow();
    }
  });
});

/** Runs a query as the role the app server connects as. */
const asServer = <T>(
  query: (tx: Parameters<Parameters<typeof database.db.transaction>[0]>[0]) => Promise<T>,
) =>
  database.db.transaction(async (tx) => {
    await tx.execute(sql`set local role basewyse_server`);
    return query(tx);
  });

describe("the server's database role", () => {
  it("is not a superuser, and reaches workspace data only through basewyse_app", async () => {
    const [role] = await database.db.execute<{ super: boolean; bypass: boolean }>(
      sql`select rolsuper as super, rolbypassrls as bypass from pg_roles where rolname = 'basewyse_server'`,
    );
    expect(role).toEqual({ super: false, bypass: false });

    // Better Auth's tables, yes.
    await expect(asServer((tx) => tx.select().from(membership).limit(1))).resolves.toBeDefined();
    // Workspace data, not without switching into basewyse_app.
    for (const table of [task, taskAssignee, company, project, projectMember]) {
      await expect(asServer((tx) => tx.select().from(table).limit(1))).rejects.toThrow();
    }
    // Nor the schema.
    await expect(
      asServer((tx) => tx.execute(sql`alter table task add column sneaky text`)),
    ).rejects.toThrow();
  });
});
