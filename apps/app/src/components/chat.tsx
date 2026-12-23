// Channels and messages on the web (CONTEXT.md: Conversation). The list of channels with unread
// counts, a channel's messages with a composer, and the mentions that wait in the Inbox.
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouteContext } from "@tanstack/react-router";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { onLiveEvent, sendTyping } from "#/lib/live.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { toast } from "#/ui/toast.tsx";

import { FormDialog } from "./finance/common.tsx";
import { Icon } from "./icons.tsx";
import { useMembershipId, when } from "./tasks.tsx";

export type Channel = Awaited<ReturnType<ApiClient["channel"]["list"]>>["channels"][number];
type ChannelPage = Awaited<ReturnType<ApiClient["channel"]["get"]>>;
type Message = Awaited<ReturnType<ApiClient["message"]["list"]>>["messages"][number];
export type Mention = Awaited<ReturnType<ApiClient["inbox"]["list"]>>["mentions"][number];
interface Person {
  id: string;
  name: string;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

/** How a channel is named on screen: `# general`, or its project's name. */
export function channelTitle(channel: Pick<Channel, "kind" | "name">) {
  return channel.kind === "general" ? `# ${channel.name}` : channel.name;
}

/** The second line under a channel's name: what it is, and for a client channel, who reads it. */
function channelKindWords(channel: Pick<Channel, "kind" | "company" | "isPrivate">) {
  if (channel.kind === "client") {
    return `Client channel${channel.company ? ` · ${channel.company.name}` : ""}`;
  }
  if (channel.kind === "project") {
    return "Internal";
  }
  if (channel.kind === "direct") {
    return "Direct";
  }
  return channel.isPrivate ? "Private" : "Public";
}

/** The unread count as an accent pill with ink text, and an @ when the caller is mentioned. */
function UnreadBadge({ channel }: { channel: Channel }) {
  if (channel.unreadCount === 0) {
    return null;
  }
  return (
    <span
      className="ml-auto inline-flex h-[22px] min-w-[22px] flex-none items-center justify-center gap-0.5 rounded-full bg-accent px-2 text-xs font-bold text-[var(--bw-on-accent)] tabular-nums"
      aria-label={`${channel.unreadCount} unread${channel.mentionCount > 0 ? `, ${channel.mentionCount} mention you` : ""}`}
    >
      {channel.mentionCount > 0 && <span aria-hidden="true">@</span>}
      {channel.unreadCount}
    </span>
  );
}

/** A small mark for the client channel, so nobody forgets who will be reading. */
export function ClientMark({ company }: { company: { name: string } | null }) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-[rgb(242_84_45/0.35)] bg-[rgb(242_84_45/0.12)] px-2.5 text-xs font-semibold text-accent-ink">
      <Icon name="person" size={12} color="var(--bw-accent-ink)" />
      With {company?.name ?? "the client"}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// The list of channels

export function ChannelList({ activeId }: { activeId?: string }) {
  const { me } = useRouteContext({ from: "/_app" });
  const list = useQuery(orpc.channel.list.queryOptions());
  const queryClient = useQueryClient();
  const join = useMutation({
    mutationFn: (id: string) => client.channel.join({ id }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.channel.key() }),
  });
  const [creating, setCreating] = useState(false);
  const [startingDirect, setStartingDirect] = useState(false);
  const channels = list.data?.channels ?? [];
  const general = channels.filter((one) => one.kind === "general");
  const ofProjects = channels.filter((one) => one.kind === "project" || one.kind === "client");
  const directs = channels.filter((one) => one.kind === "direct");
  const others = list.data?.others ?? [];

