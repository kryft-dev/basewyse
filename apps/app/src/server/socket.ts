// The realtime socket at /api/socket (ADR 0008). Signed-in clients connect and receive
// id-only events for their active workspace. Events arrive from any app instance through
// Valkey pub/sub, so this works with many containers.
//
// Authentication is the same as the API: the session cookie, or `Authorization: Bearer <token>`.
// Who may connect is decided by `authorizeSocket` in @basewyse/api, at the handshake and again
// every minute while the socket is open.
import { authorizeSocket, WORKSPACE_CHANNEL_PATTERN } from "@basewyse/api";
import { getDatabase } from "@basewyse/db";
import { defineWebSocketHandler } from "nitro";
import type { Redis } from "ioredis";

import { getPlainAuth, newRedisConnection, trustedOrigins } from "./core.ts";

interface Peer {
  id: string;
  request: Request;
  context: { workspaceId?: unknown };
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

/** How often an open socket's session and membership are checked again. */
const RECHECK_EVERY = 60_000;
/** Close code for "your session or membership ended". */
const POLICY_VIOLATION = 1008;

const peersByWorkspace = new Map<string, Map<string, Peer>>();
const rechecks = new Map<string, ReturnType<typeof setInterval>>();
let subscriber: Redis | undefined;

function ensureSubscribed() {
  if (subscriber) {
    return;
  }
  const connection = newRedisConnection();
  subscriber = connection;
  connection.on("pmessage", (_pattern: string, channel: string, message: string) => {
    const workspaceId = channel.slice(channel.lastIndexOf(":") + 1);
    for (const peer of peersByWorkspace.get(workspaceId)?.values() ?? []) {
      try {
        peer.send(message);
      } catch (error) {
        console.error("Realtime: could not send to a socket", error);
      }
    }
  });
  connection.psubscribe(WORKSPACE_CHANNEL_PATTERN).catch((error: unknown) => {
    console.error("Realtime: could not subscribe to Valkey", error);
    // Drop this connection so the next socket starts a clean one, rather than leaving two.
    connection.disconnect();
    if (subscriber === connection) {
      subscriber = undefined;
    }
  });
}

function workspaceOf(peer: Peer) {
  return typeof peer.context.workspaceId === "string" ? peer.context.workspaceId : undefined;
}

function check(headers: Headers, workspaceId?: string) {
  return authorizeSocket({
    headers,
    auth: getPlainAuth(),
    database: getDatabase(),
    trustedOrigins: trustedOrigins(),
    workspaceId,
  });
}

/** Ends the socket once its session is signed out or its membership is gone. */
function watch(peer: Peer, workspaceId: string) {
  const timer = setInterval(() => {
    check(peer.request.headers, workspaceId).then(
      (access) => {
        if (!access.ok) {
          peer.close(POLICY_VIOLATION, access.message);
        }
      },
      (error: unknown) => {
        // Postgres or Valkey hiccuped: keep the socket and try again next time.
        console.error("Realtime: could not recheck a socket", error);
      },
    );
  }, RECHECK_EVERY);
  timer.unref();
  rechecks.set(peer.id, timer);
}

export default defineWebSocketHandler({
  async upgrade(request) {
    const access = await check(request.headers);
    if (!access.ok) {
      throw new Response(access.message, { status: access.status });
    }
    return { context: { workspaceId: access.workspaceId, membershipId: access.membershipId } };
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
    watch(peer, workspaceId);
    peer.send(JSON.stringify({ type: "ready", workspaceId }));
  },

  message(peer, message) {
    if (message.text() === "ping") {
      peer.send("pong");
    }
  },

  close(peer) {
    clearInterval(rechecks.get(peer.id));
    rechecks.delete(peer.id);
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
