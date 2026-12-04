// Row-level security for staff (docs/database-roles.md, Staff). The API already keeps staff to the
// projects they are on, the deals they own and the channels they read, and away from money. These
// tests query the tables directly as a staff member, as a forgetful query would, to show the
// database says the same underneath.
import {
  channel,
  channelMember,
  deal,
  invoice,
  invoiceLine,
  invoiceSequence,
  journalEntry,
  journalLine,
  ledgerAccount,
  ledgerBalance,
  message,
  payment,
  project,
  projectMember,
  task,
  taskAssignee,
} from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { preset, visibilityOf } from "@basewyse/db/permissions";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database } from "./harness.ts";

/** What a member who was staff sees now: Developer and Sales rep (migration 0014). */
const STAFF_SEES = visibilityOf({
  owner: false,
  client: false,
  permissions: ["developer", "sales_rep"].flatMap((key) => preset(key)?.permissions ?? []),
});

afterAll(closeAll);

const lines = [{ description: "Design", quantity: 1, unitPriceMinor: 50_000 }];

/** The message a failed write gives, from Postgres. */
async function failure(promise: Promise<unknown>) {
  return promise.then(
    () => "no error",
    (error: unknown) => {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      return cause instanceof Error ? cause.message : String(cause);
    },
  );
}

/**
 * A studio where Sana (staff) is on one project and not another, owns one deal of two, is in one
 * private channel of two, and the owner has sent an invoice and taken a payment.
 */
async function studio() {
  const team = await agency("Studio");
  const { owner, ownerId, ws } = team;
  const sana = await team.join("sana", "staff");
  const omar = await team.join("omar", "staff");
  const oro = await owner.company.create({ name: "Oro" });
  const mine = await owner.project.create({ name: "Mine", companyId: oro.id });
  const theirs = await owner.project.create({ name: "Theirs", companyId: oro.id });
  await owner.project.addMember({ projectId: mine.id, membershipId: sana.id });
  await owner.project.addMember({ projectId: theirs.id, membershipId: omar.id });
  const onMine = await owner.task.create({ title: "On mine", projectId: mine.id, assigneeIds: [] });
  const onTheirs = await owner.task.create({
    title: "On theirs",
    projectId: theirs.id,
    assigneeIds: [omar.id],
  });
  const ownersOwn = await owner.task.create({ title: "Owner's own" });
  const sanasOwn = await sana.api.task.create({ title: "Sana's own" });
  const handedToSana = await owner.task.create({ title: "For Sana", assigneeIds: [sana.id] });
  const sanasDeal = await owner.deal.create({
    title: "Sana's",
    companyId: oro.id,
    ownerId: sana.id,
  });
  const othersDeal = await owner.deal.create({ title: "Owner's", companyId: oro.id });
  const inIt = await owner.channel.create({ name: "in", isPrivate: true, memberIds: [sana.id] });
  const outOfIt = await owner.channel.create({ name: "out", isPrivate: true });
  await owner.message.send({ channelId: outOfIt.id, body: "Secret" });
  const theirsPage = await owner.project.get({ id: theirs.id });
  await owner.message.send({ channelId: theirsPage.channels[0].id, body: "Theirs only" });
  const draft = await owner.invoice.create({ companyId: oro.id, currency: "USD", lines });
  await owner.invoice.send({ id: draft.id });
  await owner.payment.record({ invoiceId: draft.id, amountMinor: 10_000 });
  const asStaff = <T>(fn: Parameters<typeof database.withWorkspace<T>>[1], who = sana.id) =>
    database.withWorkspace(ws.id, fn, { membershipId: who, visibility: STAFF_SEES });
  return {
    ...team,
    ownerId,
    sana,
    omar,
    oro,
    mine,
    theirs,
    tasks: { onMine, onTheirs, ownersOwn, sanasOwn, handedToSana },
    deals: { sanasDeal, othersDeal },
    channels: { inIt, outOfIt, theirs: theirsPage.channels.map((one) => one.id) },
    asStaff,
  };
}

