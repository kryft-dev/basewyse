// The Inbox, home (docs/ux/README.md section 9; canvas frame 01): a split of the list (about
// 420 px) and the open item to its right, which is the object itself with its decision on top.
// Sections Needs you and Waiting on others; capsules filter by kind. E done, H snooze, U unread,
// J and K move (the right pane follows), Enter opens the item's own page, C adds a task.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createFileRoute,
  Link,
  useNavigate,
  useRouteContext,
  useRouter,
} from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import { channelTitle } from "#/components/chat.tsx";
import { QuickAdd } from "#/components/work/quick-add.tsx";
import type { QuickAddHandle } from "#/components/work/quick-add.tsx";
import { StaffClientRequest, useResolveClientRequest } from "#/components/work/client-requests.tsx";
import { openTask } from "#/components/work/task-list.tsx";
import { TaskView } from "#/components/work/task-view.tsx";
import { glyphOf } from "#/components/work/inbox-glyph.tsx";
import { clientRequestHref } from "#/lib/client-requests.ts";
import { dueDay, invoiceKey, money } from "#/lib/format.ts";
import {
  entryWords,
  inboxCleared,
  inboxEntries,
  inboxRead,
  inboxSnoozed,
  INBOX_KINDS,
  isShown,
  keepRecent,
  KIND_WORDS,
} from "#/lib/inbox.ts";
import type { InboxData, InboxEntry } from "#/lib/inbox.ts";
import { ESC, useEscape, useKeys, useListNav } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { useTaskActions, useTaskKeys } from "#/lib/task-actions.tsx";
import type { TaskLike } from "#/lib/task-actions.tsx";
import { Button, IconButton } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import type { CapsuleItem } from "#/ui/capsules.tsx";
import { BigFigure, EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { InboxRow, List, PropRow, Rail } from "#/ui/list.tsx";
import { contextMenu, openPicker } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";
import { AgentChip, Avatar } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";
import { Thread } from "#/ui/thread.tsx";
import { toast } from "#/ui/toast.tsx";

const VIEWS = [
  "all",
  "approve",
  "sign",
  "review",
  "clientAsk",
  "clientRequest",
  "mention",
  "task",
  "money",
  "sales",
  "snoozed",
] as const;
type View = (typeof VIEWS)[number];

export const Route = createFileRoute("/_app/inbox")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ view: z.enum(VIEWS).optional(), item: z.string().optional() }),
  loader: ({ context }) => context.queryClient.prefetchQuery(orpc.inbox.list.queryOptions()),
  head: () => ({ meta: [{ title: "Inbox · Basewyse" }] }),
  component: InboxPage,
});

/** Rows drawn per section before "Show all": the rest are a click away. */
const PAGE = 60;

const SNOOZE = [
  { value: "3h", label: "Later today", hint: "in 3 hours" },
  { value: "tomorrow", label: "Tomorrow morning", hint: "9:00" },
  { value: "monday", label: "Next Monday", hint: "9:00" },
  { value: "week", label: "In a week", hint: "" },
] as const;

function snoozeUntil(choice: (typeof SNOOZE)[number]["value"], now = new Date()): Date {
  const at9 = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9, 0, 0);
  switch (choice) {
    case "3h":
      return new Date(now.getTime() + 3 * 3_600_000);
    case "tomorrow":
      return at9(1);
    case "monday":
      return at9((8 - now.getDay()) % 7 || 7);
    case "week":
      return at9(7);
  }
}

const isTaskEntry = (
  entry: InboxEntry | undefined,
): entry is Extract<InboxEntry, { source: "task" }> => entry?.source === "task";

/** Where Enter takes an entry: its own page. */
function hrefOf(entry: Exclude<InboxEntry, { source: "task" | "mention" | "clientAsk" }>): string {
  switch (entry.source) {
    case "approval":
      return entry.approval.project ? `/production/${entry.approval.project.id}` : "/production";
    case "signature":
      return `/documents/${entry.document.id}`;
    case "clientRequest":
      return clientRequestHref(entry.request);
    case "invoice":
      return `/money/${entry.invoice.id}`;
    case "deal":
      return `/pipeline/${entry.deal.id}`;
    case "brief":
      return `/sales/leads/${entry.brief.lead.id}`;
  }
}

const canMarkDone = (entry: InboxEntry) =>
  entry.source !== "clientRequest" || entry.request.canManage;

const labelOf = (entries: ReadonlyArray<InboxEntry>) =>
  entries.length === 1 && entries[0]
    ? (entryWords(entries[0]).itemKey ?? "Item")
    : `${entries.length} items`;