  return (
    <nav
      aria-label="Channels"
      className="glass glass-card flex min-h-0 flex-col gap-1 overflow-y-auto p-2.5"
    >
      <div className="flex items-center justify-between px-2.5 pt-1.5 pb-1">
        <h2 className="m-0 text-[13px] font-semibold text-muted">Channels</h2>
        {can(me, "channel.create") && (
          <Button
            className="btn btn-glass btn-small btn-round !size-8"
            aria-label="Start a channel"
            onClick={() => setCreating(true)}
          >
            <Icon name="plus" size={15} />
          </Button>
        )}
      </div>
      {general.map((channel) => (
        <ChannelLink key={channel.id} channel={channel} active={channel.id === activeId} />
      ))}
      <div className="flex items-center justify-between px-2.5 pt-4 pb-1">
        <h2 className="m-0 text-[13px] font-semibold text-muted">Directs</h2>
        <Button
          className="btn btn-glass btn-small btn-round !size-8"
          aria-label="Start a Direct"
          onClick={() => setStartingDirect(true)}
        >
          <Icon name="plus" size={15} />
        </Button>
      </div>
      {directs.map((channel) => (
        <ChannelLink key={channel.id} channel={channel} active={channel.id === activeId} />
      ))}
      {ofProjects.length > 0 && (
        <h2 className="m-0 px-2.5 pt-4 pb-1 text-[13px] font-semibold text-muted">Projects</h2>
      )}
      {ofProjects.map((channel) => (
        <ChannelLink key={channel.id} channel={channel} active={channel.id === activeId} />
      ))}
      {others.length > 0 && (
        <>
          <h2 className="m-0 px-2.5 pt-4 pb-1 text-[13px] font-semibold text-muted">
            More channels
          </h2>
          {others.map((channel) => (
            <div key={channel.id} className="flex items-center gap-1">
              <Link
                to="/channels/$channelId"
                params={{ channelId: channel.id }}
                className="nav-link min-w-0 flex-1 text-muted"
                activeProps={{ "aria-current": "page" }}
              >
                <span className="truncate">{channelTitle(channel)}</span>
              </Link>
              <Button
                className="btn btn-glass btn-small !h-8 !px-3 !text-[13px]"
                onClick={() => join.mutate(channel.id)}
              >
                Join
              </Button>
            </div>
          ))}
        </>
      )}
      {list.isError && (
        <p className="m-0 px-3 py-2 text-[13px] text-accent-ink">Could not load channels.</p>
      )}
      <NewChannelDialog open={creating} onClose={() => setCreating(false)} />
      {startingDirect && <StartDirectDialog onClose={() => setStartingDirect(false)} />}
    </nav>
  );
}

function ChannelLink({ channel, active }: { channel: Channel; active: boolean }) {
  const unread = channel.unreadCount > 0;
  return (
    <Link
      to="/channels/$channelId"
      params={{ channelId: channel.id }}
      className="nav-link !h-auto min-h-[38px] py-1.5"
      aria-current={active ? "page" : undefined}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`truncate ${unread ? "font-bold" : ""}`}>{channelTitle(channel)}</span>
        {(channel.kind === "project" || channel.kind === "client") && (
          <span
            className={`truncate text-xs ${channel.kind === "client" ? "font-semibold text-accent-ink" : "text-muted"}`}
          >
            {channelKindWords(channel)}
          </span>
        )}
      </span>
      {channel.kind === "general" && channel.isPrivate && (
        <span className="text-[11px] font-medium text-muted">Private</span>
      )}
      <UnreadBadge channel={channel} />
    </Link>
  );
}

function StartDirectDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const me = useMembershipId();
  const list = useQuery(orpc.member.list.queryOptions());
  const people = (list.data ?? []).filter((person) => person.id !== me);
  const [selected, setSelected] = useState<Array<string>>([]);

  return (
    <FormDialog
      title="Start a Direct"
      sub="Choose who can read this conversation."
      submit="Open Direct"
      busy={selected.length === 0 || list.isError}
      onClose={onClose}
      onSubmit={async () => {
        const { id } = await client.channel.openDirect({ memberIds: selected });
        await queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
        onClose();
        await navigate({ to: "/channels/$channelId", params: { channelId: id }, search: {} });
        return null;
      }}
    >
      <fieldset className="m-0 flex max-h-[45dvh] min-w-0 flex-col gap-2 overflow-y-auto border-0 p-0">
        <legend className="label mb-2">Participants</legend>
        {list.isPending && <p className="m-0 text-sm text-muted">Loading team members…</p>}
        {list.isError && <p className="field-error m-0">Could not load team members.</p>}
        {list.isSuccess && people.length === 0 && (
          <p className="m-0 text-sm text-muted">No other active team members.</p>
        )}
        {people.map((person) => (
          <label key={person.id} className="flex cursor-pointer items-center gap-3 px-1 py-1.5">
            <input
              type="checkbox"
              className="size-5 accent-[var(--bw-ink)]"
              checked={selected.includes(person.id)}
              disabled={selected.length >= 100 && !selected.includes(person.id)}
              onChange={({ target }) =>
                setSelected((current) =>
                  target.checked
                    ? [...current, person.id]
                    : current.filter((id) => id !== person.id),
                )
              }
            />
            <span>{person.name}</span>
          </label>
        ))}
      </fieldset>
    </FormDialog>
  );
}

function NewChannelDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => client.channel.create({ name, isPrivate }),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
      setName("");
      setPrivate(false);
      onClose();
      await navigate({ to: "/channels/$channelId", params: { channelId: id } });
    },
    onError: () => setError("Could not start the channel. Try another name."),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-30 bg-[rgb(20_20_22/0.28)] backdrop-blur-[2px]" />
      <DialogContent className="glass glass-panel fixed top-1/2 left-1/2 z-40 m-0 flex w-[min(460px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 !bg-[var(--bw-glass-solid)] p-6 text-ink">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            create.mutate();
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <DialogTitle className="m-0 text-[22px] font-bold tracking-[-0.02em]">
                Start a channel
              </DialogTitle>
              <DialogDescription className="m-0 text-[15px] text-muted">
                For the whole team, or for a few people.
              </DialogDescription>
            </div>
            <DialogClose className="btn btn-glass btn-small btn-round !size-9" aria-label="Close">
              <Icon name="close" size={16} />
            </DialogClose>
          </div>
          <Field>
            <FieldLabel className="label">Name</FieldLabel>
            <Input
              required
              maxLength={80}
              value={name}
              onValueChange={(value) => setName(value)}
              placeholder="design"
              className="control"
            />
          </Field>
          <label className="flex cursor-pointer items-center gap-3 px-1 text-[15px]">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(event) => setPrivate(event.target.checked)}
              className="size-5 accent-[var(--bw-ink)]"
            />
            <span>
              <span className="font-semibold">Private</span>
              <span className="block text-[13px] text-muted">
                Only the people you put in it can see it.
              </span>
            </span>
          </label>
          {error && <p className="field-error m-0">{error}</p>}
          <Button
            type="submit"
            className="btn btn-accent self-end"
            disabled={create.isPending || name.trim() === ""}
          >
            Start channel
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// One channel

/** The people a text mentions: everyone whose `@Name` is in it. Longest names first, so "@Sana Malik" wins over "@Sana". */
function mentionedIn(text: string, people: ReadonlyArray<Person>, me: string | undefined) {
  const ids: Array<string> = [];
  let rest = text;
  for (const person of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const token = `@${person.name}`;
    if (person.id !== me && rest.includes(token)) {
      ids.push(person.id);
      rest = rest.replaceAll(token, "");
    }
  }
  return ids;
}