describe("row-level security for staff", () => {
  it("hides all of the money", async () => {
    const { asStaff, ws } = await studio();
    const seen = await asStaff(async (tx) => ({
      invoices: await tx.select({ id: invoice.id }).from(invoice),
      invoiceLines: await tx.select({ id: invoiceLine.id }).from(invoiceLine),
      sequences: await tx.select({ id: invoiceSequence.workspaceId }).from(invoiceSequence),
      entries: await tx.select({ id: journalEntry.id }).from(journalEntry),
      ledgerLines: await tx.select({ id: journalLine.id }).from(journalLine),
      accounts: await tx.select({ id: ledgerAccount.id }).from(ledgerAccount),
      balances: await tx.select({ id: ledgerBalance.accountId }).from(ledgerBalance),
      payments: await tx.select({ id: payment.id }).from(payment),
    }));
    expect(seen).toEqual({
      invoices: [],
      invoiceLines: [],
      sequences: [],
      entries: [],
      ledgerLines: [],
      accounts: [],
      balances: [],
      payments: [],
    });
    // Nor can they write any.
    expect(
      await failure(
        asStaff((tx) =>
          tx.insert(ledgerAccount).values({
            workspaceId: ws.id,
            code: "mine",
            path: "Income:Mine",
            kind: "income",
            name: "Mine",
          }),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("shows only the projects they are on, and those projects' members", async () => {
    const { asStaff, mine, theirs, sana, ws } = await studio();
    const seen = await asStaff(async (tx) => ({
      projects: await tx.select({ id: project.id }).from(project),
      onProjects: await tx.select({ id: projectMember.projectId }).from(projectMember),
    }));
    expect(seen.projects).toEqual([{ id: mine.id }]);
    expect(new Set(seen.onProjects.map((one) => one.id))).toEqual(new Set([mine.id]));
    // Putting themselves on a project they cannot see is refused.
    expect(
      await failure(
        asStaff((tx) =>
          tx
            .insert(projectMember)
            .values({ workspaceId: ws.id, projectId: theirs.id, membershipId: sana.id }),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("shows the tasks of their projects, and the tasks they made or that are on them", async () => {
    const { asStaff, tasks } = await studio();
    const seen = await asStaff(async (tx) => ({
      tasks: await tx.select({ id: task.id }).from(task),
      assigned: await tx.select({ id: taskAssignee.taskId }).from(taskAssignee),
    }));
    expect(new Set(seen.tasks.map((one) => one.id))).toEqual(
      new Set([tasks.onMine.id, tasks.sanasOwn.id, tasks.handedToSana.id]),
    );
    expect(seen.assigned.map((one) => one.id)).not.toContain(tasks.onTheirs.id);
    // A forgetful update cannot touch the others.
    const updated = await asStaff((tx) =>
      tx.update(task).set({ title: "Mine now" }).where(eq(task.id, tasks.ownersOwn.id)).returning(),
    );
    expect(updated).toEqual([]);
  });

  it("shows only the deals they own", async () => {
    const { asStaff, deals, sana, oro, ownerId, ws } = await studio();
    const seen = await asStaff((tx) => tx.select({ id: deal.id }).from(deal));
    expect(seen).toEqual([{ id: deals.sanasDeal.id }]);
    // Nor can they add one for someone else.
    expect(
      await failure(
        asStaff((tx) =>
          tx.insert(deal).values({
            workspaceId: ws.id,
            companyId: oro.id,
            title: "Not mine",
            stageId: deals.sanasDeal.stage.id,
            ownerId,
            createdById: sana.id,
          }),
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("shows only the channels they read, and their messages", async () => {
    const { asStaff, channels, mine } = await studio();
    const seen = await asStaff(async (tx) => ({
      channels: await tx.select({ id: channel.id, projectId: channel.projectId }).from(channel),
      members: await tx.select({ id: channelMember.channelId }).from(channelMember),
      messages: await tx.select({ body: message.body }).from(message),
    }));
    const ids = seen.channels.map((one) => one.id);
    expect(ids).toContain(channels.inIt.id);
    expect(ids).not.toContain(channels.outOfIt.id);
    for (const id of channels.theirs) {
      expect(ids).not.toContain(id);
    }
    // The public general channel, and Mine's two.
    expect(seen.channels.filter((one) => one.projectId === mine.id)).toHaveLength(2);
    expect(seen.members.map((one) => one.id)).not.toContain(channels.outOfIt.id);
    expect(seen.messages.map((one) => one.body)).not.toContain("Secret");
    expect(seen.messages.map((one) => one.body)).not.toContain("Theirs only");
  });

  it("leaves owners and admins unnarrowed, and the API still works for staff", async () => {
    const { ws, join, sana, mine, tasks, oro } = await studio();
    const admin = await join("admin", "admin");
    const everything = await database.withWorkspace(ws.id, async (tx) => ({
      projects: await tx.select({ id: project.id }).from(project),
      invoices: await tx.select({ id: invoice.id }).from(invoice),
    }));
    expect(everything.projects).toHaveLength(2);
    expect(everything.invoices).toHaveLength(1);
    expect((await admin.api.invoice.list({})).invoices).toHaveLength(1);

    // Staff hand a task of theirs to someone else, and make a private channel.
    const handed = await sana.api.task.setAssignees({
      id: tasks.handedToSana.id,
      assigneeIds: [admin.id],
    });
    expect(handed.assigneeIds).toEqual([admin.id]);
    const room = await sana.api.channel.create({ name: "room", isPrivate: true });
    expect((await sana.api.channel.get({ id: room.id })).joined).toBe(true);
    // And the rest of their day.
    expect((await sana.api.project.list()).map((one) => one.id)).toEqual([mine.id]);
    expect((await sana.api.company.list()).map((one) => one.id)).toEqual([oro.id]);
    await sana.api.task.claim({ id: tasks.onMine.id });
    await sana.api.task.complete({ id: tasks.onMine.id });
  });
});
