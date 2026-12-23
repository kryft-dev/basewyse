// Task numbers, due dates and reviewers (overnight review items 5–7); priority, backlog, won't
// do, subtasks and a task's page (usability session 1).
import { task } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode, events } from "./harness.ts";

afterAll(closeAll);

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe("task numbers", () => {
  it("numbers each workspace's tasks from 1, uniquely, even when added at the same moment", async () => {
    const alpha = await agency("Alpha");
    const bravo = await agency("Bravo");
    const sana = await alpha.join("sana", "staff");
    const made = await Promise.all([
      ...Array.from({ length: 12 }, (_one, index) =>
        alpha.owner.task.create({ title: `A${index}` }),
      ),
      ...Array.from({ length: 12 }, (_one, index) => sana.api.task.create({ title: `S${index}` })),
    ]);
    expect(made.map((one) => one.number).toSorted((a, b) => a - b)).toEqual(
      Array.from({ length: 24 }, (_one, index) => index + 1),
    );
    // Another workspace counts on its own.
    expect((await bravo.owner.task.create({ title: "First" })).number).toBe(1);
    // A number never changes.
    await expect(
      database.withWorkspace(alpha.ws.id, (tx) =>
        tx.update(task).set({ number: 999 }).where(eq(task.id, made[0].id)),
      ),
    ).rejects.toThrow();
  });
});

describe("due dates", () => {
  it("puts overdue tasks first in the Inbox, flagged", async () => {
    const { owner } = await agency();
    await owner.task.create({ title: "Later", dueOn: day(5) });
    await owner.task.create({ title: "No date" });
    const late = await owner.task.create({ title: "Late", dueOn: day(-2) });
    expect(late.overdue).toBe(true);
    const inbox = await owner.inbox.list();
    expect(inbox.items.map((one) => [one.title, one.overdue])).toEqual([
      ["Late", true],
      ["Later", false],
      ["No date", false],
    ]);
    const moved = await owner.task.update({ id: late.id, dueOn: day(1) });
    expect(moved.overdue).toBe(false);
  });
});