const withoutKeys = (record: Record<string, string>, keys: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

/** Marks entries done on this device, with Undo. */
function clearLocal(entries: ReadonlyArray<InboxEntry>, message: string) {
  const keys = entries.map((entry) => entry.key);
  const when = new Date().toISOString();
  inboxCleared.set((current) =>
    keepRecent({ ...current, ...Object.fromEntries(keys.map((key) => [key, when])) }),
  );
  toast({ message, undo: () => inboxCleared.set((current) => withoutKeys(current, keys)) });
}

/** The words for a capsule's empty section. */
const kindWord = (view: string) => {
  const kind = INBOX_KINDS.find((one) => one === view);
  return kind ? KIND_WORDS[kind].toLowerCase() : "do";
};

function InboxPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/inbox" });
  const queryClient = useQueryClient();
  const { me } = useRouteContext({ from: "/_app" });
  const search = Route.useSearch();
  const view: View = search.view ?? "all";
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  const actions = useTaskActions();
  const resolveRequest = useResolveClientRequest();
  const cleared = inboxCleared.use();
  const snoozed = inboxSnoozed.use();
  const read = inboxRead.use();
  const quickAdd = useRef<QuickAddHandle>(null);
  const [openKey, setOpenKey] = useState<string | null>(search.item ?? null);
  const [showAll, setShowAll] = useState<ReadonlySet<string>>(new Set());
  const [phoneOpen, setPhoneOpen] = useState(false);

  const { needs, waiting } = inboxEntries(inbox.data);
  // The clock snoozes are measured by: once a minute is enough to bring them back.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const snoozedNow = [...needs, ...waiting].filter(
    (entry) => !cleared[entry.key] && snoozed[entry.key] && Date.parse(snoozed[entry.key]) > now,
  );
  const live = (entry: InboxEntry) => isShown(entry, cleared, snoozed, now);
  const inView = (entry: InboxEntry) => view === "all" || entry.kind === view;
  const sections =
    view === "snoozed"
      ? [{ id: "snoozed", label: "Snoozed", entries: snoozedNow }]
      : [
          {
            id: "needs",
            label: "Needs you",
            entries: needs.filter((one) => live(one) && inView(one)),
          },
          {
            id: "waiting",
            label: "Waiting on others",
            entries: waiting.filter((one) => live(one) && inView(one)),
          },
        ];
  const drawn = sections.map((section) => ({
    ...section,
    rows: showAll.has(section.id) ? section.entries : section.entries.slice(0, PAGE),
  }));
  const items = drawn.flatMap((section) => section.rows);

  // The open item: the one picked, or the first thing that needs you. The list's peek drives it,
  // so J and K carry it along as they move, as in mail.
  const opened = items.find((entry) => entry.key === openKey) ?? items[0] ?? null;
  const open = (entry: InboxEntry | null) => {
    setOpenKey(entry?.key ?? null);
    setPhoneOpen(entry !== null);
    if (entry && !inboxRead.get()[entry.key]) {
      inboxRead.set((current) => keepRecent({ ...current, [entry.key]: new Date().toISOString() }));
    }
  };
  /** After `gone` leave the list, the entry that takes the open one's place. */
  const nextAfter = (gone: ReadonlyArray<InboxEntry>) => {
    if (!opened || !gone.some((entry) => entry.key === opened.key)) {
      return;
    }
    const keys = new Set(gone.map((entry) => entry.key));
    const at = items.indexOf(opened);
    const next =
      items.slice(at + 1).find((entry) => !keys.has(entry.key)) ??
      items
        .slice(0, at)
        .reverse()
        .find((entry) => !keys.has(entry.key));
    setOpenKey(next?.key ?? null);
    if (next) {
      nav.setFocus(next.key, "keyboard");
    }
  };

  const nav = useListNav({
    items,
    getId: (entry) => entry.key,
    subjectOf: (entry) => {
      const words = entryWords(entry);
      return { key: words.itemKey, label: words.title, icon: glyphOf(entry) };
    },
    noun: ["item", "items"],
    onOpen: (entry) => {
      if (opened?.key === entry.key && openKey !== null) {
        goTo(entry);
      } else {
        open(entry);
      }
    },
    // Space on the open row: on a phone, back to the list.
    onPeek: (entry) => (entry ? open(entry) : setPhoneOpen(false)),
    peekId: opened?.key ?? null,
  });

  const goTo = (entry: InboxEntry) => {
    if (entry.source === "task") {
      openTask(router, entry.task, {
        label: "Inbox",
        href: "/inbox",
        ids: items.flatMap((one) => (one.source === "task" ? [one.task.id] : [])),
      });
    } else if (entry.source === "mention" || entry.source === "clientAsk") {
      const message = entry.source === "mention" ? entry.mention : entry.ask;
      void router.navigate({
        to: "/channels/$channelId",
        params: { channelId: message.channel.id },
        search: { messageId: message.messageId, threadId: message.parentId ?? undefined },
      });
    } else {
      void router.navigate({ href: hrefOf(entry) });
    }
  };

  // ---- Done, snooze, unread ----

  // The focused row or the selection; with neither (a row was clicked), the item open beside.
  const targets = (): ReadonlyArray<InboxEntry> => {
    const chosen = nav.targets();
    return chosen.length > 0 ? chosen : opened ? [opened] : [];
  };
  const refreshAsks = () => {
    void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
    void queryClient.invalidateQueries({ queryKey: orpc.message.key() });
  };
  const convertAsk = useMutation({
    mutationFn: (messageId: string) => client.inbox.convertClientAsk({ messageId }),
    onSuccess: ({ id }) => {
      toast("Task created from client ask");
      void router.navigate({ to: "/tasks/$taskId", params: { taskId: id } });
    },
    onError: () => toast({ message: "Couldn't convert the client ask.", tone: "bad" }),
    onSettled: refreshAsks,
  });
  const [chosen] = targets();
  const chosenAsk = targets().length === 1 && chosen?.source === "clientAsk" ? chosen.ask : null;
  const done = (entries: ReadonlyArray<InboxEntry>) => {
    nextAfter(entries.filter(canMarkDone));
    const tasks = entries.flatMap((entry) =>
      entry.source === "task" && !entry.waiting ? [entry.task] : [],
    );
    if (tasks.length > 0) {
      actions.setStatus(tasks, "done");
    }
    const mentions = entries.flatMap((entry) => (entry.source === "mention" ? [entry] : []));
    for (const entry of mentions) {
      const { channel, parentId, messageId } = entry.mention;
      void client.channel
        .markRead({ id: channel.id, parentId: parentId ?? undefined, messageId })
        .then(
          () => {
            void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
            void queryClient.invalidateQueries({ queryKey: orpc.channel.key() });
            void queryClient.invalidateQueries({
              queryKey: orpc.message.list.key({ input: { channelId: channel.id } }),
            });
          },
          () => toast({ message: "Couldn't mark the conversation read.", tone: "bad" }),
        );
    }
    for (const entry of entries) {
      if (entry.source === "clientAsk") {
        void client.inbox
          .dismissClientAsk({ messageId: entry.ask.messageId })
          .then(
            () => toast("Client ask dismissed"),
            () => toast({ message: "Couldn't dismiss the client ask.", tone: "bad" }),
          )
          .finally(refreshAsks);
      } else if (entry.source === "clientRequest" && entry.request.canManage) {
        resolveRequest.mutate(entry.request.id);
      }
    }
    const briefs = entries.flatMap((entry) => (entry.source === "brief" ? [entry] : []));
    for (const entry of briefs) {
      queryClient.setQueryData<InboxData>(orpc.inbox.list.queryKey(), (data) =>
        data ? { ...data, briefs: data.briefs.filter((one) => one.id !== entry.brief.id) } : data,
      );
      void client.brief.done({ id: entry.brief.id }).then(
        () => toast(`Brief on ${entry.brief.lead.name} done`),
        () => {
          void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
          toast({ message: "Couldn't mark the brief done.", tone: "bad" });
        },
      );
    }
    // Mentions clear on the server too, but keep them gone here at once.
    const local = entries.filter(
      (entry) =>
        entry.source === "mention" ||
        entry.source === "invoice" ||
        entry.source === "deal" ||
        entry.source === "signature" ||
        entry.source === "approval" ||
        (entry.source === "task" && entry.waiting),
    );
    if (local.length > 0) {
      clearLocal(local, `${labelOf(local)} done`);
    }
  };

  const snooze = (entries: ReadonlyArray<InboxEntry>, anchor?: Element) => {
    if (entries.length === 0) {
      return;
    }
    const keys = entries.map((entry) => entry.key);
    const already = keys.every((key) => snoozed[key] && Date.parse(snoozed[key]) > now);
    if (already) {
      inboxSnoozed.set((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key))),
      );
      toast(`${labelOf(entries)} back in the Inbox`);
      return;
    }
    openPicker({
      anchor: anchor ??
        document.getElementById(nav.rowProps(entries[0]).id) ?? {
          x: window.innerWidth / 3,
          y: 200,
        },
      title: "Snooze until",
      options: SNOOZE.map((one) => ({
        value: one.value,
        label: one.label,
        hint: one.hint,
        icon: <Glyph name="clock" size={14} />,
      })),
      onSelect: (choice) => {
        nextAfter(entries);
        const until = snoozeUntil(choice).toISOString();
        inboxSnoozed.set((current) =>
          keepRecent({ ...current, ...Object.fromEntries(keys.map((key) => [key, until])) }),
        );
        toast({
          message: `${labelOf(entries)} snoozed until ${SNOOZE.find((one) => one.value === choice)?.label.toLowerCase()}`,
          undo: () =>
            inboxSnoozed.set((current) =>
              Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key))),
            ),
        });
      },
    });
  };

  const toggleUnread = (entries: ReadonlyArray<InboxEntry>) => {
    const keys = entries.map((entry) => entry.key);
    const anyUnread = keys.some((key) => !read[key]);
    inboxRead.set((current) => {
      if (anyUnread) {
        const when = new Date().toISOString();
        return keepRecent({ ...current, ...Object.fromEntries(keys.map((key) => [key, when])) });
      }
      return Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key)));
    });
  };

  const taskTargets = (): Array<TaskLike> =>
    targets().flatMap((entry) => (entry.source === "task" ? [entry.task] : []));
  const focusedIsTask = targets().length > 0 && targets().every(isTaskEntry);
  useTaskKeys({
    actions,
    targets: taskTargets,
    enabled: focusedIsTask,
    prefix: "inbox-task",
  });

  const approval = opened?.source === "approval" ? opened.approval : null;
  const mayDecide = can(me, "approval.decide");
  const decide = (decision: "approved" | "rejected", note?: string) => {
    if (!approval) {
      return;
    }
    queryClient.setQueryData<InboxData>(orpc.inbox.list.queryKey(), (data) =>
      data ? { ...data, approvals: data.approvals.filter((one) => one.id !== approval.id) } : data,
    );
    client.approval.decide({ id: approval.id, decision, note }).then(
      () => {
        toast(
          decision === "approved" ? `Approved “${approval.title}”` : `Declined “${approval.title}”`,
        );
        void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
      },
      () => {
        void queryClient.invalidateQueries({ queryKey: orpc.inbox.key() });
        toast({ message: "Couldn't record your decision. It's back in the Inbox.", tone: "bad" });
      },
    );
  };
  const [declining, setDeclining] = useState(false);

  useKeys([
    {
      id: "inbox.done",
      keys: "e",
      title: "Done",
      group: "Inbox",
      scope: "list",
      subject: true,
      icon: <Status status="done" label="" />,
      enabled: targets().some(canMarkDone),
      run: () => done(targets()),
    },
    {
      id: "inbox.snooze",
      keys: "h",
      title: "Snooze until…",
      group: "Inbox",
      scope: "list",
      subject: true,
      icon: <Glyph name="clock" size={14} />,
      enabled: targets().length > 0,
      run: () => snooze(targets()),
    },
    {
      id: "inbox.unread",
      keys: "u",
      title: "Mark read or unread",
      group: "Inbox",
      scope: "list",
      subject: true,
      icon: <Glyph name="inbox" size={14} />,
      enabled: targets().length > 0,
      run: () => toggleUnread(targets()),
    },
    {
      id: "inbox.approve",
      keys: "a",
      title: "Approve",
      group: "Inbox",
      scope: "list",
      subject: true,
      icon: <Glyph name="check" size={14} />,
      enabled: Boolean(approval && mayDecide && nav.focused?.source !== "task"),
      run: () => decide("approved"),
    },
    {
      id: "inbox.decline",
      keys: "shift+d",
      title: "Decline with a note",
      group: "Inbox",
      scope: "list",
      subject: true,
      icon: <Glyph name="x" size={14} />,
      enabled: Boolean(approval && mayDecide),
      run: () => setDeclining(true),
    },
    {
      id: "inbox.convert-ask",
      keys: "c",
      title: "Convert client ask to task",
      group: "Inbox",
      scope: "list",
      subject: true,
      icon: <Glyph name="plus" size={14} />,
      enabled: Boolean(chosenAsk?.canConvert),
      run: () => {
        if (chosenAsk && !convertAsk.isPending) {
          convertAsk.mutate(chosenAsk.messageId);
        }
      },
    },
    {
      id: "inbox.new",
      keys: "c",
      title: "New task for yourself",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: !chosenAsk?.canConvert,
      run: () => quickAdd.current?.focus(),
    },
    {
      id: "inbox.open-page",
      title: "Open its page",
      group: "Inbox",
      subject: true,
      icon: <Glyph name="chevronRight" size={14} />,
      enabled: Boolean(opened),
      run: () => opened && goTo(opened),
    },
  ]);
  // On a phone the open item covers the list: Esc (or Back) shows the list again.
  useEscape(phoneOpen ? () => setPhoneOpen(false) : undefined, ESC.selection - 1);

  const menuFor = (entry: InboxEntry): Array<MenuEntry> => {
    const these = nav.selection.has(entry.key) ? nav.selected : [entry];
    const tasks = these.flatMap((one) => (one.source === "task" ? [one.task] : []));
    return [
      { kind: "label", id: "l", label: labelOf(these) },
      {
        id: "open",
        label: "Open its page",
        icon: <Glyph name="chevronRight" size={14} />,
        keys: "enter",
        onSelect: () => goTo(entry),
      },
      { kind: "separator", id: "s0" },
      ...(these.some(canMarkDone)
        ? [
            {
              id: "done",
              label: these.every((one) => one.source === "clientAsk")
                ? "Dismiss"
                : these.every((one) => one.source === "clientRequest")
                  ? "Mark resolved"
                  : "Done",
              icon: <Status status="done" label="" />,
              keys: "e",
              onSelect: () => done(these),
            } satisfies MenuEntry,
          ]
        : []),
      ...(entry.source === "clientAsk" && entry.ask.canConvert && these.length === 1
        ? [
            {
              id: "convert-ask",
              label: "Convert to task",
              icon: <Glyph name="plus" size={14} />,
              keys: "c",
              onSelect: () => convertAsk.mutate(entry.ask.messageId),
            } satisfies MenuEntry,
          ]
        : []),
      {
        id: "snooze",
        label: "Snooze until…",
        icon: <Glyph name="clock" size={14} />,
        keys: "h",
        onSelect: () => snooze(these),
      },
      {
        id: "unread",
        label: these.some((one) => !read[one.key]) ? "Mark read" : "Mark unread",
        icon: <Glyph name="inbox" size={14} />,
        keys: "u",
        onSelect: () => toggleUnread(these),
      },
      ...(tasks.length === these.length
        ? ([
            { kind: "separator", id: "s1" },
            {
              id: "status",
              label: "Change status…",
              icon: <Status status="doing" label="" />,
              keys: "s",
              onSelect: () => actions.pickStatus(tasks),
            },
            {
              id: "due",
              label: "Due on…",
              icon: <Glyph name="clock" size={14} />,
              keys: "d",
              onSelect: () => actions.pickDue(tasks),
            },
          ] satisfies Array<MenuEntry>)
        : []),
    ];
  };

  // ---- Capsules ----
  const liveNeeds = needs.filter(live);
  const liveAll = [...liveNeeds, ...waiting.filter(live)];
  const kinds = INBOX_KINDS.filter((kind) => liveAll.some((entry) => entry.kind === kind));
  const capsules: Array<CapsuleItem<View>> = [
    { value: "all", label: "All", count: liveNeeds.length },
    ...kinds.map((kind) => ({
      value: kind,
      label: KIND_WORDS[kind],
      count: liveAll.filter((entry) => entry.kind === kind).length,
    })),
    ...(snoozedNow.length > 0 || view === "snoozed"
      ? [{ value: "snoozed" as const, label: "Snoozed", count: snoozedNow.length }]
      : []),
  ];
  const setView = (next: View) => {
    nav.clearSelection();
    void navigate({ search: { view: next === "all" ? undefined : next }, replace: true });
  };

  const at = opened ? items.indexOf(opened) : -1;
  const step = (delta: number) => {
    const next = items[at + delta];
    if (next) {
      nav.setFocus(next.key, "keyboard");
      open(next);
    }
  };

  return (
    <>
      <PageHeader
        thread={
          <Thread
            steps={[
              { label: "Inbox", icon: <Glyph name="inbox" />, href: "/inbox", current: !opened },
              ...(opened
                ? [{ label: entryWords(opened).title, icon: glyphOf(opened), current: true }]
                : []),
            ]}
          />
        }
        actions={
          <Button tone="primary" icon="plus" keys="c" onClick={() => quickAdd.current?.focus()}>
            New task
          </Button>
        }
      >
        {opened && at >= 0 && (
          <span className="flex items-center gap-1.5 text-sm whitespace-nowrap text-muted max-md:hidden">
            {at + 1} of {items.length}
            <IconButton
              icon="arrowUp"
              label="Previous"
              keys="k"
              disabled={at <= 0}
              onClick={() => step(-1)}
            />
            <IconButton
              icon="arrowDown"
              label="Next"
              keys="j"
              disabled={at >= items.length - 1}
              onClick={() => step(1)}
            />
          </span>
        )}
      </PageHeader>

      <div className="flex h-full min-h-0">
        <section
          aria-label="Inbox list"
          className={`flex w-[420px] flex-none flex-col border-r border-line max-lg:w-[360px] max-md:w-full max-md:border-r-0 ${phoneOpen ? "max-md:hidden" : ""}`}
        >
          <div className="flex flex-none flex-col gap-2 px-3 pt-1 pb-2">
            <div className="overflow-x-auto [scrollbar-width:none]">
              <Capsules label="Kinds" value={view} onChange={setView} items={capsules} />
            </div>
            <QuickAdd ref={quickAdd} placeholder="Add a task for yourself…" />
          </div>
          <div className="min-h-0 flex-1 overflow-auto pb-28">
            {inbox.isPending ? (
              <InboxSkeleton />
            ) : inbox.isError ? (
              <EmptyState next={<Button onClick={() => void inbox.refetch()}>Try again</Button>}>
                Couldn’t load the Inbox.
              </EmptyState>
            ) : (
              <List label="Inbox" {...nav.listProps}>
                {drawn.map((section) => (
                  <div key={section.id} className="mb-3">
                    <h3 className="m-0 flex items-baseline gap-2 px-[22px] pt-3 pb-1 text-sm font-semibold text-ink">
                      {section.label}
                      <span className="font-normal text-faint tabular-nums">
                        {section.entries.length}
                      </span>
                    </h3>
                    {section.entries.length === 0 && (
                      <p className="m-0 px-[22px] py-2 text-sm text-muted">
                        {section.id === "needs"
                          ? view === "all"
                            ? "Nothing needs you. Add a task above, or look at My work."
                            : `Nothing to ${kindWord(view)} here.`
                          : section.id === "waiting"
                            ? "Nothing you handed on is waiting."
                            : "Nothing snoozed."}
                      </p>
                    )}
                    {section.rows.map((entry) => {
                      const words = entryWords(entry);
                      const props = nav.rowProps(entry);
                      return (
                        <InboxRow
                          key={entry.key}
                          {...props}
                          data-task-id={entry.source === "task" ? entry.task.id : undefined}
                          data-open={entry.key === openKey ? true : undefined}
                          onClick={(event) => {
                            props.onClick(event);
                          }}
                          onContextMenu={contextMenu(() => menuFor(entry))}
                          glyph={glyphOf(entry)}
                          itemKey={words.itemKey}
                          title={words.title}
                          age={words.age}
                          unread={!read[entry.key]}
                          verb={words.verb}
                          reason={words.reason}
                        />
                      );
                    })}
                    {section.rows.length < section.entries.length && (
                      <button
                        type="button"
                        className="mx-[22px] mt-1 cursor-pointer rounded-full border-0 bg-transparent px-0 py-1 font-[inherit] text-sm text-muted hover:text-ink"
                        onClick={() => setShowAll((current) => new Set([...current, section.id]))}
                      >
                        Show {section.entries.length - section.rows.length} more
                      </button>
                    )}
                  </div>
                ))}
              </List>
            )}
          </div>
        </section>

        <section
          aria-label="Open item"
          className={`min-w-0 flex-1 ${phoneOpen ? "" : "max-md:hidden"}`}
        >
          {phoneOpen && (
            <div className="hidden px-3 pt-1 max-md:block">
              <Button tone="quiet" icon="chevronDown" onClick={() => setPhoneOpen(false)}>
                Inbox
              </Button>
            </div>
          )}
          {opened ? (
            <OpenItem
              key={opened.key}
              entry={opened}
              onDone={() => done([opened])}
              onSnooze={(anchor) => snooze([opened], anchor)}
              onOpenPage={() => goTo(opened)}
              onConvert={
                opened.source === "clientAsk" && opened.ask.canConvert
                  ? () => convertAsk.mutate(opened.ask.messageId)
                  : undefined
              }
              converting={convertAsk.isPending}
              mayDecide={mayDecide}
              onDecide={decide}
              declining={declining}
              setDeclining={setDeclining}
            />
          ) : (
            inbox.data && (
              <div className="px-10 py-16 max-md:px-4">
                <EmptyState
                  next={
                    <Link to="/my-work" className="text-ink">
                      Open My work
                    </Link>
                  }
                >
                  {liveNeeds.length === 0 ? "Nothing needs you." : "Pick something on the left."}
                </EmptyState>
              </div>
            )
          )}
        </section>
      </div>

      <Dock
        items={[
          { keys: ["j", "k"], label: "next", ids: ["list.next", "list.previous"] },
          { keys: "e", label: "done", ids: ["inbox.done"] },
          { keys: "h", label: "snooze", ids: ["inbox.snooze"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}

function InboxSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-5 px-[22px] pt-4">
      {[64, 48, 72, 56].map((width) => (
        <div key={width} className="flex flex-col gap-2">
          <span className="h-3 rounded-full bg-tint" style={{ width: `${width}%` }} />
          <span className="h-2.5 w-4/5 rounded-full bg-hover" />
        </div>
      ))}
    </div>
  );
}

// ---- The open item -------------------------------------------------------------------------------

/** The decision on top of the item: the verb, why, and the buttons that settle it. */
function Decision({ entry, children }: { entry: InboxEntry; children?: ReactNode }) {
  const words = entryWords(entry);
  return (
    <div className="mx-auto flex max-w-[720px] flex-wrap items-center gap-x-3 gap-y-2 px-8 pt-6 max-md:px-4">
      <span className="inline-flex h-6 items-center rounded-full bg-ink px-2.5 text-xs font-semibold text-on-ink">
        {words.verb}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm text-muted">{words.reason}</span>
      {children}
    </div>
  );
}

function OpenItem({
  entry,
  onDone,
  onSnooze,
  onOpenPage,
  onConvert,
  converting,
  mayDecide,
  onDecide,
  declining,
  setDeclining,
}: {
  entry: InboxEntry;
  onDone: () => void;
  onSnooze: (anchor: Element) => void;
  onOpenPage: () => void;
  onConvert?: () => void;
  converting: boolean;
  mayDecide: boolean;
  onDecide: (decision: "approved" | "rejected", note?: string) => void;
  declining: boolean;
  setDeclining: (on: boolean) => void;
}) {
  const settle = (
    <>
      {entry.source !== "clientRequest" && (
        <Button icon="check" keys="e" onClick={onDone}>
          {entry.source === "clientAsk" ? "Dismiss" : "Done"}
        </Button>
      )}
      <Button tone="quiet" icon="clock" keys="h" onClick={(event) => onSnooze(event.currentTarget)}>
        Snooze
      </Button>
    </>
  );

  if (entry.source === "task") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Decision entry={entry}>
          {!entry.waiting && settle}
          <Button tone="quiet" icon="chevronRight" keys="enter" onClick={onOpenPage}>
            Open
          </Button>
        </Decision>
        <div className="min-h-0 flex-1">
          <TaskView taskId={entry.task.id} />
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto pb-28">
      <Decision entry={entry}>
        {onConvert && (
          <Button icon="plus" keys="c" onClick={onConvert} disabled={converting}>
            Convert to task
          </Button>
        )}
        {entry.source !== "approval" && settle}
      </Decision>
      <article className="mx-auto max-w-[720px] px-8 pt-4 max-md:px-4">
        <ItemBody
          entry={entry}
          onOpenPage={onOpenPage}
          mayDecide={mayDecide}
          onDecide={onDecide}
          declining={declining}
          setDeclining={setDeclining}
        />
      </article>
    </div>
  );
}

function Title({ children }: { children: ReactNode }) {
  return (
    <h1 className="mt-0 mb-2 text-xl leading-[1.25] font-semibold tracking-[-0.02em]">
      {children}
    </h1>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return (
    <div className="my-5 max-w-[460px] [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:p-0 [&_.bw-rail]:shadow-none">
      <Rail label="Details">{children}</Rail>
    </div>
  );
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function ItemBody({
  entry,
  onOpenPage,
  mayDecide,
  onDecide,
  declining,
  setDeclining,
}: {
  entry: Exclude<InboxEntry, { source: "task" }>;
  onOpenPage: () => void;
  mayDecide: boolean;
  onDecide: (decision: "approved" | "rejected", note?: string) => void;
  declining: boolean;
  setDeclining: (on: boolean) => void;
}) {
  const [note, setNote] = useState("");
  const openButton = (label: string) => (
    <Button icon="chevronRight" keys="enter" onClick={onOpenPage}>
      {label}
    </Button>
  );
  switch (entry.source) {
    case "approval": {
      const { approval } = entry;
      return (
        <>
          <Title>{approval.title}</Title>
          {approval.details && (
            <p className="mt-0 mb-4 text-md leading-[1.55] whitespace-pre-line text-muted">
              {approval.details}
            </p>
          )}
          {mayDecide ? (
            declining ? (
              <form
                className="flex max-w-[560px] flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  onDecide("rejected", note.trim() || undefined);
                  setDeclining(false);
                }}
              >
                <textarea
                  autoFocus
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      setDeclining(false);
                    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="What should change? They see this note."
                  rows={3}
                  className="bw-field resize-y"
                />
                <div className="flex gap-2">
                  <Button tone="danger" submit keys="mod+enter">
                    Decline
                  </Button>
                  <Button tone="quiet" keys="escape" onClick={() => setDeclining(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button tone="primary" icon="check" keys="a" onClick={() => onDecide("approved")}>
                  Approve
                </Button>
                <Button keys="shift+d" onClick={() => setDeclining(true)}>
                  Decline with a note
                </Button>
                {openButton("Open the production")}
              </div>
            )
          ) : (
            <p className="text-sm text-muted">You can’t decide approvals with your roles.</p>
          )}
          <Facts>
            <PropRow label="Asked by">
              <Avatar name={approval.requestedBy.name} size="sm" title={false} />{" "}
              {approval.requestedBy.name}
            </PropRow>
            {approval.project && <PropRow label="Production">{approval.project.name}</PropRow>}
            {approval.asset && <PropRow label="File">{approval.asset.name}</PropRow>}
            {approval.linkUrl && (
              <PropRow label="Link">
                <a
                  href={approval.linkUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-ink"
                >
                  {approval.linkUrl}
                </a>
              </PropRow>
            )}
            <PropRow label="Asked">{DAY.format(approval.createdAt)}</PropRow>
          </Facts>
        </>
      );
    }
    case "signature": {
      const { document } = entry;
      return (
        <>
          <Title>{document.title}</Title>
          <p className="mt-0 mb-4 text-md text-muted">
            {document.signers.signed} of {document.signers.total} have signed. Yours is the agency’s
            signature.
          </p>
          <div className="flex gap-2">{openButton("Open to sign")}</div>
          <Facts>
            {document.company && <PropRow label="Client">{document.company.name}</PropRow>}
            {document.project && <PropRow label="Project">{document.project.name}</PropRow>}
            {document.deal && <PropRow label="Deal">{document.deal.title}</PropRow>}
            {document.sentAt && <PropRow label="Sent">{DAY.format(document.sentAt)}</PropRow>}
            {document.expiresOn && (
              <PropRow label="Expires">{dueDay(document.expiresOn).label}</PropRow>
            )}
          </Facts>
        </>
      );
    }
    case "clientAsk": {
      const { ask } = entry;
      return (
        <>
          <Title>{ask.channel.name} · Client channel</Title>
          <blockquote className="my-4 rounded-[14px] bg-glass-hover px-4 py-3 text-md leading-[1.55] whitespace-pre-wrap text-ink shadow-[inset_0_0_0_1px_var(--color-line)]">
            <span className="mb-1.5 flex items-center gap-2 text-sm text-muted">
              <Avatar name={ask.author.name} size="sm" title={false} />
              {ask.author.name}
            </span>
            {ask.excerpt || "Client attachment"}
          </blockquote>
          {openButton("Open source message")}
        </>
      );
    }
    case "clientRequest":
      return <StaffClientRequest request={entry.request} />;
    case "mention": {
      const { mention } = entry;
      return (
        <>
          <Title>
            {mention.author.name} mentioned you in {channelTitle(mention.channel)}
          </Title>
          <blockquote className="my-4 rounded-[14px] bg-glass-hover px-4 py-3 text-md leading-[1.55] text-ink shadow-[inset_0_0_0_1px_var(--color-line)]">
            <span className="mb-1.5 flex items-center gap-2 text-sm text-muted">
              <Avatar name={mention.author.name} size="sm" title={false} />
              {mention.author.name}
            </span>
            {mention.excerpt}
          </blockquote>
          <div className="flex gap-2">
            {openButton(mention.parentId ? "Reply in thread" : "Reply in the channel")}
          </div>
        </>
      );
    }
    case "invoice": {
      const { invoice } = entry;
      const due = dueDay(invoice.dueOn);
      return (
        <>
          <Title>
            {invoiceKey(invoice.number)} · {invoice.company.name}
          </Title>
          <div className="my-5">
            <BigFigure
              value={money(invoice.dueMinor, invoice.currency)}
              label={`still owed of ${money(invoice.totalMinor, invoice.currency)}${due.label ? `, ${due.label}` : ""}`}
              tone={invoice.overdue ? "bad" : undefined}
            />
          </div>
          <div className="flex gap-2">{openButton("Open the invoice")}</div>
          <Facts>
            <PropRow label="Client">{invoice.company.name}</PropRow>
            {invoice.project && <PropRow label="Project">{invoice.project.name}</PropRow>}
            {invoice.issuedOn && (
              <PropRow label="Issued">
                {DAY.format(new Date(`${invoice.issuedOn}T12:00:00`))}
              </PropRow>
            )}
            {invoice.dueOn && (
              <PropRow label="Due">{DAY.format(new Date(`${invoice.dueOn}T12:00:00`))}</PropRow>
            )}
          </Facts>
        </>
      );
    }
    case "deal": {
      const { deal } = entry;
      return (
        <>
          <Title>{deal.title}</Title>
          <p className="mt-0 mb-4 text-md text-muted">
            {deal.company.name} was expected to decide by{" "}
            {deal.expectedCloseOn
              ? DAY.format(new Date(`${deal.expectedCloseOn}T12:00:00`))
              : "now"}
            .
          </p>
          <div className="flex gap-2">{openButton("Open the deal")}</div>
          <Facts>
            <PropRow label="Value">
              {money(deal.valueMinor, deal.currency, { whole: true })}
            </PropRow>
            <PropRow label="Stage">{deal.stage.name}</PropRow>
            <PropRow label="Owner">{deal.owner.name}</PropRow>
          </Facts>
        </>
      );
    }
    case "brief": {
      const { brief } = entry;
      return (
        <>
          <Title>Brief on {brief.lead.name}</Title>
          <p className="mt-0 mb-3 flex items-center gap-2 text-sm text-muted">
            {brief.byAgent ? (
              <AgentChip name={brief.byAgent} />
            ) : (
              <Avatar name={brief.writtenBy.name} size="sm" />
            )}
            {brief.byAgent ? `for ${brief.forMember.name}` : brief.writtenBy.name}
          </p>
          <p className="mt-0 mb-4 text-md font-medium">{brief.summary}</p>
          <div className="mb-4 text-base leading-[1.6] whitespace-pre-line text-ink">
            {brief.body}
          </div>
          <div className="flex gap-2">{openButton("Open the lead")}</div>
        </>
      );
    }
  }
}
