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

const MAX_BACKOFF = 30_000;
const PING_EVERY = 25_000;

/**
 * Keeps the realtime socket open while the app is in the foreground (docs/api.md, ADR 0008).
 * Calls `onChange` when the socket says something changed, and after every (re)connect, in case
 * something changed while it was down. Reconnects with backoff when it drops, and straight away
 * when the app comes back to the foreground.
 */
export function useRealtime(onChange: () => void): SocketState {
  const { instance, workspace, getCookie } = useSession();
  const [state, setState] = useState<SocketState>("connecting");
  const notify = useEffectEvent(onChange);
  const workspaceId = workspace?.id;

  useEffect(() => {
    if (!instance || !workspaceId) {
      return;
    }
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    let attempt = 0;
    let stopped = false;
    const url = `${instance.replace(/^http/, "ws")}/api/socket`;

    function clearTimers() {
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
    }

    function close() {
      clearTimers();
      if (socket) {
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
      const cookie = await getCookie();
      if (stopped) {
        return;
      }
      const next = openSocket(url, cookie);
      socket = next;
      next.onmessage = (message) => {
        if (typeof message.data !== "string" || message.data === "pong") {
          return;
        }
        // Events carry ids only, and any of them means "refetch", so the type is all that matters.
        if (message.data.includes('"ready"')) {
          attempt = 0;
          setState("live");
          notify();
        } else if (message.data.includes('"task.changed"')) {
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
