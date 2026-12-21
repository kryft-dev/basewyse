import { spawn } from "node:child_process";
import { once } from "node:events";

import { membership, membershipRole } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { startJobWorker } from "../src/job-worker.ts";
import { JOB_ATTEMPTS, JOB_QUEUE, openJobQueue } from "../src/jobs.ts";
import type { JobStore } from "../src/jobs.ts";
import { accessCache, agency, closeAll, database } from "./harness.ts";

const redisUrl = process.env.REDIS_URL!;
let store: JobStore;
let producer: ReturnType<typeof openJobQueue>;
let worker: ReturnType<typeof startJobWorker> | undefined;

beforeEach(() => {
  store = { redisUrl, prefix: `test:jobs:${crypto.randomUUID()}` };
  producer = openJobQueue(store);
});

afterEach(async () => {
  vi.restoreAllMocks();
  try {
    await worker?.close();
    await producer.queue.obliterate({ force: true });
  } finally {
    worker = undefined;
    await producer.close();
  }
});

afterAll(closeAll);

async function inState(id: string, state: string) {
  await expect
    .poll(async () => (await producer.queue.getJob(id))?.getState(), { timeout: 12_000 })
    .toBe(state);
  return (await producer.queue.getJob(id))!;
}

it("survives a queue reconnect, runs when due, and accepts the same operation only once", async () => {
  const { owner, ownerId, ws } = await agency();
  const project = await owner.project.create({ name: "Scheduled" });
  const data = {
    workspaceId: ws.id,
    membershipId: ownerId,
    projectId: project.id,
    operationId: crypto.randomUUID(),
  };
  const runAt = new Date(Date.now() + 2000);
  const ids = await Promise.all([
    producer.enqueueProjectCheck(data, runAt),
    producer.enqueueProjectCheck(data, runAt),
  ]);
  const [id] = ids;
  expect(ids).toEqual([id, id]);
  expect(await producer.queue.getDelayedCount()).toBe(1);

  await producer.close();
  producer = openJobQueue(store);
  worker = startJobWorker(database.db, store);

  const job = await inState(id, "completed");
  expect(job.processedOn).toBeGreaterThanOrEqual(runAt.getTime());
  expect(job.returnvalue).toEqual({ projectId: project.id });
  expect(await producer.enqueueProjectCheck(data)).toBe(id);
  expect((await inState(id, "completed")).attemptsStarted).toBe(1);
  expect(await producer.queue.getWaitingCount()).toBe(0);
});