describe("reviewers", () => {
  it("sends a task in review to its reviewer's Inbox, and lets them move it on", async () => {
    const { owner, join } = await agency();
    const dev = await join("dev", ["developer"]);
    const lead = await join("lead", ["project_manager"]);
    const mine = await dev.api.task.create({ title: "Build the form" });
    expect(await errorCode(dev.api.task.setStatus({ id: mine.id, status: "in_review" }))).toBe(
      "BAD_REQUEST",
    );
    await dev.api.task.update({ id: mine.id, reviewerId: lead.id });
    const inReview = await dev.api.task.setStatus({ id: mine.id, status: "in_review" });
    expect(inReview).toMatchObject({ status: "in_review", reviewer: { id: lead.id } });

    const theirs = await lead.api.inbox.list();
    expect(theirs.reviews.map((one) => one.id)).toEqual([mine.id]);
    expect(await lead.api.task.get({ id: mine.id })).toMatchObject({
      canWork: true,
      canEdit: false,
    });
    expect(await dev.api.task.get({ id: mine.id })).toMatchObject({ canWork: true, canEdit: true });
    expect((await owner.inbox.list()).reviews).toEqual([]);
    expect(await errorCode(lead.api.task.eligiblePeople({ taskId: mine.id }))).toBe("FORBIDDEN");
    expect(await errorCode(lead.api.task.update({ id: mine.id, title: "Renamed" }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(lead.api.task.setAssignees({ id: mine.id, assigneeIds: [lead.id] })),
    ).toBe("FORBIDDEN");
    expect(await errorCode(lead.api.task.setStatus({ id: mine.id, status: "wont_do" }))).toBe(
      "FORBIDDEN",
    );
    expect(await errorCode(dev.api.task.update({ id: mine.id, reviewerId: null }))).toBe(
      "BAD_REQUEST",
    );
    // The reviewer sends it back, then the author asks again and the reviewer finishes it.
    await lead.api.task.setStatus({ id: mine.id, status: "doing" });
    expect((await lead.api.inbox.list()).reviews).toEqual([]);
    expect(await errorCode(lead.api.task.setStatus({ id: mine.id, status: "done" }))).toBe(
      "NOT_FOUND",
    );
    await dev.api.task.setStatus({ id: mine.id, status: "in_review" });
    const done = await lead.api.task.setStatus({ id: mine.id, status: "done" });
    expect(done.status).toBe("done");
    expect(done.completedAt).toBeInstanceOf(Date);
    const reopened = await dev.api.task.setStatus({ id: mine.id, status: "to_do" });
    expect(reopened).toMatchObject({ status: "to_do", completedAt: null });
    await dev.api.task.setStatus({ id: mine.id, status: "in_review" });
    expect(await lead.api.task.complete({ id: mine.id })).toMatchObject({ status: "done" });
    expect(await dev.api.task.update({ id: mine.id, reviewerId: null })).toMatchObject({
      reviewerId: null,
    });
  });

  it("serializes putting a task in review with removing its reviewer", async () => {
    const { owner, ownerId } = await agency();
    const { id } = await owner.task.create({ title: "Concurrent review", reviewerId: ownerId });

    const results = await Promise.all([
      errorCode(owner.task.update({ id, reviewerId: null })),
      errorCode(owner.task.setStatus({ id, status: "in_review" })),
    ]);
    expect(results.toSorted()).toEqual(["BAD_REQUEST", "no error"]);
    const current = await owner.task.get({ id });
    expect(current).toMatchObject(
      results[0] === "no error"
        ? { status: "to_do", reviewerId: null }
        : { status: "in_review", reviewerId: ownerId },
    );
  });
});

describe("task people", () => {
  it("uses the same project restrictions for picker options and assignment changes", async () => {
    const { owner, ownerId, ws, join } = await agency();
    const other = await agency();
    const company = await owner.company.create({ name: "Oro Coffee" });
    const { id: projectId } = await owner.project.create({ name: "Launch", companyId: company.id });
    const alice = await join("Alice", ["developer"]);
    const bea = await join("Bea", ["contractor"]);
    const outside = await join("Outside", ["developer"]);
    const removed = await join("Removed", ["developer"]);
    const client = await join("Client", "client", company.id);
    await owner.project.addMember({ projectId, membershipId: alice.id, role: "contributor" });
    await owner.project.addMember({ projectId, membershipId: bea.id, role: "contributor" });
    await owner.project.addMember({ projectId, membershipId: removed.id, role: "contributor" });
    await owner.member.remove({ id: removed.id });

    const eligible = await owner.task.eligiblePeople({ projectId });
    expect(new Set(eligible.assignees.map(({ id }) => id))).toEqual(
      new Set([ownerId, alice.id, bea.id]),
    );
    expect(eligible.reviewers).toEqual(eligible.assignees);
    expect(await bea.api.task.eligiblePeople({ projectId })).toEqual({
      assignees: [{ id: bea.id, name: "Bea" }],
      reviewers: eligible.reviewers,
    });
    expect(await errorCode(outside.api.task.eligiblePeople({ projectId }))).toBe("NOT_FOUND");
    expect(await errorCode(other.owner.task.eligiblePeople({ projectId }))).toBe("NOT_FOUND");
    expect(await errorCode(client.api.task.eligiblePeople({ projectId }))).toBe("FORBIDDEN");
    expect((await owner.task.eligiblePeople({})).assignees.map(({ id }) => id)).toContain(
      outside.id,
    );

    const created = await alice.api.task.create({
      projectId,
      title: "Build the form",
      reviewerId: bea.id,
    });
    expect(await owner.task.eligiblePeople({ taskId: created.id })).toEqual(eligible);
    expect(await errorCode(owner.task.update({ id: created.id, reviewerId: outside.id }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await errorCode(owner.task.setAssignees({ id: created.id, assigneeIds: [removed.id] })),
    ).toBe("BAD_REQUEST");
    expect((await alice.api.inbox.list()).items.map(({ id }) => id)).toEqual([created.id]);
    await owner.task.setAssignees({ id: created.id, assigneeIds: [bea.id] });
    expect((await alice.api.inbox.list()).items).toEqual([]);
    expect((await bea.api.inbox.list()).items.map(({ id }) => id)).toEqual([created.id]);
    await bea.api.task.setStatus({ id: created.id, status: "in_review" });
    await owner.task.update({ id: created.id, reviewerId: alice.id });
    expect(events.at(-1)).toEqual({ type: "task.changed", workspaceId: ws.id, taskId: created.id });
    expect((await bea.api.inbox.list()).reviews).toEqual([]);
    expect((await alice.api.inbox.list()).reviews.map(({ id }) => id)).toEqual([created.id]);
  });
});

describe("priority", () => {
  it("is normal unless set, changes with an update, and puts urgent first in the Inbox", async () => {
    const { owner } = await agency();
    const plain = await owner.task.create({ title: "Plain" });
    expect(plain.priority).toBe("normal");
    const high = await owner.task.create({ title: "High", priority: "high" });
    expect(high.priority).toBe("high");
    const low = await owner.task.create({ title: "Low", priority: "low" });
    expect((await owner.task.update({ id: low.id, priority: "urgent" })).priority).toBe("urgent");
    expect((await owner.inbox.list()).items.map((one) => one.title)).toEqual([
      "Low",
      "High",
      "Plain",
    ]);
  });
});

describe("backlog", () => {
  it("keeps backlog tasks out of the Inbox and Waiting on others, but in My work", async () => {
    const { owner, join } = await agency();
    const sana = await join("sana", "staff");
    const later = await owner.task.create({ title: "Some day" });
    await owner.task.setStatus({ id: later.id, status: "backlog" });
    const theirs = await owner.task.create({ title: "Theirs", assigneeIds: [sana.id] });
    await sana.api.task.setStatus({ id: theirs.id, status: "backlog" });

    const inbox = await owner.inbox.list();
    expect(inbox.items).toEqual([]);
    expect(inbox.waitingOnOthers).toEqual([]);
    expect((await sana.api.inbox.list()).items).toEqual([]);
    const work = await owner.myWork.list();
    expect(
      work.groups.flatMap((group) => group.tasks.map((one) => [one.title, one.status])),
    ).toEqual([["Some day", "backlog"]]);

    // Planned: back in the Inbox.
    await owner.task.setStatus({ id: later.id, status: "to_do" });
    expect((await owner.inbox.list()).items.map((one) => one.id)).toEqual([later.id]);
  });
});

describe("won't do", () => {
  it("closes a task like done, and a removed member stays on it", async () => {
    const { owner, join } = await agency();
    const { id: projectId } = await owner.project.create({ name: "Site" });
    const sana = await join("sana", "staff");
    await owner.project.addMember({ projectId, membershipId: sana.id });
    const dropped = await owner.task.create({
      title: "Old idea",
      projectId,
      assigneeIds: [sana.id],
      dueOn: day(-3),
    });
    expect(dropped.overdue).toBe(true);
    expect((await owner.inbox.list()).waitingOnOthers.map((one) => one.id)).toEqual([dropped.id]);

    const closed = await sana.api.task.setStatus({ id: dropped.id, status: "wont_do" });
    expect(closed).toMatchObject({ status: "wont_do", overdue: false });
    expect(closed.completedAt).toBeInstanceOf(Date);
    expect((await sana.api.inbox.list()).items).toEqual([]);
    expect((await sana.api.myWork.list()).groups).toEqual([]);
    expect((await owner.inbox.list()).waitingOnOthers).toEqual([]);

    // Reopened, it is open again.
    const reopened = await sana.api.task.setStatus({ id: dropped.id, status: "to_do" });
    expect(reopened.completedAt).toBeNull();
    await sana.api.task.setStatus({ id: dropped.id, status: "wont_do" });

    await owner.member.remove({ id: sana.id });
    const page = await owner.project.get({ id: projectId });
    expect(page.tasks.find((one) => one.id === dropped.id)!.assigneeIds).toEqual([sana.id]);
  });
});

describe("subtasks", () => {
  it("go on their parent's project, one level deep, and show on the task's page", async () => {
    const { owner, join } = await agency();
    const { id: projectId } = await owner.project.create({ name: "Site" });
    const parent = await owner.task.create({ title: "Launch", projectId });
    expect(parent.parentId).toBeNull();
    const step = await owner.task.create({ title: "Write copy", parentId: parent.id });
    expect(step).toMatchObject({ parentId: parent.id, projectId, project: { id: projectId } });
    const second = await owner.task.create({ title: "Pick photos", parentId: parent.id });

    expect(await errorCode(owner.task.create({ title: "Too deep", parentId: step.id }))).toBe(
      "BAD_REQUEST",
    );
    const { id: otherProject } = await owner.project.create({ name: "Other" });
    expect(
      await errorCode(
        owner.task.create({ title: "Elsewhere", parentId: parent.id, projectId: otherProject }),
      ),
    ).toBe("BAD_REQUEST");

    // Someone who cannot see the parent cannot add a step to it.
    const sana = await join("sana", "staff");
    expect(await errorCode(sana.api.task.create({ title: "Sneaky", parentId: parent.id }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(sana.api.task.get({ id: parent.id }))).toBe("NOT_FOUND");

    const page = await owner.task.get({ id: parent.id });
    expect(page.parent).toBeNull();
    expect(page.subtasks.map((one) => one.id)).toEqual([step.id, second.id]);
    const stepPage = await owner.task.get({ id: step.id });
    expect(stepPage.parent).toEqual({ id: parent.id, number: parent.number, title: "Launch" });
    expect(stepPage.subtasks).toEqual([]);
  });
});

describe("a task's page", () => {
  it("shows its notes and client, and whether the caller may change it", async () => {
    const { owner, join } = await agency();
    const oro = await owner.company.create({ name: "Oro Coffee" });
    const { id: projectId } = await owner.project.create({ name: "Website", companyId: oro.id });
    const made = await owner.task.create({ title: "Hero", projectId, notes: "Use the new logo." });
    await owner.task.update({ id: made.id, notes: "Use the new logo, in white." });

    const page = await owner.task.get({ id: made.id });
    expect(page).toMatchObject({
      id: made.id,
      notes: "Use the new logo, in white.",
      company: { id: oro.id, name: "Oro Coffee" },
      canWork: true,
    });
    expect(page.channels.map((one) => one.kind).toSorted()).toEqual(["client", "project"]);

    const vic = await join("vic", "staff");
    await owner.project.addMember({ projectId, membershipId: vic.id, role: "viewer" });
    expect(await vic.api.task.get({ id: made.id })).toMatchObject({
      notes: "Use the new logo, in white.",
      canWork: false,
    });

    const loose = await owner.task.create({ title: "Loose" });
    expect(await owner.task.get({ id: loose.id })).toMatchObject({
      notes: "",
      company: null,
      channels: [],
    });
  });
});
