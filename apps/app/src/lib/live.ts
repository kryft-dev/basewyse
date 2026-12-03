import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

export type LiveState = "connecting" | "live" | "offline";

/**
 * Keeps every list on screen current: listens on the realtime socket and refetches when a task,
 * project, company or deal in the active workspace changes, here or in any other tab, device or app
 * instance. Events carry ids only (docs/api.md), so the refetch goes through the API.
 */
export function useLive(): LiveState {
  const queryClient = useQueryClient();
  const [state, setState] = useState<LiveState>("connecting");

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let stopped = false;

    const connect = () => {
      const url = new URL("/api/socket", window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url);
      socket.addEventListener("open", () => {
        attempts = 0;
        setState("live");
        // Catch up on anything missed while the socket was down.
        void queryClient.invalidateQueries();
      });
      socket.addEventListener("message", (event: MessageEvent<string>) => {
        if (/"(task|project|company|deal)\.changed"/.test(event.data)) {
          void queryClient.invalidateQueries();
        }
      });
      socket.addEventListener("close", () => {
        setState("offline");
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
    };
  }, [queryClient]);

  return state;
}
