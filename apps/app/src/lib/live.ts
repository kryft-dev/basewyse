import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { refreshClientRequests } from "./client-requests.ts";
import { orpc } from "./orpc.ts";

export type LiveState = "connecting" | "live" | "offline";

/** A realtime event as the socket sends it (docs/api.md). Only the fields the web app reads. */
export interface LiveEvent {
  type: string;
  channelId?: string;
  messageId?: string;
  parentId?: string;
  membershipId?: string;
}

const listeners = new Set<(event: LiveEvent) => void>();
let current: WebSocket | undefined;

/** Hears every event on the socket, for things that are not a refetch, such as typing. */
export function onLiveEvent(listener: (event: LiveEvent) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tells the channel's readers the caller is typing. The server passes it on only if they may post. */
export function sendTyping(channelId: string) {
  if (current?.readyState === WebSocket.OPEN) {
    current.send(JSON.stringify({ type: "typing", channelId }));
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : undefined);

function parse(data: string): LiveEvent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    // Not JSON, such as "pong".
    return undefined;
  }
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return undefined;
  }
  return {
    type: String(value.type),
    channelId: "channelId" in value ? text(value.channelId) : undefined,
    messageId: "messageId" in value ? text(value.messageId) : undefined,
    parentId: "parentId" in value ? text(value.parentId) : undefined,
    membershipId: "membershipId" in value ? text(value.membershipId) : undefined,
  };
}

/**
 * Keeps every list on screen current: listens on the realtime socket and refetches when a task,
 * project, company, deal or message the caller may see changes, here or in any other tab, device or
 * app instance. Events carry ids only (docs/api.md), so the refetch goes through the API.
 */
export function useLive(): LiveState {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [state, setState] = useState<LiveState>("connecting");

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let stopped = false;
    // Offline only after the socket was up once: a first connect that is slow stays "connecting".
    let opened = false;

    const connect = () => {
      const url = new URL("/api/socket", window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url);
      current = socket;
      socket.addEventListener("open", () => {
        attempts = 0;
        opened = true;
        setState("live");
        // Catch up on anything missed while the socket was down, and on what the caller may do:
        // the server closes the socket when their roles change.
        void queryClient.invalidateQueries();
        void router.invalidate();
      });
      socket.addEventListener("message", (message: MessageEvent<string>) => {
        const event = parse(message.data);
        if (!event) {
          return;
        }
        for (const listener of listeners) {
          listener(event);
        }
        if (event.type === "access.changed") {
          const { pathname } = router.state.location;
          if (pathname === "/portal" || pathname.startsWith("/portal/")) {
            void queryClient.resetQueries();
          } else {
            void queryClient.invalidateQueries();
          }
          void router.invalidate();
        } else if (event.type === "clientRequest.changed") {
          void refreshClientRequests(queryClient);
        } else if (
          /^((task|project|company|deal|invoice|document|invitation|approval)\.changed|member\.(removed|joined))$/.test(
            event.type,
          )
        ) {
          void queryClient.invalidateQueries();
        } else if (event.type.startsWith("message.") || event.type.startsWith("channel.")) {
          // Chat moves fast: refetch only what it touches.
          void queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
          void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
          void queryClient.invalidateQueries({ queryKey: orpc.portal.home.key() });
          if (event.channelId) {
            void queryClient.invalidateQueries({
              queryKey: orpc.message.list.key({ input: { channelId: event.channelId } }),
            });
            if (event.type === "channel.changed") {
              // Leaving a private channel also invalidates any linked message from that channel.
              void queryClient.invalidateQueries({
                queryKey: orpc.message.get.key({ input: { channelId: event.channelId } }),
              });
            } else if (event.messageId) {
              void queryClient.invalidateQueries({
                queryKey: orpc.message.get.key({
                  input: { channelId: event.channelId, id: event.messageId },
                }),
              });
            }
            if (event.parentId) {
              void queryClient.invalidateQueries({
                queryKey: orpc.message.get.key({
                  input: { channelId: event.channelId, id: event.parentId },
                }),
              });
            }
          }
          if (event.type === "message.deleted") {
            void queryClient.invalidateQueries({ queryKey: orpc.task.get.key() });
          }
        }
      });
      socket.addEventListener("close", () => {
        setState(opened ? "offline" : "connecting");
        if (stopped) {
          return;
        }
        attempts += 1;
        retry = setTimeout(connect, Math.min(30_000, 500 * 2 ** attempts));
      });
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
      current = undefined;
    };
  }, [queryClient, router]);

  return state;
}
