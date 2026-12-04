// Task numbers, due dates and reviewers (overnight review items 5–7).
import { task } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode } from "./harness.ts";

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
    expect((await owner.inbox.list()).reviews).toEqual([]);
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
  });
});