it("redelivers an active job after its worker process dies", async () => {
  const { owner, ownerId, ws } = await agency();
  const project = await owner.project.create({ name: "Interrupted" });
  const id = await producer.enqueueProjectCheck({
    workspaceId: ws.id,
    membershipId: ownerId,
    projectId: project.id,
    operationId: crypto.randomUUID(),
  });

  // Reserve a real job in a different process and stop before it can acknowledge it.
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { Worker } from 'bullmq';
       import { Redis } from 'ioredis';
       const connection = new Redis(process.env.JOBS_TEST_REDIS_URL, { maxRetriesPerRequest: null });
       new Worker(${JSON.stringify(JOB_QUEUE)}, () => new Promise(() => {}), {
         prefix: process.env.JOBS_TEST_PREFIX, connection, lockDuration: 800, stalledInterval: 250,
       });`,
    ],
    {
      cwd: new URL("../", import.meta.url),
      env: { ...process.env, JOBS_TEST_REDIS_URL: redisUrl, JOBS_TEST_PREFIX: store.prefix },
      stdio: "ignore",
    },
  );
  const childClosed = once(child, "close");
  try {
    expect((await inState(id, "active")).attemptsStarted).toBe(1);
  } finally {
    child.kill("SIGKILL");
    await childClosed;
  }

  worker = startJobWorker(database.db, store, { lockDuration: 800, stalledInterval: 250 });
  const completed = await inState(id, "completed");
  expect(completed.attemptsStarted).toBe(2);
  expect(completed.returnvalue).toEqual({ projectId: project.id });
});

it("rechecks stale permissions and removed memberships before doing a delayed job", async () => {
  const { owner, ws, join } = await agency();
  const project = await owner.project.create({ name: "Restricted" });
  const revoked = await join("revoked", "staff");
  const removed = await join("removed", "staff");
  const enqueue = async (membershipId: string) => {
    await owner.project.addMember({ projectId: project.id, membershipId, role: "viewer" });
    return producer.enqueueProjectCheck(
      { workspaceId: ws.id, membershipId, projectId: project.id, operationId: crypto.randomUUID() },
      new Date(Date.now() + 700),
    );
  };
  const unauthorized = await enqueue(revoked.id);
  const inactive = await enqueue(removed.id);
  await accessCache.set(ws.id, revoked.id, ["project.view.project"]);
  await database.db.delete(membershipRole).where(eq(membershipRole.membershipId, revoked.id));
  await database.db
    .update(membership)
    .set({ removedAt: new Date() })
    .where(eq(membership.id, removed.id));

  worker = startJobWorker(database.db, store);
  expect(await inState(unauthorized, "failed")).toMatchObject({
    attemptsStarted: 1,
    failedReason: "Actor lacks permission to view projects",
  });
  expect(await inState(inactive, "failed")).toMatchObject({
    attemptsStarted: 1,
    failedReason: "Actor is no longer a member of this workspace",
  });
});

it("isolates the actor and resource by workspace and limits visibility within it", async () => {
  const ours = await agency("Ours");
  const theirs = await agency("Theirs");
  const project = await ours.owner.project.create({ name: "Local" });
  const otherProject = await theirs.owner.project.create({ name: "Elsewhere" });
  const staff = await ours.join("unassigned", "staff");
  const operationId = crypto.randomUUID();
  const data = {
    workspaceId: ours.ws.id,
    membershipId: ours.ownerId,
    projectId: project.id,
    operationId,
  };
  const [local, remote, wrongActor, wrongProject, hiddenProject] = await Promise.all([
    producer.enqueueProjectCheck(data),
    producer.enqueueProjectCheck({
      workspaceId: theirs.ws.id,
      membershipId: theirs.ownerId,
      projectId: otherProject.id,
      operationId,
    }),
    producer.enqueueProjectCheck({ ...data, membershipId: theirs.ownerId }),
    producer.enqueueProjectCheck({ ...data, projectId: otherProject.id }),
    producer.enqueueProjectCheck({ ...data, membershipId: staff.id }),
  ]);

  worker = startJobWorker(database.db, store);
  expect(local).not.toBe(remote);
  expect((await inState(local, "completed")).returnvalue).toEqual({ projectId: project.id });
  expect((await inState(remote, "completed")).returnvalue).toEqual({ projectId: otherProject.id });
  expect((await inState(wrongActor, "failed")).failedReason).toMatch(/no longer a member/);
  for (const id of [wrongProject, hiddenProject]) {
    expect((await inState(id, "failed")).failedReason).toMatch(/Project is unavailable/);
  }
});

it("retries a transient error with backoff and leaves the exhausted failure visible", async () => {
  const { owner, ownerId, ws } = await agency();
  const project = await owner.project.create({ name: "Retry" });
  const id = await producer.enqueueProjectCheck({
    workspaceId: ws.id,
    membershipId: ownerId,
    projectId: project.id,
    operationId: crypto.randomUUID(),
  });
  const transaction = vi
    .spyOn(database.db, "transaction")
    .mockRejectedValue(new Error("Test outage"));
  worker = startJobWorker(database.db, store);
  const started = Date.now();
  const job = await inState(id, "failed");
  expect(job).toMatchObject({
    attemptsStarted: JOB_ATTEMPTS,
    attemptsMade: JOB_ATTEMPTS,
    failedReason: "Project check could not run",
  });
  expect(transaction).toHaveBeenCalledTimes(JOB_ATTEMPTS);
  expect(job.finishedOn).toBeGreaterThanOrEqual(started + 3000);
  expect((await producer.queue.getFailed()).map((failed) => failed.id)).toEqual([id]);
});
