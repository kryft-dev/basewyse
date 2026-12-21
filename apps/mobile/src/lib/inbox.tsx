import { createContext, use, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { describeError } from "./api";
import type { ApiClient, InboxItem, MentionItem } from "./api";
import type { Deal } from "./deals";
import type { Invoice } from "./money";

type Brief = Awaited<ReturnType<ApiClient["inbox"]["list"]>>["briefs"][number];
import { useRealtime } from "./realtime";
import type { SocketState } from "./realtime";
import { useSession } from "./session";

interface InboxValue {
  /** Needs you: open tasks on the caller. */
  items: Array<InboxItem>;
  /** Open tasks the caller made that are on other people. */
  waitingOnOthers: Array<InboxItem>;
  /** Needs you too: messages that mention the caller in channels they have not read since. */
  mentions: Array<MentionItem>;
  /** Needs you too, for owners and admins: invoices past their due date. */
  invoices: Array<Invoice>;
  /** Needs you too: tasks in review that the caller reviews. */
  reviews: Array<InboxItem>;
  /** Needs you too: the caller's open deals past their expected close date. */
  deals: Array<Deal>;
  /** Needs you too: AI lead briefs for the caller's leads, not yet marked done. */
  briefs: Array<Brief>;
  /** Calls `listener` on every realtime event, reconnect and change made here, so other screens refetch. Returns the unsubscribe. */
  onChange: (listener: () => void) => () => void;
  /** Reloads subscribed screens after an API mutation on this device. */
  notifyChange: () => void;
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
  const { api, client, me } = useSession();
  const [items, setItems] = useState<Array<InboxItem>>([]);
  const [waitingOnOthers, setWaitingOnOthers] = useState<Array<InboxItem>>([]);
  const [mentions, setMentions] = useState<Array<MentionItem>>([]);
  const [invoices, setInvoices] = useState<Array<Invoice>>([]);
  const [deals, setDeals] = useState<Array<Deal>>([]);
  const [reviews, setReviews] = useState<Array<InboxItem>>([]);
  const [briefs, setBriefs] = useState<Array<Brief>>([]);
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
    // Client members have no Inbox: they need only their membership (below).
    if (client) {
      return;
    }
    try {
      const inbox = await api.inbox.list();
      if (call === latest.current) {
        setItems(inbox.items.filter((item) => !completing.current.has(item.id)));
        setWaitingOnOthers(
          inbox.waitingOnOthers.filter((item) => !completing.current.has(item.id)),
        );
        setMentions(inbox.mentions);
        setInvoices(inbox.invoices);
        setDeals(inbox.deals);
        setReviews(inbox.reviews);
        setBriefs(inbox.briefs);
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
  }, [api, client]);

  useEffect(() => {
    void fetchInbox();
  }, [fetchInbox]);

  // Any change in the workspace, and every (re)connect, means the inbox may be stale.
  const socket = useRealtime(() => {
    changed();
    void fetchInbox();
  });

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
      changed();
      await fetchInbox();
    },
    [api, fetchInbox, changed],
  );

  const complete = useCallback(
    async (id: string) => {
      if (!api) {
        return;
      }
      completing.current.add(id);
      const before = { items, waitingOnOthers };
      setItems((current) => current.filter((item) => item.id !== id));
      setWaitingOnOthers((current) => current.filter((item) => item.id !== id));
      try {
        await api.task.complete({ id });
        changed();
      } catch (error_) {
        setItems(before.items);
        setWaitingOnOthers(before.waitingOnOthers);
        setError(describeError(error_));
      } finally {
        completing.current.delete(id);
      }
    },
    [api, items, waitingOnOthers, changed],
  );

  return (
    <InboxContext
      value={{
        items,
        waitingOnOthers,
        mentions,
        invoices,
        deals,
        reviews,
        briefs,
        onChange,
        notifyChange: changed,
        membershipId: client ? (me?.membership?.id ?? null) : membershipId,
        loaded: client || loaded,
        refreshing,
        error,
        socket,
        refresh,
        add,
        complete,
      }}
    >
      {children}
    </InboxContext>
  );
}