/** A message's text, with each mention as an accent chip. */
function MessageText({ message }: { message: Message }) {
  const names = message.mentions.map((one) => one.name).sort((a, b) => b.length - a.length);
  if (names.length === 0) {
    return <>{message.body}</>;
  }
  const pattern = new RegExp(
    `(@(?:${names.map((name) => name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join("|")}))`,
    "g",
  );
  return (
    <>
      {message.body.split(pattern).map((part, index) =>
        index % 2 === 1 ? (
          <span
            key={index}
            className="rounded-[8px] bg-[rgb(242_84_45/0.14)] px-1 font-semibold text-accent-ink"
          >
            {part}
          </span>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** Whether `query` starts the name or one of its words, so "@li" offers Lina but not Malik. */
function startsAWord(name: string, query: string) {
  const wanted = query.toLowerCase();
  const words = name.toLowerCase().split(/\s+/);
  return words.some((_, index) => words.slice(index).join(" ").startsWith(wanted));
}

/** Messages from the same person within five minutes sit under one name. */
const SAME_RUN = 5 * 60_000;

export function ChannelView({
  channelId,
  messageId,
  threadId,
  onNavigate,
  header,
  className = "",
  portal,
}: {
  channelId: string;
  /** The exact target, even if it predates the loaded history. */
  messageId?: string;
  threadId?: string;
  onNavigate?: (search: { messageId?: string; threadId?: string }) => void;
  /** Shown above the messages instead of the channel's own title, as on a project page. */
  header?: ReactNode;
  className?: string;
  /** In the portal: the client's own membership, and their side of the client channel. */
  portal?: { me: string };
}) {
  const queryClient = useQueryClient();
  const staffMe = useMembershipId(!portal);
  const me = portal?.me ?? staffMe;
  const [localThread, setLocalThread] = useState<string>();
  const page = useQuery({
    ...orpc.channel.get.queryOptions({ input: { id: channelId } }),
    retry: false,
  });
  const linked = useQuery({
    ...orpc.message.get.queryOptions({ input: { channelId, id: messageId ?? "" } }),
    enabled: Boolean(messageId && page.data && !page.isError),
    retry: false,
  });
  const parentId = (onNavigate ? threadId : localThread) ?? linked.data?.parentId ?? undefined;
  const waitingForLink = Boolean(messageId && !threadId && linked.isPending);
  const navigate = (search: { messageId?: string; threadId?: string }) => {
    if (onNavigate) {
      onNavigate(search);
    } else {
      setLocalThread(search.threadId);
    }
  };
  const history = useInfiniteQuery(
    orpc.message.list.infiniteOptions({
      input: (before: string | undefined) => ({ channelId, parentId, before, limit: 50 }),
      initialPageParam: undefined,
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      enabled: Boolean(page.data && !page.isError && !waitingForLink),
      retry: false,
    }),
  );
  const messages = useMemo(() => {
    const seen = new Set<string>();
    const all: Array<Message> = [];
    // Pages come newest first; each page is oldest first.
    for (const one of [...(history.data?.pages ?? [])].reverse()) {
      for (const message of one.messages) {
        if (!seen.has(message.id)) {
          seen.add(message.id);
          all.push(message);
        }
      }
    }
    return all;
  }, [history.data]);
  const newest = history.data?.pages[0]?.messages.at(-1)?.id;
  const parent = history.data?.pages[0]?.parent;
  const people = page.data?.people ?? [];
  const canFlag = page.data?.kind === "client" && !portal;
  const typing = useTyping(channelId, people);

  // The newest loaded message is marked once while this timeline or thread is visible.
  const marked = useRef<string | null>(null);
  const loaded = Boolean(page.data && !page.isError && history.isSuccess && !waitingForLink);
  useEffect(() => {
    const mark = `${channelId}:${parentId ?? ""}:${newest ?? ""}`;
    function read() {
      if (!loaded || !newest || marked.current === mark || document.visibilityState !== "visible") {
        return;
      }
      marked.current = mark;
      void client.channel.markRead({ id: channelId, parentId, messageId: newest }).then(
        () => {
          void queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
          void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
          void queryClient.invalidateQueries({ queryKey: orpc.portal.home.key() });
          void queryClient.invalidateQueries({
            queryKey: orpc.message.list.key({ input: { channelId } }),
          });
        },
        () => {
          if (marked.current === mark) {
            marked.current = null;
          }
        },
      );
    }
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [channelId, parentId, newest, loaded, queryClient]);

  if (page.isError) {
    return (
      <div className={`glass glass-card px-6 py-14 text-center ${className}`}>
        <p className="m-0 text-[17px] font-semibold">This channel is not here</p>
        <p className="mt-1.5 mb-0 text-[15px] text-muted">
          It may be private, or in another workspace.
        </p>
      </div>
    );
  }

  return (
    <section
      aria-label={page.data ? channelTitle(page.data) : "Channel"}
      className={`glass glass-card flex min-h-0 flex-col overflow-hidden ${className}`}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-5 py-3.5">
        {header ??
          (page.data && (
            <>
              <h1 className="m-0 min-w-0 truncate text-[20px] font-bold tracking-[-0.02em]">
                {channelTitle(page.data)}
              </h1>
              {page.data.kind === "client" ? (
                <ClientMark company={page.data.company} />
              ) : (
                <span className="text-[13px] text-muted">{channelKindWords(page.data)}</span>
              )}
              {page.data.project && !portal && (
                <Link
                  to="/projects/$projectId"
                  params={{ projectId: page.data.project.id }}
                  className="ml-auto text-[13px] font-semibold text-muted no-underline hover:text-ink"
                >
                  Project page
                </Link>
              )}
            </>
          ))}
        {!portal && page.data && (page.data.canLeave || page.data.canManageMembers) && (
          <ChannelActions channel={page.data} />
        )}
      </header>
      {page.data?.kind === "client" && !portal && (
        <p className="m-0 border-b border-line bg-[rgb(242_84_45/0.06)] px-5 py-2 text-[13px] text-accent-ink">
          {page.data.company?.name ?? "The client"}’s people read this channel in their portal. Keep
          internal talk in the internal channel.
        </p>
      )}
      {parentId && (
        <section
          aria-label="Thread"
          className="max-h-[40%] overflow-y-auto border-b border-line bg-glass-hover px-3 py-2"
        >
          <div className="flex items-center gap-3 px-2">
            <Button className="btn btn-glass btn-small" onClick={() => navigate({})}>
              <Icon name="back" size={16} />
              Back to channel
            </Button>
            <h2 className="m-0 text-sm font-semibold">Thread</h2>
          </div>
          {parent && (
            <ol className="m-0 list-none p-0">
              <MessageRow
                message={parent}
                continues={false}
                mine={parent.author.id === me}
                people={people}
                me={me}
                canFlag={canFlag}
              />
            </ol>
          )}
        </section>
      )}
      {messageId && page.data && !messages.some((message) => message.id === messageId) && (
        <section
          aria-label="Linked message"
          className="max-h-[30%] overflow-y-auto border-b border-line px-3 py-2"
        >
          <div className="flex items-center justify-between gap-2 px-2">
            <h2 className="m-0 text-sm font-semibold">Linked message</h2>
            <Button
              className="btn btn-glass btn-small"
              onClick={() => navigate({ threadId: parentId })}
            >
              Close
            </Button>
          </div>
          {linked.isError ? (
            <p className="m-0 px-2 py-2 text-sm text-muted">This message is unavailable.</p>
          ) : linked.data ? (
            <ol className="m-0 list-none p-0">
              <MessageRow
                message={linked.data}
                continues={false}
                mine={linked.data.author.id === me}
                people={people}
                me={me}
                canFlag={canFlag}
                onThread={parentId ? undefined : () => navigate({ threadId: messageId })}
              />
            </ol>
          ) : (
            <p className="m-0 px-2 py-2 text-sm text-muted">Loading message…</p>
          )}
        </section>
      )}
      {/* Reversed, so the list stays pinned to the newest message as messages arrive. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-2 py-3">
        <ol className="m-0 flex list-none flex-col p-0" aria-live="polite">
          {history.hasNextPage && (
            <li className="flex justify-center pb-3">
              <Button
                className="btn btn-glass btn-small"
                onClick={() => history.fetchNextPage()}
                disabled={history.isFetchingNextPage}
              >
                Load older messages
              </Button>
            </li>
          )}
          {history.isError && (
            <li className="px-4 py-10 text-center text-muted">
              {parentId ? "This thread is unavailable." : "Could not load messages."}
            </li>
          )}
          {history.isSuccess && messages.length === 0 && (
            <li className="px-4 py-10 text-center">
              <p className="m-0 text-[17px] font-semibold">
                {parentId ? "No replies yet" : "No messages yet"}
              </p>
            </li>
          )}
          {messages.map((message, index) => {
            const before = messages[index - 1];
            const continues =
              before !== undefined &&
              before.author.id === message.author.id &&
              message.createdAt.getTime() - before.createdAt.getTime() < SAME_RUN;
            return (
              <MessageRow
                key={message.id}
                message={message}
                continues={continues && message.id !== messageId}
                mine={message.author.id === me}
                people={people}
                me={me}
                canFlag={canFlag}
                linked={message.id === messageId}
                onThread={parentId ? undefined : () => navigate({ threadId: message.id })}
              />
            );
          })}
        </ol>
      </div>
      <p className="m-0 h-5 px-5 text-[13px] text-muted" aria-live="polite">
        {typing}
      </p>
      {page.data &&
        !waitingForLink &&
        (!parentId || parent) &&
        (parent?.deletedAt ? (
          <p className="m-0 border-t border-line px-5 py-3 text-sm text-muted">
            Replies are closed because the original message was deleted.
          </p>
        ) : (
          <ComposerOrJoin
            key={parentId ?? channelId}
            channel={page.data}
            me={me}
            parentId={parentId}
          />
        ))}
    </section>
  );
}

function ChannelActions({ channel }: { channel: ChannelPage }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const direct = channel.kind === "direct";
  return (
    <div className="ml-auto">
      <Menu>
        <MenuTrigger
          className="btn btn-glass btn-small btn-round !size-8"
          aria-label="Channel actions"
        >
          <Icon name="more" size={16} />
        </MenuTrigger>
        <MenuContent
          align="end"
          className="glass glass-card z-20 min-w-40 !bg-[var(--bw-glass-solid)] p-1.5"
        >
          {channel.canManageMembers && (
            <MenuItem className="menu-item" value="add-member" onSelect={() => setAdding(true)}>
              Add a member
            </MenuItem>
          )}
          {channel.canLeave && (
            <MenuItem
              className="menu-item text-accent-ink"
              value="leave"
              onSelect={() => setLeaving(true)}
            >
              {direct ? "Leave Direct" : "Leave channel"}
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      {adding && channel.canManageMembers && (
        <AddChannelMember channel={channel} onClose={() => setAdding(false)} />
      )}
      {leaving && channel.canLeave && (
        <FormDialog
          title={direct ? "Leave Direct?" : "Leave channel?"}
          sub={
            channel.isPrivate
              ? "You will lose access to this conversation and its threads."
              : undefined
          }
          submit="Leave"
          tone="danger"
          onClose={() => setLeaving(false)}
          onSubmit={async () => {
            await client.channel.leave({ id: channel.id });
            await navigate({ to: "/channels" });
            await queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
            await queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
            return null;
          }}
        >
          {null}
        </FormDialog>
      )}
    </div>
  );
}

function AddChannelMember({ channel, onClose }: { channel: ChannelPage; onClose: () => void }) {
  const queryClient = useQueryClient();
  const me = useMembershipId();
  const list = useQuery(orpc.member.list.queryOptions());
  const people = (list.data ?? []).filter(
    (person) =>
      person.id !== me &&
      (!channel.isPrivate || !channel.people.some(({ id }) => id === person.id)),
  );
  const [memberId, setMemberId] = useState("");
  return (
    <FormDialog
      title="Add a member"
      submit="Add member"
      busy={!memberId || list.isError}
      onClose={onClose}
      onSubmit={async () => {
        await client.channel.addMember({ id: channel.id, membershipId: memberId });
        await queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
        onClose();
        return null;
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="label">Team member</span>
        <select
          className="control"
          value={memberId}
          onChange={(event) => setMemberId(event.target.value)}
        >
          <option value="">
            {list.isError ? "Could not load members" : "Choose a team member"}
          </option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
      </label>
    </FormDialog>
  );
}

/** "Sana is typing…" for about five seconds after each typing event from someone else. */
function useTyping(channelId: string, people: ReadonlyArray<Person>) {
  const [typists, setTypists] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    const stop = onLiveEvent((event) => {
      if (event.channelId !== channelId) {
        return;
      }
      const who = event.membershipId;
      if (event.type === "typing" && who) {
        setTypists((current) => new Map(current).set(who, Date.now() + 5000));
      } else if (event.type === "message.created") {
        // They sent it, so they have stopped typing; the event does not say who, so clear all.
        setTypists(new Map());
      }
    });
    const timer = setInterval(() => {
      setTypists((current) => {
        const now = Date.now();
        const next = new Map([...current].filter(([, until]) => until > now));
        return next.size === current.size ? current : next;
      });
    }, 1000);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [channelId]);
  const names = [...typists.keys()].map(
    (id) => people.find((one) => one.id === id)?.name ?? "Someone",
  );
  if (names.length === 0) {
    return "";
  }
  return names.length === 1
    ? `${names[0]} is typing…`
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are typing…`;
}

function MessageRow({
  message,
  continues,
  mine,
  people,
  me,
  canFlag,
  linked = false,
  onThread,
}: {
  message: Message;
  continues: boolean;
  mine: boolean;
  people: ReadonlyArray<Person>;
  me: string | undefined;
  canFlag: boolean;
  linked?: boolean;
  onThread?: () => void;
}) {
  const queryClient = useQueryClient();
  const row = useRef<HTMLLIElement>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (linked) {
      row.current?.scrollIntoView({ block: "nearest" });
    }
  }, [linked]);
  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: orpc.message.list.key({ input: { channelId: message.channelId } }),
    });
    void queryClient.invalidateQueries({
      queryKey: orpc.message.get.key({ input: { channelId: message.channelId, id: message.id } }),
    });
  };
  const remove = useMutation({
    mutationFn: () => client.message.delete({ id: message.id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.task.get.key() });
    },
    onError: () => toast({ message: "Couldn't delete the message.", tone: "bad" }),
    onSettled: refresh,
  });
  const flag = useMutation({
    mutationFn: () => client.message.flagAsk({ id: message.id }),
    onSuccess: () => toast("Client ask added to Inbox"),
    onError: () => toast({ message: "Couldn't flag the client ask.", tone: "bad" }),
    onSettled: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
    },
  });
  const deleted = message.deletedAt !== null;
  const canFlagMessage = canFlag && !message.clientAsk;

  return (
    <li
      ref={row}
      className={`group relative grid grid-cols-[40px_minmax(0,1fr)] gap-x-3 rounded-[18px] px-3 hover:bg-[rgb(255_255_255/0.4)] ${continues ? "py-0.5" : "mt-2 pt-1.5 pb-0.5"} ${linked ? "bg-tint" : ""}`}
    >
      {continues ? (
        <span aria-hidden="true" />
      ) : (
        <span
          aria-hidden="true"
          className="mt-0.5 grid size-10 place-items-center rounded-full bg-ink text-[13px] font-semibold text-white"
        >
          {initials(message.author.name)}
        </span>
      )}
      <div className="flex min-w-0 flex-col">
        {!continues && (
          <div className="flex items-baseline gap-2">
            <span className="text-[15px] font-semibold">{message.author.name}</span>
            <time
              className="text-xs text-muted"
              dateTime={message.createdAt.toISOString()}
              suppressHydrationWarning
            >
              {when(message.createdAt)}
            </time>
          </div>
        )}
        {editing ? (
          <EditMessage
            message={message}
            people={people}
            me={me}
            onDone={() => {
              setEditing(false);
              void refresh();
            }}
          />
        ) : deleted ? (
          <p className="m-0 text-[15px] text-muted italic">This message was deleted.</p>
        ) : (
          <p className="m-0 text-[15px] leading-[1.45] whitespace-pre-wrap [overflow-wrap:anywhere]">
            <MessageText message={message} />
            {message.editedAt && <span className="ml-1.5 text-xs text-muted">(edited)</span>}
          </p>
        )}
        {!deleted && message.attachments.length > 0 && (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            {message.attachments.map((file) => (
              <button
                key={file.id}
                type="button"
                className="btn btn-glass btn-small !h-9 gap-1.5"
                onClick={() =>
                  void client.message.attachment({ id: file.id }).then(
                    (bytes) => {
                      const url = URL.createObjectURL(bytes);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = file.name;
                      a.click();
                      URL.revokeObjectURL(url);
                    },
                    () => toast({ message: "Couldn't open the attachment.", tone: "bad" }),
                  )
                }
              >
                <Icon name="download" size={14} />
                {file.name}
              </button>
            ))}
          </span>
        )}
      </div>
      {onThread && (!deleted || message.replyCount > 0) && (
        <Button
          className="btn btn-glass btn-small col-start-2 mt-1 mb-1 w-fit gap-1.5"
          onClick={onThread}
        >
          <Icon name="channels" size={14} />
          {message.replyCount > 0
            ? `${message.replyCount} ${message.replyCount === 1 ? "reply" : "replies"}`
            : "Reply in thread"}
          {message.unreadReplyCount > 0 && (
            <span className="rounded-full bg-accent px-1.5 text-xs font-bold text-[var(--bw-on-accent)]">
              {message.unreadReplyCount} unread
            </span>
          )}
        </Button>
      )}
      {canFlag && message.clientAsk && !deleted && (
        <span className="col-start-2 mt-1 w-fit rounded-full bg-tint px-2 py-0.5 text-xs font-semibold text-muted">
          {message.clientAsk === "open"
            ? "Client ask"
            : message.clientAsk === "converted"
              ? "Converted to task"
              : "Ask dismissed"}
        </span>
      )}
      {(mine || canFlagMessage) && !deleted && !editing && (
        <div className="absolute top-1 right-2 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 md:opacity-0">
          <Menu>
            <MenuTrigger
              className="btn btn-glass btn-small btn-round !size-8"
              aria-label="Message actions"
            >
              <Icon name="more" size={16} />
            </MenuTrigger>
            <MenuContent
              side="bottom"
              align="end"
              sideOffset={6}
              className="glass glass-card z-20 min-w-[160px] !bg-[var(--bw-glass-solid)] p-1.5"
            >
              {canFlagMessage && (
                <MenuItem
                  className="menu-item"
                  value="client-ask"
                  disabled={flag.isPending}
                  onSelect={() => flag.mutate()}
                >
                  Flag as client ask
                </MenuItem>
              )}
              {mine && (
                <>
                  <MenuItem className="menu-item" value="edit" onSelect={() => setEditing(true)}>
                    Edit
                  </MenuItem>
                  <MenuItem
                    className="menu-item text-accent-ink"
                    value="delete"
                    onSelect={() => remove.mutate()}
                  >
                    Delete
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        </div>
      )}
    </li>
  );
}

function EditMessage({
  message,
  people,
  me,
  onDone,
}: {
  message: Message;
  people: ReadonlyArray<Person>;
  me: string | undefined;
  onDone: () => void;
}) {
  const [text, setText] = useState(message.body);
  const [error, setError] = useState(false);
  const save = async () => {
    const body = text.trim();
    if (body === "" || body === message.body) {
      onDone();
      return;
    }
    try {
      await client.message.edit({
        id: message.id,
        body,
        mentionIds: mentionedIn(body, people, me),
      });
      onDone();
    } catch {
      setError(true);
    }
  };
  return (
    <div className="flex flex-col gap-1.5 py-1">
      <MessageInput
        value={text}
        onChange={setText}
        onSubmit={() => void save()}
        onEscape={onDone}
        people={people}
        me={me}
        label="Edit message"
        autoFocus
      />
      <span className="px-1 text-xs text-muted">
        {error ? "Could not save it. Try again. " : ""}Enter to save, Esc to cancel
      </span>
    </div>
  );
}

function ComposerOrJoin({
  channel,
  me,
  parentId,
}: {
  channel: ChannelPage;
  me: string | undefined;
  parentId?: string;
}) {
  const queryClient = useQueryClient();
  const join = useMutation({
    mutationFn: () => client.channel.join({ id: channel.id }),
    onError: () => toast({ message: "Couldn't join the channel.", tone: "bad" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.channel.key() }),
  });
  if (!channel.canPost) {
    if (!channel.canJoin) {
      return null;
    }
    return (
      <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3.5">
        <span className="text-[15px] text-muted">
          You can read {channelTitle(channel)}. Join it to post.
        </span>
        <Button
          className="btn btn-accent btn-small"
          disabled={join.isPending}
          onClick={() => join.mutate()}
        >
          Join channel
        </Button>
      </div>
    );
  }
  return <Composer channel={channel} me={me} parentId={parentId} />;
}

function Composer({
  channel,
  me,
  parentId,
}: {
  channel: ChannelPage;
  me: string | undefined;
  parentId?: string;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [error, setError] = useState(false);
  const lastTyping = useRef(0);
  const send = useMutation({
    mutationFn: (body: string) =>
      client.message.send({
        channelId: channel.id,
        parentId,
        body,
        mentionIds: mentionedIn(body, channel.people, me),
      }),
    onSuccess: () => {
      setText("");
      setError(false);
    },
    onError: () => setError(true),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: orpc.message.list.key({ input: { channelId: channel.id } }),
      }),
  });
  const submit = () => {
    const body = text.trim();
    if (body !== "" && !send.isPending && !attach.isPending) {
      send.mutate(body);
    }
  };
  const picked = useRef<HTMLInputElement>(null);
  const attach = useMutation({
    mutationFn: (file: File) => {
      const body = text.trim();
      return client.message.sendFile({
        channelId: channel.id,
        parentId,
        file,
        body: body || undefined,
        mentionIds: mentionedIn(body, channel.people, me),
      });
    },
    onSuccess: () => {
      setText("");
      setError(false);
    },
    onError: () => setError(true),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: orpc.message.list.key({ input: { channelId: channel.id } }),
      }),
  });
  const label = parentId ? "Reply in thread" : `Message ${channelTitle(channel)}`;

  return (
    <form
      className="flex items-end gap-2 border-t border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <input
        ref={picked}
        type="file"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) {
            attach.mutate(file);
          }
          event.target.value = "";
        }}
      />
      {channel.canAttach && (
        <Button
          type="button"
          className="btn btn-glass btn-round flex-none"
          aria-label="Attach a file"
          disabled={attach.isPending || send.isPending}
          onClick={() => picked.current?.click()}
        >
          <Icon name="plus" size={18} />
        </Button>
      )}
      <div className="min-w-0 flex-1">
        <MessageInput
          value={text}
          onChange={(next) => {
            setText(next);
            if (next !== "" && Date.now() - lastTyping.current > 2000) {
              lastTyping.current = Date.now();
              sendTyping(channel.id);
            }
          }}
          onSubmit={submit}
          people={channel.people}
          me={me}
          label={label}
          placeholder={label}
        />
        {error && <p className="field-error mt-1.5 mb-0">Could not send it. Try again.</p>}
      </div>
      <Button
        type="submit"
        className="btn btn-accent btn-round flex-none"
        aria-label="Send"
        disabled={text.trim() === "" || send.isPending || attach.isPending}
      >
        <Icon name="send" size={18} />
      </Button>
    </form>
  );
}

/**
 * A growing text box: Enter sends, Shift+Enter starts a new line, and typing @ offers the people
 * who read the channel. Picking one writes `@Name`; the message mentions everyone named that way.
 */
function MessageInput({
  value,
  onChange,
  onSubmit,
  onEscape,
  people,
  me,
  label,
  placeholder,
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onEscape?: () => void;
  people: ReadonlyArray<Person>;
  me: string | undefined;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [highlight, setHighlight] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const query = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret))?.[2];
  const matches =
    query === undefined
      ? []
      : people.filter((one) => one.id !== me && startsAWord(one.name, query)).slice(0, 6);
  const open = matches.length > 0 && dismissed !== `${caret}:${query}`;

  // Grow with the text, up to a few lines.
  useEffect(() => {
    const box = ref.current;
    if (box) {
      box.style.height = "auto";
      box.style.height = `${Math.min(box.scrollHeight, 180)}px`;
    }
  }, [value]);

  const pick = (person: Person) => {
    const before = value.slice(0, caret).replace(/@([^\s@]{0,30})$/, `@${person.name} `);
    const next = before + value.slice(caret);
    onChange(next);
    setHighlight(0);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(before.length, before.length);
      setCaret(before.length);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight((current) => (current + step + matches.length) % matches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(matches[Math.min(highlight, matches.length - 1)]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(`${caret}:${query}`);
        return;
      }
    }
    if (event.key === "Escape" && onEscape) {
      event.preventDefault();
      onEscape();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className="relative">
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="People to mention"
          className="glass glass-card absolute bottom-full left-0 z-20 mb-2 flex max-h-[260px] w-[min(280px,100%)] list-none flex-col overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
        >
          {matches.map((person, index) => (
            <li
              key={person.id}
              role="option"
              aria-selected={index === highlight}
              className={`menu-item ${index === highlight ? "bg-[rgb(255_255_255/0.95)] shadow-[0_2px_8px_rgb(20_20_22/0.08)]" : ""}`}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(person);
              }}
              onMouseEnter={() => setHighlight(index)}
            >
              <span className="grid size-7 flex-none place-items-center rounded-full bg-ink text-[11px] font-semibold text-white">
                {initials(person.name)}
              </span>
              <span className="truncate">{person.name}</span>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={ref}
        rows={1}
        value={value}
        aria-label={label}
        placeholder={placeholder}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        className="control block !h-auto min-h-[44px] resize-none py-[11px] leading-[1.4]"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Mentions in the Inbox

export function Mentions({ mentions }: { mentions: ReadonlyArray<Mention> }) {
  if (mentions.length === 0) {
    return null;
  }
  return (
    <section aria-label="Messages that mention you" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">Mentions · {mentions.length}</h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {mentions.map((mention, index) => (
          <li key={mention.messageId} className={index > 0 ? "border-t border-line" : ""}>
            <Link
              to="/channels/$channelId"
              params={{ channelId: mention.channel.id }}
              search={{ messageId: mention.messageId, threadId: mention.parentId ?? undefined }}
              className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(255_255_255/0.45)]"
            >
              <span
                aria-hidden="true"
                className="grid size-9 place-items-center rounded-full bg-accent text-[15px] font-bold text-[var(--bw-on-accent)]"
              >
                @
              </span>
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-xs font-semibold text-muted">
                  {mention.author.name} in {channelTitle(mention.channel)}
                  {mention.channel.kind === "client" ? " · client channel" : ""}
                </span>
                <span className="truncate text-[15px] font-semibold">{mention.excerpt}</span>
              </span>
              <span className="flex items-center gap-3">
                <time
                  className="hidden text-[13px] text-muted sm:inline"
                  dateTime={mention.createdAt.toISOString()}
                  suppressHydrationWarning
                >
                  {when(mention.createdAt)}
                </time>
                <Icon name="chevron" size={16} color="var(--bw-muted)" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
