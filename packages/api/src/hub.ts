// Fans realtime events out to the sockets on this app instance (ADR 0008), and takes what
// clients send on theirs. The Nitro socket handler owns the sockets and Valkey; this decides who
// gets what, so the rule that a channel's events reach only its readers lives here and is tested.
import {
  approval,
  channel,
  channelMember,
  clientRequest,
  clientRequestRecipientAllows,
  clientProjectAllows,
  document,
  invoice,
  membership,
} from "@basewyse/db/schema";
import { and, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";

import { holds } from "./access.ts";
import { approvalForClient } from "./approvals.ts";
import { channelForClient } from "./channels.ts";
import { typingEvent } from "./chat.ts";
import { clientResourceAccess } from "./client-resource.ts";
import type { ApiContext } from "./context.ts";
import { activeMember } from "./procedures.ts";
import type { RealtimeEvent } from "./realtime.ts";

export interface HubPeer {
  id: string;
  workspaceId: string;
  membershipId: string;
  /** A client member's socket: it gets only the events addressed to it (docs/api.md). */
  client?: boolean;
  send: (data: string) => void;
  /** Ends the socket, for a member who was removed from the workspace. */
  close?: () => void;
}

/** A published event, as far as delivering it needs. */
const Published = z
  .object({
    type: z.string(),
    workspaceId: z.string(),
    membershipId: z.string().optional(),
    membershipIds: z.array(z.string()).optional(),
    to: z.array(z.string()).optional(),
    channelId: z.uuid().optional(),
    direct: z.literal(true).optional(),
    projectId: z.uuid().optional(),
    documentId: z.uuid().optional(),
    invoiceId: z.uuid().optional(),
    approvalId: z.uuid().optional(),
    requestId: z.uuid().optional(),
  })
  .loose();

/** Events about a channel or money, which must carry `to`. */
const ADDRESSED_EVENT = /^(message\.|channel\.|typing$|invoice\.|approval\.)/;

/** What a client may send on the socket besides `ping`. */
const ClientMessage = z.object({ type: z.literal("typing"), channelId: z.uuid() });

/** At most one typing event per socket and channel this often; clients send them while keys go down. */
const TYPING_EVERY = 2000;
/**
 * At most this many typing messages per socket in TYPING_EVERY, across all channels. Each one is
 * checked against the database, so a socket naming a new channel every time must not get a check
 * for every message it sends.
 */
const TYPING_BUDGET = 5;

/** Check the current scope before delivering an addressed event to a client socket. */
function clientAudience(event: z.infer<typeof Published>) {
  const me = membership.id;
  const companyId = membership.companyId;
  if (event.type === "message.askChanged") {
    return undefined;
  }
  if (event.channelId && /^(message\.|channel\.|typing$)/.test(event.type)) {
    const visible = channelForClient(me, companyId);
    return and(
      holds(me, "portal.channel"),
      sql`exists (select 1 from ${channel} where ${channel.id} = ${event.channelId} and ${visible})`,
    );
  }
  if (event.type === "project.changed" && event.projectId) {
    return and(holds(me, "portal.projects"), clientProjectAllows(me, companyId, event.projectId));
  }
  if (event.type === "clientRequest.changed" && event.requestId) {
    return sql`exists (
      select 1 from ${clientRequest}
      where ${clientRequest.id} = ${event.requestId} and ${clientRequest.ownerId} = ${me}
        and ${clientRequestRecipientAllows(
          me,
          clientRequest.companyId,
          clientRequest.projectId,
          clientRequest.contactId,
        )}
    )`;
  }
  if (event.type === "approval.changed" && event.approvalId) {
    const visible = approvalForClient(me, companyId);
    return and(
      holds(me, "portal.approvals"),
      sql`exists (select 1 from ${approval} where ${approval.id} = ${event.approvalId} and ${visible})`,
    );
  }
  if (event.type === "invoice.changed" && event.invoiceId) {
    const visible = and(
      eq(invoice.id, event.invoiceId),
      isNotNull(invoice.number),
      clientResourceAccess(
        {
          companyId: invoice.companyId,
          programmeId: invoice.programmeId,
          projectId: invoice.projectId,
        },
        me,
      ),
    );
    return and(
      holds(me, "portal.invoices.view"),
      sql`exists (select 1 from ${invoice} where ${visible})`,
    );
  }
  if (event.type === "document.changed" && event.documentId) {
    const visible = and(
      eq(document.id, event.documentId),
      notInArray(document.status, ["draft", "in_review"]),
      clientResourceAccess(
        {
          companyId: document.companyId,
          programmeId: document.programmeId,
          projectId: document.projectId,
        },
        me,
      ),
    );
    return and(
      holds(me, "portal.documents.view"),
      sql`exists (select 1 from ${document} where ${visible})`,
    );
  }
  return undefined;
}

export function createHub(options: {
  database: ApiContext["database"];
  /** Sends an event to every instance's hub, this one included (Valkey pub/sub in the app). */
  publish: (event: RealtimeEvent) => Promise<void>;
}) {
  const peersByWorkspace = new Map<string, Map<string, HubPeer>>();
  const lastTyping = new Map<string, number>();
  /** Per socket: when its current typing window started, and how many it has sent in it. */
  const typingWindow = new Map<string, { start: number; count: number }>();

  function sendTo(peer: HubPeer, data: string) {
    try {
      peer.send(data);
    } catch (error) {
      console.error("Realtime: could not send to a socket", error);
    }
  }

  function remove(peer: Pick<HubPeer, "id" | "workspaceId">) {
    const peers = peersByWorkspace.get(peer.workspaceId);
    peers?.delete(peer.id);
    if (peers?.size === 0) {
      peersByWorkspace.delete(peer.workspaceId);
    }
    for (const key of lastTyping.keys()) {
      if (key.startsWith(`${peer.id}:`)) {
        lastTyping.delete(key);
      }
    }
    typingWindow.delete(peer.id);
  }

  return {
    add(peer: HubPeer) {
      const peers = peersByWorkspace.get(peer.workspaceId) ?? new Map<string, HubPeer>();
      peers.set(peer.id, peer);
      peersByWorkspace.set(peer.workspaceId, peers);
    },

    remove,

    /**
     * Delivers one published event to this instance's sockets. Workspace events go to every
     * socket in the workspace but clients'. Channel, money and portal events carry `to`, the
     * people who may see what they name, and go to their sockets only, without the list; a
     * typing event skips the typist's own sockets.
     */
    async deliver(raw: string) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      // An event with a malformed address goes to nobody, never to everybody.
      const result = Published.safeParse(parsed);
      if (!result.success) {
        return;
      }
      const event = result.data;
      const peers = peersByWorkspace.get(event.workspaceId);
      if (!peers) {
        return;
      }
      if (event.to === undefined) {
        // A chat or money event always names its readers. One without them is a bug, and goes to nobody.
        if (ADDRESSED_EVENT.test(event.type)) {
          return;
        }
        // Workspace events name tasks, deals and projects of every company, so never to clients.
        for (const peer of peers.values()) {
          if (!peer.client) {
            sendTo(peer, raw);
          }
        }
        // A removed member loses the socket at once, not at its next recheck (ADR 0002), and so
        // does one whose roles changed: they reconnect, and are checked again.
        const closing = new Set(
          event.type === "member.removed" && event.membershipId
            ? [event.membershipId]
            : event.type === "access.changed"
              ? (event.membershipIds ?? [])
              : [],
        );
        if (closing.size > 0) {
          for (const peer of peers.values()) {
            if (closing.has(peer.membershipId)) {
              remove(peer);
              if (peer.client) {
                // Refetch at once without disclosing any other client memberships.
                sendTo(
                  peer,
                  JSON.stringify({ type: "access.changed", workspaceId: event.workspaceId }),
                );
              }
              try {
                peer.close?.();
              } catch (error) {
                console.error("Realtime: could not close a socket", error);
              }
            }
          }
        }
        return;
      }
      const to = new Set(event.to);
      const { to: _addressees, direct, ...rest } = event;
      const data = JSON.stringify(rest);
      const typist = rest.type === "typing" ? rest.membershipId : undefined;
      if (direct) {
        // A Direct's change notification also reaches the device that just left, so it can close
        // its view. Queued messages and typing only reach people still in the conversation.
        const targets = [...peers.values()].filter(
          (peer) => !peer.client && peer.membershipId !== typist && to.has(peer.membershipId),
        );
        if (targets.length === 0 || !event.channelId) {
          return;
        }
        try {
          const allowed = await options.database.withWorkspace(event.workspaceId, (tx) =>
            tx
              .select({ id: membership.id })
              .from(membership)
              .where(
                and(
                  activeMember,
                  eq(membership.client, false),
                  inArray(
                    membership.id,
                    targets.map((one) => one.membershipId),
                  ),
                  event.type === "channel.changed"
                    ? undefined
                    : sql`exists (
                  select 1 from ${channelMember}
                  where ${channelMember.channelId} = ${event.channelId}
                    and ${channelMember.membershipId} = ${membership.id}
                )`,
                ),
              ),
          );
          const allowedIds = new Set(allowed.map((one) => one.id));
          for (const peer of targets) {
            if (allowedIds.has(peer.membershipId) && peers.get(peer.id) === peer) {
              sendTo(peer, data);
            }
          }
        } catch (error) {
          console.error("Realtime: could not check Direct participants", error);
        }
        return;
      }
      const clients: Array<HubPeer> = [];
      for (const peer of peers.values()) {
        if (to.has(peer.membershipId) && peer.membershipId !== typist) {
          if (peer.client) {
            clients.push(peer);
          } else {
            sendTo(peer, data);
          }
        }
      }
      const visible = clients.length > 0 ? clientAudience(event) : undefined;
      if (!visible) {
        return;
      }
      try {
        const allowed = await options.database.withWorkspace(event.workspaceId, (tx) =>
          tx
            .select({ id: membership.id })
            .from(membership)
            .where(
              and(
                activeMember,
                eq(membership.client, true),
                inArray(
                  membership.id,
                  clients.map((one) => one.membershipId),
                ),
                visible,
              ),
            ),
        );
        const ids = new Set(allowed.map((one) => one.id));
        for (const peer of clients) {
          // An access change might have closed this socket while the read was in flight.
          if (ids.has(peer.membershipId) && peers.get(peer.id) === peer) {
            sendTo(peer, data);
          }
        }
      } catch (error) {
        console.error("Realtime: could not check client recipients", error);
      }
    },

    /** Handles text a client sent. Returns the reply to send back, if any. */
    async receive(peer: HubPeer, text: string): Promise<string | undefined> {
      if (!peersByWorkspace.get(peer.workspaceId)?.has(peer.id)) {
        return undefined;
      }
      if (text === "ping") {
        return "pong";
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return undefined;
      }
      const result = ClientMessage.safeParse(parsed);
      if (!result.success) {
        return undefined;
      }
      const key = `${peer.id}:${result.data.channelId}`;
      const now = Date.now();
      if (now - (lastTyping.get(key) ?? 0) < TYPING_EVERY) {
        return undefined;
      }
      const window = typingWindow.get(peer.id);
      if (!window || now - window.start >= TYPING_EVERY) {
        typingWindow.set(peer.id, { start: now, count: 1 });
        // A new window: forget this socket's channels it has not typed in lately.
        for (const [one, at] of lastTyping) {
          if (one.startsWith(`${peer.id}:`) && now - at >= TYPING_EVERY) {
            lastTyping.delete(one);
          }
        }
      } else if (window.count >= TYPING_BUDGET) {
        return undefined;
      } else {
        window.count += 1;
      }
      lastTyping.set(key, now);
      // Checked against the database every time: only someone who may post there is typing.
      const event = await typingEvent(
        options.database,
        peer.workspaceId,
        peer.membershipId,
        result.data.channelId,
      );
      if (event) {
        await options.publish(event);
      }
      return undefined;
    },
  };
}

export type Hub = ReturnType<typeof createHub>;
