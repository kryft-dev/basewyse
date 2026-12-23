import type { Redis } from "ioredis";

/**
 * What the realtime socket sends. Events carry ids only, never content, so a client
 * refetches what it needs through the API, where permissions and row-level security apply.
 */
export type WorkspaceEvent =
  | { type: "task.changed"; workspaceId: string; taskId: string }
  | { type: "project.changed"; workspaceId: string; projectId: string }
  | { type: "company.changed"; workspaceId: string; companyId: string }
  | { type: "clientRequest.changed"; workspaceId: string }
  | { type: "deal.changed"; workspaceId: string; dealId: string }
  /**
   * Sales setup or records changed: the stages, lost reasons, sources or settings (`pipeline`),
   * a lead and its outreach (`lead`, with its id), or commission rules (`commission`).
   */
  | {
      type: "sales.changed";
      workspaceId: string;
      what: "pipeline" | "lead" | "commission";
      leadId?: string;
    }
  /** A document changed: drafted, edited, sent, signed, executed, voided. */
  | { type: "document.changed"; workspaceId: string; documentId: string }
  /** The hub also closes the removed member's own sockets when it delivers this. */
  | { type: "member.removed"; workspaceId: string; membershipId: string }
  /**
   * Roles changed: a role's permissions, or who holds which. The hub also closes the sockets of
   * `membershipIds`, who reconnect with what they may do now; everyone refetches what they show.
   */
  | { type: "access.changed"; workspaceId: string; membershipIds: Array<string> }
  /** Someone accepted an invite: a new member, or a removed one back. */
  | { type: "member.joined"; workspaceId: string; membershipId: string }
  /** An invite was sent, sent again or cancelled. Those who invite refetch `invitation.list`. */
  | { type: "invitation.changed"; workspaceId: string };

/**
 * Events for client members (docs/api.md). The events above go to everyone who does the work and
 * never to a client's socket; a client hears about their own company's projects through these,
 * addressed by `to` like chat events.
 */
export type PortalEvent =
  | { type: "project.changed"; workspaceId: string; projectId: string; to: Array<string> }
  | { type: "clientRequest.changed"; workspaceId: string; requestId: string; to: Array<string> }
  /** One of their company's documents was sent, signed, executed or voided. */
  | { type: "document.changed"; workspaceId: string; documentId: string; to: Array<string> };

/**
 * Chat events (docs/api.md). They name a channel, so they go only to the people who may read it:
 * `to` lists their memberships, worked out on the server when the event is sent, and the socket
 * delivers the event to those people's sockets alone, without `to`.
 */
export type ChannelEvent = {
  workspaceId: string;
  channelId: string;
  to: Array<string>;
  /** Ask the hub to recheck Direct participants before delivering queued events. */
  direct?: true;
} & (
  | {
      type: "message.created" | "message.updated" | "message.deleted" | "message.askChanged";
      messageId: string;
      parentId?: string;
    }
  | { type: "channel.changed" }
  | { type: "channel.read"; parentId?: string }
  | { type: "typing"; membershipId: string }
);

/**
 * Money events (docs/api.md) go only to the people who see the invoice (invoice.view.all, or
 * invoice.view.project on its project), and, once
 * an invoice is sent, to the client members of its company: `to` lists their memberships, as with
 * chat events.
 */
/**
 * An approval was asked for, decided or withdrawn: to the approver it names and whoever asked,
 * team member or client, addressed by `to`.
 */
export type ApprovalEvent = {
  type: "approval.changed";
  workspaceId: string;
  approvalId: string;
  to: Array<string>;
};

export type MoneyEvent = {
  type: "invoice.changed";
  workspaceId: string;
  invoiceId: string;
  to: Array<string>;
};

export type RealtimeEvent =
  | WorkspaceEvent
  | ChannelEvent
  | MoneyEvent
  | ApprovalEvent
  | PortalEvent;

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
