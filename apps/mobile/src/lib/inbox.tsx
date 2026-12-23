import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { describeError } from "./api";
import { inboxGroups, inboxMarkerScope, visibleInbox } from "./inbox-state";
import type { InboxData } from "./inbox-state";
import { useRealtime } from "./realtime";
import type { SocketState } from "./realtime";
import { useSession } from "./session";
import { useInboxMarkers } from "./use-inbox-markers";

interface InboxValue extends ReturnType<typeof visibleInbox> {
  /** Subscribe to changes from this or another session. */
  onChange: (listener: () => void) => () => void;
  /** Reload after an API mutation on this device. */
  notifyChange: () => void;
  membershipId: string | null;
  loaded: boolean;
  refreshing: boolean;
  error: string | null;
  socket: SocketState;
  refresh: () => Promise<void>;
  complete: (id: string) => Promise<void>;
  dismissClientAsk: (messageId: string) => Promise<void>;
  clearLocal: (key: string) => Promise<void>;
  snooze: (key: string, until: Date) => Promise<void>;
  restore: (key: string) => Promise<void>;
}

const InboxContext = createContext<InboxValue | null>(null);

export function useInbox() {
  const value = use(InboxContext);
  if (!value) {
    throw new Error("useInbox is used outside InboxProvider.");
  }
  return value;
}

/** The signed-in member's Inbox, kept fresh by the socket whichever tab is showing. */
export function InboxProvider({ children }: { children: ReactNode }) {
  const { api, client, instance, me, workspace } = useSession();
  const [data, setData] = useState<InboxData | null>(null);
  const [completing, setCompleting] = useState<ReadonlySet<string>>(new Set());
  const groups = useMemo(() => inboxGroups(data), [data]);
  const keys = useMemo(
    () => Object.values(groups).flatMap((group) => group.map(({ key }) => key)),
    [groups],
  );
  const membershipId = me?.membership?.id ?? null;
  const scope =
    !client && instance && workspace && membershipId
      ? inboxMarkerScope(instance, workspace.id, membershipId)
      : null;
  const { markers, mark, markersLoaded, now } = useInboxMarkers(scope, keys);
  const visible = visibleInbox(
    {
      ...groups,
      items: groups.items.filter(({ item }) => !completing.has(item.id)),
      waitingOnOthers: groups.waitingOnOthers.filter(({ item }) => !completing.has(item.id)),
      reviews: groups.reviews.filter(({ item }) => !completing.has(item.id)),
    },
    markers,
    now,
  );
  const listeners = useRef(new Set<() => void>());
  const changed = useCallback(() => {
    for (const listener of listeners.current) {
      listener();
    }
  }, []);
  const onChange = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Each fetch gets a number, so a slow older answer never overwrites a newer one. */
  const latest = useRef(0);

  const fetchInbox = useCallback(async () => {
    if (!api || client) {
      return;
    }
    const call = ++latest.current;
    try {
      const inbox = await api.inbox.list();
      if (call === latest.current) {
        setData(inbox);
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
  }, [api, client]);

  useEffect(() => {
    const timer = setTimeout(() => void fetchInbox(), 0);
    return () => clearTimeout(timer);
  }, [fetchInbox]);

  const notifyChange = useCallback(() => {
    changed();
    void fetchInbox();
  }, [changed, fetchInbox]);
  const socket = useRealtime(notifyChange);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await fetchInbox();
    setRefreshing(false);
  }, [fetchInbox]);

  const complete = useCallback(
    async (id: string) => {
      if (!api) {
        return;
      }
      setCompleting((current) => new Set([...current, id]));
      try {
        await api.task.complete({ id });
        setData(
          (current) =>
            current && {
              ...current,
              items: current.items.filter((item) => item.id !== id),
              reviews: current.reviews.filter((item) => item.id !== id),
              waitingOnOthers: current.waitingOnOthers.filter((item) => item.id !== id),
            },
        );
        notifyChange();
      } catch (error_) {
        setError(describeError(error_));
      } finally {
        setCompleting(
          (current) => new Set([...current].filter((completingId) => completingId !== id)),
        );
      }
    },
    [api, notifyChange],
  );

  const dismissClientAsk = useCallback(
    async (messageId: string) => {
      if (api) {
        await api.inbox.dismissClientAsk({ messageId });
        setData(
          (current) =>
            current && {
              ...current,
              clientAsks: current.clientAsks.filter((ask) => ask.messageId !== messageId),
            },
        );
        notifyChange();
      }
    },
    [api, notifyChange],
  );

  return (
    <InboxContext
      value={{
        ...visible,
        onChange,
        notifyChange,
        membershipId,
        loaded: client || (loaded && markersLoaded),
        refreshing,
        error,
        socket,
        refresh,
        complete,
        dismissClientAsk,
        clearLocal: (key) => mark(key, "done"),
        snooze: (key, until) => mark(key, until.getTime()),
        restore: (key) => mark(key),
      }}
    >
      {children}
    </InboxContext>
  );
}
