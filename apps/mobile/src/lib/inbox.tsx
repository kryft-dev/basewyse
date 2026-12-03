import { createContext, use, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { describeError } from "./api";
import type { InboxItem } from "./api";
import { useRealtime } from "./realtime";
import type { SocketState } from "./realtime";
import { useSession } from "./session";

interface InboxValue {
  items: Array<InboxItem>;
  /** The caller's membership, to tell their own tasks from others'. */
  membershipId: string | null;
  /** False until the first load finishes. */
  loaded: boolean;
  refreshing: boolean;
  error: string | null;
  socket: SocketState;
  refresh: () => Promise<void>;
  add: (title: string) => Promise<void>;
  complete: (id: string) => Promise<void>;
}

const InboxContext = createContext<InboxValue | null>(null);

export function useInbox() {
  const value = use(InboxContext);
  if (!value) {
    throw new Error("useInbox is used outside InboxProvider.");
  }
  return value;
}

/**
 * The signed-in person's inbox in the active workspace, kept fresh by the realtime socket.
 * Lives above the tabs so the socket stays open whichever tab is showing. Mount it keyed by the
 * workspace id, so switching workspace starts it afresh.
 */
export function InboxProvider({ children }: { children: ReactNode }) {
  const { api } = useSession();
  const [items, setItems] = useState<Array<InboxItem>>([]);
  const [membershipId, setMembershipId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Tasks marked done here that the server may not have confirmed yet, kept out of refetches. */
  const completing = useRef(new Set<string>());
  /** Each fetch gets a number, so a slow older answer never overwrites a newer one. */
  const latest = useRef(0);

  const fetchInbox = useCallback(async () => {
    if (!api) {
      return;
    }
    const call = ++latest.current;
    try {
      const inbox = await api.inbox.list();
      if (call === latest.current) {
        setItems(inbox.items.filter((item) => !completing.current.has(item.id)));
        setMembershipId(inbox.membershipId);
        setError(null);
      }
    } catch (error_) {
      if (call === latest.current) {
        setError(describeError(error_));
      }
    } finally {
      if (call === latest.current) {
        setLoaded(true);
      }
    }
  }, [api]);

  useEffect(() => {
    void fetchInbox();
  }, [fetchInbox]);

  // Any change in the workspace, and every (re)connect, means the inbox may be stale.
  const socket = useRealtime(() => void fetchInbox());

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await fetchInbox();
    setRefreshing(false);
  }, [fetchInbox]);

  const add = useCallback(
    async (title: string) => {
      if (!api) {
        return;
      }
      await api.task.create({ title });
      await fetchInbox();
    },
    [api, fetchInbox],
  );

  const complete = useCallback(
    async (id: string) => {
      if (!api) {
        return;
      }
      completing.current.add(id);
      const before = items;
      setItems((current) => current.filter((item) => item.id !== id));
      try {
        await api.task.complete({ id });
      } catch (error_) {
        setItems(before);
        setError(describeError(error_));
      } finally {
        completing.current.delete(id);
      }
    },
    [api, items],
  );

  return (
    <InboxContext
      value={{ items, membershipId, loaded, refreshing, error, socket, refresh, add, complete }}
    >
      {children}
    </InboxContext>
  );
}
