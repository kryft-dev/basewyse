import type { Redis } from "ioredis";

/**
 * What the realtime socket sends. Events carry ids only, never content, so a client
 * refetches what it needs through the API, where permissions and row-level security apply.
 */
export type RealtimeEvent =
  | { type: "task.changed"; workspaceId: string; taskId: string }
  | { type: "project.changed"; workspaceId: string; projectId: string }
  | { type: "company.changed"; workspaceId: string; companyId: string }
  | { type: "deal.changed"; workspaceId: string; dealId: string };

/** The Valkey channel for one workspace. App instances fan events out to their sockets from here (ADR 0008). */
export const workspaceChannel = (workspaceId: string) => `basewyse:workspace:${workspaceId}`;
export const WORKSPACE_CHANNEL_PATTERN = "basewyse:workspace:*";

export interface Publisher {
  publish: (event: RealtimeEvent) => Promise<void>;
}

export function valkeyPublisher(redis: Redis): Publisher {
  return {
    publish: async (event) => {
      await redis.publish(workspaceChannel(event.workspaceId), JSON.stringify(event));
    },
  };
}
