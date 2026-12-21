// My work (docs/ux/README.md section 9; canvas frame 07): every task on me, grouped by status
// (Doing, In review, To do, Backlog) and ordered by priority then due day. Tabs: Open, Reviewing
// (tasks waiting on my review) and Done (closed in the last 30 days). Display options regroup by
// project or client; filters live in the URL.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { z } from "zod";

import { QuickAdd } from "#/components/work/quick-add.tsx";
import type { QuickAddHandle } from "#/components/work/quick-add.tsx";
import {
  byPriorityThenDue,
  ListSkeleton,
  openTask,
  TaskPeek,
  TaskRow,
} from "#/components/work/task-list.tsx";
import type { ListTask } from "#/components/work/task-list.tsx";
import { deviceValue } from "#/lib/device.ts";
import { daysFromToday, dueDay, taskKey } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import { useTaskActions, useTaskKeys } from "#/lib/task-actions.tsx";
import { isClosed, statusWords } from "#/lib/tasks.ts";
import type { TaskStatus } from "#/lib/tasks.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules, FilterChips, useUrlFilters } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { GroupHeader, List } from "#/ui/list.tsx";
import { openMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { BulkBar, Dock, PageHeader } from "#/ui/pane.tsx";
import { priorityOptions } from "#/ui/pickers.tsx";
import { Status } from "#/ui/status.tsx";
import { Thread } from "#/ui/thread.tsx";

const TABS = ["open", "reviewing", "done"] as const;
type Tab = (typeof TABS)[number];

export const Route = createFileRoute("/_app/my-work")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ filter: z.string().optional(), tab: z.enum(TABS).optional() }),
  loader: ({ context }) => context.queryClient.prefetchQuery(orpc.myWork.list.queryOptions()),
  head: () => ({ meta: [{ title: "My work · Basewyse" }] }),
  component: MyWorkPage,
});

type Grouping = "status" | "project" | "client";
const grouping = deviceValue<Grouping>(
  "myWork.group",
  z.enum(["status", "project", "client"]),
  "status",
);

const STATUS_ORDER: ReadonlyArray<TaskStatus> = [
  "doing",
  "in_review",
  "to_do",
  "backlog",
  "done",
  "wont_do",
];

interface Group {
  id: string;
  /** Where it sorts: by status order, else by name. */
  order: number;
  label: string;
  icon: React.ReactNode;
  tasks: Array<ListTask>;
}

const FILTERS: ReadonlyArray<FilterField> = [
  {
    id: "priority",
    label: "Priority",
    values: priorityOptions
      .filter((option) => option.value !== "none")
      .map((option) => ({ value: option.value, label: option.label, icon: option.icon })),
  },
  {
    id: "due",
    label: "Due",
    values: [
      { value: "late", label: "late" },
      { value: "soon", label: "within two days" },
      { value: "week", label: "this week" },
      { value: "none", label: "not set" },
    ],
  },
];

function passes(task: ListTask, filters: ReadonlyArray<{ field: string; value: string }>) {
  return filters.every((filter) => {
    if (filter.field === "priority") {
      return task.priority === filter.value;
    }
    if (filter.field === "project") {
      return (task.project?.id ?? "none") === filter.value;
    }
    if (filter.field === "due") {
      if (filter.value === "none") {
        return !task.dueOn;
      }
      if (!task.dueOn) {
        return false;
      }
      if (filter.value === "week") {
        const days = daysFromToday(task.dueOn);
        const left = 7 - ((new Date().getDay() + 6) % 7);
        return days < left;
      }
      return dueDay(task.dueOn, { closed: isClosed(task.status) }).tone === filter.value;
    }
    return true;
  });
}

function MyWorkPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/my-work" });
  const search = Route.useSearch();
  const tab: Tab = search.tab ?? "open";
  const { filters, clear } = useUrlFilters();
  const group = grouping.use();
  const actions = useTaskActions();
  const quickAdd = useRef<QuickAddHandle>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [peekId, setPeekId] = useState<string | null>(null);

  const open = useQuery(orpc.myWork.list.queryOptions());
  const inbox = useQuery({ ...orpc.inbox.list.queryOptions(), enabled: tab === "reviewing" });
  const done = useQuery({ ...orpc.myWork.done.queryOptions(), enabled: tab === "done" });
  const source = tab === "open" ? open : tab === "reviewing" ? inbox : done;

  // Each task's client, from My work's groups (the other tabs' tasks come without it).
  const clientOf = new Map<string, { id: string; name: string }>();
  for (const one of open.data?.groups ?? []) {
    if (one.project?.company) {
      clientOf.set(one.project.id, one.project.company);
    }
  }
  const all: Array<ListTask> =
    tab === "open"
      ? (open.data?.groups.flatMap((one) => one.tasks) ?? []).filter(
          (task) => !isClosed(task.status),
        )
      : tab === "reviewing"
        ? (inbox.data?.reviews ?? []).filter((task) => task.status === "in_review")
        : (done.data ?? []).filter((task) => isClosed(task.status));
  const shown = all.filter((task) => passes(task, filters)).sort(byPriorityThenDue);

  const groups: Array<Group> = [];
  const put = (id: string, label: string, icon: React.ReactNode, task: ListTask, order = 0) => {
    let found = groups.find((one) => one.id === id);
    if (!found) {
      found = { id, order, label, icon, tasks: [] };
      groups.push(found);
    }
    found.tasks.push(task);
  };
  for (const task of shown) {
    if (group === "status") {
      put(
        task.status,
        statusWords[task.status],
        <Status status={task.status} label="" />,
        task,
        STATUS_ORDER.indexOf(task.status),
      );
    } else if (group === "project") {
      put(
        task.project?.id ?? "none",
        task.project?.name ?? "Not on a project",
        <Glyph name="project" size={14} />,
        task,
      );
    } else {
      const company = task.project ? clientOf.get(task.project.id) : undefined;
      put(
        company?.id ?? "none",
        company?.name ?? "No client",
        <Glyph name="client" size={14} />,
        task,
      );
    }
  }
  if (group === "status") {
    groups.sort((a, b) => a.order - b.order);
  } else {
    groups.sort((a, b) =>
      a.id === "none" ? 1 : b.id === "none" ? -1 : a.label.localeCompare(b.label),
    );
  }
  const visible = groups.flatMap((one) => (collapsed.has(one.id) ? [] : one.tasks));

  const href = router.state.location.href;
  const trail = () => ({
    label: "My work",
    href,
    ids: visible.map((task) => task.id),
  });
  const nav = useListNav({
    items: visible,
    getId: (task) => task.id,
    subjectOf: (task) => ({
      key: taskKey(task.number),
      label: task.title,
      icon: <Status status={task.status} label="" />,
    }),
    noun: ["task", "tasks"],
    onOpen: (task) => openTask(router, task, trail()),
    onPeek: (task) => setPeekId(task?.id ?? null),
    peekId,
  });
  useTaskKeys({ actions, targets: nav.targets, prefix: "my-work" });

  const setTab = (next: Tab) => {
    setPeekId(null);
    nav.clearSelection();
    void navigate({ search: (prev) => ({ ...prev, tab: next === "open" ? undefined : next }) });
  };
  const displayEntries = (): Array<MenuEntry> => [
    { kind: "label", id: "group", label: "Group by" },
    ...(["status", "project", "client"] as const).map((value) => ({
      id: value,
      label: value === "status" ? "Status" : value === "project" ? "Project" : "Client",
      icon: <Glyph name={value === "status" ? "task" : value} size={14} />,
      checked: group === value,
      onSelect: () => grouping.set(value),
    })),
  ];
  const display = useRef<HTMLButtonElement>(null);
  const openDisplay = () =>
    display.current &&
    void openMenu({ anchor: display.current, entries: displayEntries(), label: "Display" });

  const newTask = () => {
    if (tab !== "open") {
      setTab("open");
    }
    requestAnimationFrame(() => quickAdd.current?.focus());
  };
  useKeys([
    {
      id: "my-work.new",
      keys: "c",
      title: "New task",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      run: newTask,
    },
    {
      id: "my-work.display",
      keys: "shift+v",
      title: "Display options",
      group: "View",
      icon: <Glyph name="filter" size={14} />,
      run: openDisplay,
    },
    ...TABS.map((value, index) => ({
      id: `my-work.tab-${value}`,
      title: `Show ${value === "open" ? "open tasks" : value === "reviewing" ? "tasks to review" : "done tasks"}`,
      group: "View",
      keys: `alt+${index + 1}`,
      run: () => setTab(value),
    })),
  ]);

  const projectFilter: FilterField = {
    id: "project",
    label: "Project",
    values: [
      ...new Map(
        all.flatMap((task) =>
          task.project ? [[task.project.id, task.project.name] as const] : [],
        ),
      ),
    ].map(([value, label]) => ({ value, label, icon: <Glyph name="project" size={14} /> })),
  };

  const counts = {
    open: open.data?.groups.reduce(
      (sum, one) => sum + one.tasks.filter((task) => !isClosed(task.status)).length,
      0,
    ),
    reviewing: inbox.data?.reviews.length,
  };
  const menuExtra = (task: ListTask): Array<MenuEntry> => [
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: "enter",
      onSelect: () => openTask(router, task, trail()),
    },
    {
      id: "peek",
      label: "Peek",
      icon: <Glyph name="search" size={14} />,
      keys: "space",
      onSelect: () => setPeekId(task.id),
    },
  ];

  return (
    <>
      <PageHeader
        thread={
          <Thread steps={[{ label: "My work", icon: <Glyph name="myWork" />, current: true }]} />
        }
        views={
          <Capsules
            label="Tasks"
            value={tab}
            onChange={setTab}
            items={[
              { value: "open", label: "Open", count: counts.open },
              { value: "reviewing", label: "Reviewing", count: counts.reviewing },
              { value: "done", label: "Done" },
            ]}
          />
        }
        actions={
          <Button tone="primary" icon="plus" keys="c" onClick={newTask}>
            New task
          </Button>
        }
      >
        <button
          ref={display}
          type="button"
          onClick={openDisplay}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 font-[inherit] text-sm whitespace-nowrap text-muted hover:text-ink max-md:hidden"
        >
          Group: {group} · Order: priority <Keys combo="shift+v" />
        </button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2 px-[22px] pt-1 pb-2">
        <FilterChips fields={[...FILTERS, projectFilter]} />
      </div>

      {tab === "open" && (
        <div className="px-3 pb-1">
          <QuickAdd ref={quickAdd} placeholder="Add a task for yourself…" />
        </div>
      )}

      {source.isPending ? (
        <ListSkeleton />
      ) : source.isError ? (
        <EmptyState next={<Button onClick={() => void source.refetch()}>Try again</Button>}>
          Couldn’t load your tasks.
        </EmptyState>
      ) : shown.length === 0 ? (
        filters.length > 0 ? (
          <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
            No task matches {filters.length === 1 ? "this filter" : "these filters"}.
          </EmptyState>
        ) : tab === "open" ? (
          <EmptyState>Nothing is on you. Add a task above, or claim one from a project.</EmptyState>
        ) : tab === "reviewing" ? (
          <EmptyState>Nothing waits for your review.</EmptyState>
        ) : (
          <EmptyState>Nothing closed in the last 30 days.</EmptyState>
        )
      ) : (
        <List label="My work" {...nav.listProps} className="pb-28">
          {groups.map((one) => (
            <div key={one.id}>
              <GroupHeader
                icon={one.icon}
                label={one.label}
                count={one.tasks.length}
                collapsed={collapsed.has(one.id)}
                onToggle={() =>
                  setCollapsed((current) => {
                    const next = new Set(current);
                    if (!next.delete(one.id)) {
                      next.add(one.id);
                    }
                    return next;
                  })
                }
              />
              {!collapsed.has(one.id) &&
                one.tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    rowProps={nav.rowProps(task)}
                    actions={actions}
                    targets={() => (nav.selection.has(task.id) ? nav.selected : [task])}
                    menuExtra={menuExtra(task)}
                    meta={
                      group === "project"
                        ? ((task.project && clientOf.get(task.project.id)?.name) ?? "")
                        : task.project
                          ? [clientOf.get(task.project.id)?.name, task.project.name]
                              .filter(Boolean)
                              .join(" · ")
                          : ""
                    }
                  />
                ))}
            </div>
          ))}
        </List>
      )}

      {peekId && (
        <TaskPeek
          taskId={peekId}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openTask(router, { id: peekId }, trail())}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["task", "tasks"]}
        onClear={nav.clearSelection}
        actions={[
          { label: "Status", keys: "s", onClick: () => actions.pickStatus(nav.selected) },
          { label: "Priority", keys: "p", onClick: () => actions.pickPriority(nav.selected) },
          { label: "Due", keys: "d", onClick: () => actions.pickDue(nav.selected) },
          { label: "Done", keys: "e", onClick: () => actions.setStatus(nav.selected, "done") },
          {
            label: "Won't do",
            keys: "shift+e",
            danger: true,
            onClick: () => actions.setStatus(nav.selected, "wont_do"),
          },
        ]}
      />
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "e", label: "done", ids: ["my-work.done"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}
