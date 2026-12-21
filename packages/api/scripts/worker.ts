import { getDatabase } from "@basewyse/db";
import type { Job } from "bullmq";
import { z } from "zod";

import { startJobWorker } from "../src/job-worker.ts";
import { jobStoreFromEnv, openJobQueue } from "../src/jobs.ts";

async function jobSummary(job: Job) {
  return {
    id: job.id,
    state: await job.getState(),
    attempts: job.attemptsMade,
    starts: job.attemptsStarted,
    failedReason: job.failedReason,
  };
}

async function main([command, ...args]: Array<string>) {
  if (command === undefined) {
    const store = jobStoreFromEnv();
    const database = getDatabase();
    const worker = startJobWorker(database.db, store);
    let stopping = false;
    const close = async () => {
      try {
        await worker.close();
      } finally {
        await database.close();
      }
    };
    const shutdown = () => {
      if (stopping) {
        return;
      }
      stopping = true;
      void close().catch(() => {
        console.error("Background job worker could not shut down cleanly");
        process.exitCode = 1;
      });
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
    return;
  }

  if (command === "enqueue-project-check" && (args.length === 4 || args.length === 5)) {
    const [workspaceId, membershipId, projectId, operationId, timestamp] = args;
    const runAt = timestamp
      ? new Date(z.iso.datetime({ offset: true }).parse(timestamp))
      : undefined;
    const queue = openJobQueue(jobStoreFromEnv());
    try {
      const id = await queue.enqueueProjectCheck(
        { workspaceId, membershipId, projectId, operationId },
        runAt,
      );
      process.stdout.write(`${id}\n`);
    } finally {
      await queue.close();
    }
    return;
  }

  if (command === "health" && args.length === 0) {
    const store = openJobQueue(jobStoreFromEnv());
    try {
      await store.queue.getJobCounts();
    } finally {
      await store.close();
    }
    return;
  }

  if (command === "inspect" && args.length <= 1) {
    const store = openJobQueue(jobStoreFromEnv());
    try {
      const [id] = args;
      if (id) {
        const job = await store.queue.getJob(id);
        if (!job) {
          throw new Error("Job not found");
        }
        process.stdout.write(`${JSON.stringify(await jobSummary(job))}\n`);
      } else {
        const jobs = await store.queue.getFailed(0, 99);
        const counts = await store.queue.getJobCounts();
        const failed = await Promise.all(jobs.map(jobSummary));
        process.stdout.write(`${JSON.stringify({ counts, failed })}\n`);
      }
    } finally {
      await store.close();
    }
    return;
  }

  throw new Error(
    "Usage: worker.mjs [health | inspect [job-id] | enqueue-project-check workspace-id membership-id project-id operation-id [run-at]]",
  );
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Background job command failed");
  process.exitCode = 1;
}
