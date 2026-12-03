// The realtime socket at /api/socket (ADR 0008). Signed-in clients connect and receive
// id-only events for their active workspace. Events arrive from any app instance through
// Valkey pub/sub, so this works with many containers.
//
// Authentication is the same as the API: the session cookie, or `Authorization: Bearer <token>`.
import { findMembership, WORKSPACE_CHANNEL_PATTERN } from "@basewyse/api";
import { getDatabase } from "@basewyse/db";
import { defineWebSocketHandler } from "nitro";

import { getPlainAuth, newRedisConnection } from "./core.ts";

interface Peer {
  id: string;
  context: { workspaceId?: unknown };
  send: (data: string) => void;
}

const peersByWorkspace = new Map<string, Map<string, Peer>>();
let subscribed = false;

function ensureSubscribed() {
  if (subscribed) {
    return;
  }
  subscribed = true;
  const subscriber = newRedisConnection();
  subscriber.on("pmessage", (_pattern: string, channel: string, message: string) => {
    const workspaceId = channel.slice(channel.lastIndexOf(":") + 1);
    for (const peer of peersByWorkspace.get(workspaceId)?.values() ?? []) {
      peer.send(message);
    }
  });
  subscriber.psubscribe(WORKSPACE_CHANNEL_PATTERN).catch((error: unknown) => {
    console.error("Realtime: could not subscribe to Valkey", error);
    subscribed = false;
  });
}

function workspaceOf(peer: Peer) {
  return typeof peer.context.workspaceId === "string" ? peer.context.workspaceId : undefined;
}

export default defineWebSocketHandler({
  async upgrade(request) {
    const result = await getPlainAuth().api.getSession({ headers: request.headers });
    if (!result) {
      throw new Response("Sign in first.", { status: 401 });
    }
    const workspaceId = result.session.activeOrganizationId;
    if (!workspaceId) {
      throw new Response("Choose a workspace first.", { status: 409 });
    }
    const member = await findMembership(getDatabase(), workspaceId, result.user.id);
    if (!member) {
      throw new Response("You are not a member of this workspace.", { status: 403 });
    }
    return { context: { workspaceId, membershipId: member.id } };
  },

  open(peer) {
    const workspaceId = workspaceOf(peer);
    if (!workspaceId) {
      return;
    }
    ensureSubscribed();
    const peers = peersByWorkspace.get(workspaceId) ?? new Map<string, Peer>();
    peers.set(peer.id, peer);
    peersByWorkspace.set(workspaceId, peers);
    peer.send(JSON.stringify({ type: "ready", workspaceId }));
  },

  message(peer, message) {
    if (message.text() === "ping") {
      peer.send("pong");
    }
  },

  close(peer) {
    const workspaceId = workspaceOf(peer);
    if (!workspaceId) {
      return;
    }
    const peers = peersByWorkspace.get(workspaceId);
    peers?.delete(peer.id);
    if (peers?.size === 0) {
      peersByWorkspace.delete(workspaceId);
    }
  },
});
