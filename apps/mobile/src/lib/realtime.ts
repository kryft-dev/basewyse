import { useEffect, useEffectEvent, useState } from "react";
import { AppState } from "react-native";

import { useSession } from "./session";

export type SocketState = "connecting" | "live" | "offline";

/**
 * Opens a socket that sends the session cookie. React Native's WebSocket takes headers as a third
 * argument, which the DOM typings do not know about (docs/api.md).
 */
type HeaderWebSocket = new (
  url: string,
  protocols: string | Array<string> | undefined,
  options: { headers: Record<string, string> },
) => WebSocket;

const takesHeaders = (constructor: unknown): constructor is HeaderWebSocket =>
  typeof constructor === "function";

function openSocket(url: string, cookie: string): WebSocket {
  const constructor: unknown = WebSocket;
  if (!takesHeaders(constructor)) {
    throw new TypeError("This platform has no WebSocket.");
  }
  return new constructor(url, undefined, { headers: { cookie } });
}

/** A realtime event as the socket sends it (docs/api.md). Only the fields the app reads. */
export interface LiveEvent {
  type: string;
  channelId?: string;
  messageId?: string;
  membershipId?: string;
}

const listeners = new Set<(event: LiveEvent) => void>();
let current: WebSocket | null = null;

/** Hears every event on the socket, for things that are not a refetch, such as typing. */
export function onLiveEvent(listener: (event: LiveEvent) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tells a channel's readers the caller is typing. The server passes it on only if they may post. */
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
    return undefined;
  }
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return undefined;
  }
  return {
    type: String(value.type),
    channelId: "channelId" in value ? text(value.channelId) : undefined,
    messageId: "messageId" in value ? text(value.messageId) : undefined,
    membershipId: "membershipId" in value ? text(value.membershipId) : undefined,
  };
}

const MAX_BACKOFF = 30_000;
const PING_EVERY = 25_000;
/** A socket that has not said "ready" by then is treated as dropped, so a half-open connection cannot hang. */
const READY_WITHIN = 10_000;

/**
 * Keeps the realtime socket open while the app is in the foreground (docs/api.md, ADR 0008).
 * Calls `onChange` when the socket says something changed, and after every (re)connect, in case
 * something changed while it was down. Reconnects with backoff when it drops, and straight away
 * when the app comes back to the foreground.
 */
export function useRealtime(onChange: () => void): SocketState {
  const { instance, workspace, getCookie, reload } = useSession();
  const [state, setState] = useState<SocketState>("connecting");
  const notify = useEffectEvent(onChange);
  // Roles changed: fetch what the member may do now, so tabs and buttons follow.
  const accessChanged = useEffectEvent(() => void reload());
  const workspaceId = workspace?.id;

  useEffect(() => {
    if (!instance || !workspaceId) {
      return;
    }
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let attempt = 0;
    /** Counts opens, so an older open still waiting for the cookie gives way to a newer one. */
    let opens = 0;
    let stopped = false;
    const url = `${instance.replace(/^http/, "ws")}/api/socket`;

    function clearTimers() {
      clearTimeout(retryTimer);
      clearTimeout(readyTimer);
      clearInterval(pingTimer);
    }

    function close() {
      clearTimers();
      if (socket) {
        if (current === socket) {
          current = null;
        }
        socket.onclose = null;
        socket.onerror = null;
        socket.onmessage = null;
        socket.close();
        socket = null;
      }
    }

    function scheduleRetry() {
      if (stopped || AppState.currentState !== "active") {
        return;
      }
      const delay = Math.min(MAX_BACKOFF, 1000 * 2 ** attempt) * (0.75 + Math.random() / 2);
      attempt += 1;
      retryTimer = setTimeout(() => void open(), delay);
    }

    async function open() {
      close();
      if (stopped) {
        return;
      }
      setState("connecting");
      const generation = ++opens;
      const cookie = await getCookie();
      if (stopped || generation !== opens) {
        return;
      }
      const next = openSocket(url, cookie);
      socket = next;
      current = next;
      readyTimer = setTimeout(() => {
        close();
        setState("offline");
        scheduleRetry();
      }, READY_WITHIN);
      next.onmessage = (message) => {
        if (typeof message.data !== "string" || message.data === "pong") {
          return;
        }
        const event = parse(message.data);
        if (!event) {
          return;
        }
        if (event.type === "ready") {
          attempt = 0;
          clearTimeout(readyTimer);
          setState("live");
          notify();
          return;
        }
        for (const listener of listeners) {
          listener(event);
        }
        if (event.type === "access.changed") {
          accessChanged();
        }
        // Events carry ids only, and any of them but typing means "refetch".
        if (event.type !== "typing") {
          notify();
        }
      };
      next.onopen = () => {
        pingTimer = setInterval(() => next.send("ping"), PING_EVERY);
      };
      next.onerror = () => {
        // onclose follows and retries.
      };
      next.onclose = () => {
        clearTimers();
        socket = null;
        if (current === next) {
          current = null;
        }
        setState("offline");
        scheduleRetry();
      };
    }

    void open();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        attempt = 0;
        void open();
      } else if (next === "background") {
        close();
        setState("offline");
      }
    });

    return () => {
      stopped = true;
      subscription.remove();
      close();
    };
  }, [instance, workspaceId, getCookie]);

  return state;
}
