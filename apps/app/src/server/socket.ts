// The realtime socket at /api/socket (ADR 0008). Signed-in clients connect and receive
// id-only events for their active workspace. Events arrive from any app instance through
// Valkey pub/sub, so this works with many containers. Who gets which event is decided by the
// hub in @basewyse/api: a channel's events reach only the people who may read it.
//
// Authentication is the same as the API: the session cookie, or `Authorization: Bearer <token>`.
// Who may connect is decided by `authorizeSocket` in @basewyse/api, at the handshake and again
// every minute while the socket is open.
import {
  authorizeSocket,
  createHub,
  valkeyPublisher,
  WORKSPACE_CHANNEL_PATTERN,
} from "@basewyse/api";
import type { Hub } from "@basewyse/api";
import { getDatabase } from "@basewyse/db";
import { defineWebSocketHandler } from "nitro";
import type { Redis } from "ioredis";

import { getPlainAuth, getRedis, newRedisConnection, trustedOrigins } from "./core.ts";

interface Peer {
  id: string;
  request: Request;
  context: { workspaceId?: unknown; membershipId?: unknown; client?: unknown };
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
}

/** How often an open socket's session and membership are checked again. */
const RECHECK_EVERY = 60_000;
/** Close code for "your session or membership ended". */
const POLICY_VIOLATION = 1008;

let hub: Hub | undefined;
function getHub() {
  hub ??= createHub({ database: getDatabase(), publish: valkeyPublisher(getRedis()).publish });
  return hub;
}

const rechecks = new Map<string, ReturnType<typeof setInterval>>();
let subscriber: Redis | undefined;

function ensureSubscribed() {
  if (subscriber) {
    return;
  }
  const connection = newRedisConnection();
  subscriber = connection;
  connection.on("pmessage", (_pattern: string, _channel: string, message: string) => {
    void getHub().deliver(message);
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

function hubPeer(peer: Peer) {
  const workspaceId = workspaceOf(peer);
  const { membershipId } = peer.context;
  if (!workspaceId || typeof membershipId !== "string") {
    return undefined;
  }
  return {
    id: peer.id,
    workspaceId,
    membershipId,
    // A client member's socket hears only what is addressed to them (docs/api.md).
    client: peer.context.client === true,
    send: (data: string) => peer.send(data),
    // A removed member, or one whose roles changed: they reconnect, if they still may, and are
    // checked again.
    close: () => peer.close(POLICY_VIOLATION, "Your access to this workspace changed."),
  };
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
    return {
      context: {
        workspaceId: access.workspaceId,
        membershipId: access.membershipId,
        client: access.client,
      },
    };
  },

  open(peer) {
    const one = hubPeer(peer);
    if (!one) {
      return;
    }
    ensureSubscribed();
    getHub().add(one);
    watch(peer, one.workspaceId);
    peer.send(JSON.stringify({ type: "ready", workspaceId: one.workspaceId }));
  },

  async message(peer, message) {
    const one = hubPeer(peer);
    if (!one) {
      return;
    }
    try {
      const reply = await getHub().receive(one, message.text());
      if (reply) {
        peer.send(reply);
      }
    } catch (error) {
      console.error("Realtime: could not handle a socket message", error);
    }
  },

  close(peer) {
    clearInterval(rechecks.get(peer.id));
    rechecks.delete(peer.id);
    const workspaceId = workspaceOf(peer);
    if (workspaceId) {
      getHub().remove({ id: peer.id, workspaceId });
    }
  },
});
