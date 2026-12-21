import { enterWorkspace } from "@basewyse/db";
import type { Database } from "@basewyse/db";
import { membership, project } from "@basewyse/db/schema";
import { UnrecoverableError, Worker } from "bullmq";
import type { Job, WorkerOptions } from "bullmq";
import { and, eq, isNull, sql } from "drizzle-orm";
import { Redis } from "ioredis";

import {
  JOB_ATTEMPTS,
  JOB_QUEUE,
  PROJECT_CHECK,
  projectCheckData,
  projectCheckId,
} from "./jobs.ts";
import type { JobStore } from "./jobs.ts";
import { accessFor, can, scopeFor } from "./procedures.ts";

async function processWorkspaceJob(database: Database, job: Job<unknown, unknown, string>) {
  if (job.name !== PROJECT_CHECK) {
    throw new UnrecoverableError("Unknown workspace job type");
  }
  const parsed = projectCheckData.safeParse(job.data);
  if (!parsed.success || job.id !== projectCheckId(parsed.data)) {
    throw new UnrecoverableError("Invalid workspace job payload or ID");
  }
  const { workspaceId, membershipId, projectId } = parsed.data;

  try {
    return await database.transaction(
      async (tx) => {
        await tx.execute(sql`set local statement_timeout = '20s'`);
        const [actor] = await tx
          .select({
            id: membership.id,
            owner: membership.owner,
            client: membership.client,
            companyId: membership.companyId,
          })
          .from(membership)
          .where(
            and(
              eq(membership.workspaceId, workspaceId),
              eq(membership.id, membershipId),
              isNull(membership.removedAt),
            ),
          );
        if (!actor) {
          throw new UnrecoverableError("Actor is no longer a member of this workspace");
        }

        // Bypass the HTTP permission cache. The authorization and read share one DB snapshot.
        const access = await accessFor({ database: { db: tx } }, workspaceId, actor);
        if (!can({ access }, "project.view.project")) {
          throw new UnrecoverableError("Actor lacks permission to view projects");
        }
        await enterWorkspace(tx, workspaceId, scopeFor(actor, access));
        const [visible] = await tx
          .select({ projectId: project.id })
          .from(project)
          .where(and(eq(project.workspaceId, workspaceId), eq(project.id, projectId)));
        if (!visible) {
          throw new UnrecoverableError("Project is unavailable in the actor's workspace and scope");
        }
        return visible;
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  } catch (error) {
    if (error instanceof UnrecoverableError) {
      throw error;
    }
    // Failed jobs persist in Valkey. Keep driver messages and their query details out of the queue.
    throw new Error("Project check could not run", { cause: error });
  }
}

export function startJobWorker(
  database: Database,
  { redisUrl, prefix }: JobStore,
  timings?: Pick<WorkerOptions, "lockDuration" | "stalledInterval">,
) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const worker = new Worker(JOB_QUEUE, (job) => processWorkspaceJob(database, job), {
    connection,
    prefix,
    concurrency: 4,
    maxStalledCount: 1,
    maxStartedAttempts: JOB_ATTEMPTS,
    ...timings,
  });
  worker.on("error", (error) => console.error("Background job worker error", error.name));
  worker.on("stalled", (id) => console.error("Background job stalled", id));
  worker.on("failed", (job, error) => {
    console.error("Background job attempt failed", {
      id: job?.id,
      attempt: job?.attemptsMade,
      reason: error.message,
    });
  });

  return {
    worker,
    async close() {
      try {
        await worker.close();
      } finally {
        connection.disconnect();
      }
    },
  };
}
