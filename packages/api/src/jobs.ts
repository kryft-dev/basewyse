import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { z } from "zod";

export const JOB_QUEUE = "workspace";
export const JOB_ATTEMPTS = 3;
export const PROJECT_CHECK = "project-check-v1";

const id = z.uuid().transform((uuid) => uuid.toLowerCase());
export const projectCheckData = z.strictObject({
  workspaceId: id,
  membershipId: id,
  projectId: id,
  operationId: id,
});
export type ProjectCheck = z.infer<typeof projectCheckData>;

export interface JobStore {
  redisUrl: string;
  prefix: string;
}

export function jobStoreFromEnv(): JobStore {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    throw new Error("REDIS_URL is not set");
  }
  return { redisUrl, prefix: process.env.JOBS_PREFIX || "basewyse:jobs" };
}

export function projectCheckId(data: ProjectCheck) {
  return [
    PROJECT_CHECK,
    data.workspaceId,
    data.membershipId,
    data.projectId,
    data.operationId,
  ].join(".");
}

export function openJobQueue({ redisUrl, prefix }: JobStore) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: 1, connectTimeout: 5000 });
  const queue = new Queue<ProjectCheck, { projectId: string }, typeof PROJECT_CHECK>(JOB_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: JOB_ATTEMPTS,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: { age: 7 * 24 * 60 * 60, count: 10_000 },
      removeOnFail: { age: 30 * 24 * 60 * 60, count: 10_000 },
    },
  });
  queue.on("error", (error) => console.error("Background job queue error", error.name));

  return {
    queue,
    async enqueueProjectCheck(input: ProjectCheck, runAt?: Date) {
      const data = projectCheckData.parse(input);
      const delay = runAt ? Math.max(0, runAt.getTime() - Date.now()) : 0;
      if (!Number.isFinite(delay)) {
        throw new Error("Invalid run time");
      }
      // BullMQ atomically rejects a duplicate custom ID while the original job is retained.
      const jobId = projectCheckId(data);
      await queue.add(PROJECT_CHECK, data, { jobId, delay });
      return jobId;
    },
    async close() {
      try {
        await queue.close();
      } finally {
        connection.disconnect();
      }
    },
  };
}
