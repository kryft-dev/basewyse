// Every change to a task, in one place, for every page that shows tasks (Inbox, My work, This
// week, the task page, a project's list). Each change applies at once to every cached list that
// holds the task, goes to the server in the background, rolls back with a toast if the server
// says no, and offers Undo for closing changes (docs/ux/README.md principle 7).
//
// Pages use `useTaskActions()` for the pickers and changes, `taskMenu()` for the right-click menu
// and `useTaskKeys()` for S P A D I E (and Shift+E) on whatever the page's keys act on.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { Anchor } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { openPicker } from "#/ui/menu.tsx";
import type { MenuEntry, PickerOption } from "#/ui/menu.tsx";
import { Avatar } from "#/ui/people.tsx";
import { priorityOptions, statusOptions } from "#/ui/pickers.tsx";
import { Priority, priorityLabel, Status } from "#/ui/status.tsx";
import { toast } from "#/ui/toast.tsx";

import { daysFromToday, parseDay, taskKey } from "./format.ts";
import { useKeys } from "./keys/index.ts";
import type { KeyBinding, KeyScope } from "./keys/index.ts";
import { client, orpc } from "./orpc.ts";
import { statusWords } from "./tasks.ts";
import type { TaskPriority, TaskStatus } from "./tasks.ts";

/** What the actions need of a task: any list's task item has it. */
export interface TaskLike {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueOn: string | null;
  assigneeIds: ReadonlyArray<string>;
  assignees: ReadonlyArray<{ id: string; name: string }>;
  reviewerId: string | null;
  projectId: string | null;
  canEdit?: boolean;
}

const canEditTask = (task: TaskLike) => task.canEdit !== false;

/** A task as the lists hold it (`TaskItem` in packages/api). */
type TaskItem = Awaited<ReturnType<typeof client.myWork.done>>[number];

type Fields = Partial<
  Pick<
    TaskItem,
    | "title"
    | "status"
    | "priority"
    | "dueOn"
    | "assigneeIds"
    | "assignees"
    | "reviewerId"
    | "reviewer"
    | "clientVisible"
  >
> & { notes?: string };

// ---- Caches --------------------------------------------------------------------------------------

type Patches = ReadonlyMap<string, Fields>;

/** One task with its patch applied, or itself when it has none. */
function patchOne<T extends TaskItem>(task: T, patches: Patches): T {
  const patch = patches.get(task.id);
  if (!patch) {
    return task;
  }
  const next: T = { ...task, ...patch };
  if (patch.status !== undefined) {
    const closing = patch.status === "done" || patch.status === "wont_do";
    next.overdue = closing ? false : task.overdue;
    next.completedAt = closing ? (task.completedAt ?? new Date()) : null;
  }
  return next;
}

const patchList = <T extends TaskItem>(list: ReadonlyArray<T>, patches: Patches): Array<T> =>
  list.map((task) => patchOne(task, patches));

type InboxData = Awaited<ReturnType<typeof client.inbox.list>>;
type MyWorkData = Awaited<ReturnType<typeof client.myWork.list>>;
type WeekData = Awaited<ReturnType<typeof client.week.get>>;
type TaskData = Awaited<ReturnType<typeof client.task.get>>;
type ProjectData = Awaited<ReturnType<typeof client.project.get>>;

/** The queries that may hold tasks: everything the app reads about work. */
const workKeys = () => [
  orpc.inbox.key(),
  orpc.myWork.key(),
  orpc.week.key(),
  orpc.task.key(),
  orpc.project.key(),
];

/** Changes tasks in every cached list at once. Returns how to put them back. */
export function patchTaskCaches(queryClient: QueryClient, patches: Patches) {
  const saved = workKeys().flatMap((queryKey) => queryClient.getQueriesData({ queryKey }));
  queryClient.setQueriesData<InboxData>({ queryKey: orpc.inbox.list.key() }, (data) =>
    data
      ? {
          ...data,
          items: patchList(data.items, patches),
          reviews: patchList(data.reviews, patches),
          waitingOnOthers: patchList(data.waitingOnOthers, patches),
        }
      : data,
  );
  queryClient.setQueriesData<MyWorkData>({ queryKey: orpc.myWork.list.key() }, (data) =>
    data
      ? {
          ...data,
          groups: data.groups.map((group) => ({
            ...group,
            tasks: patchList(group.tasks, patches),
          })),
        }
      : data,
  );
  queryClient.setQueriesData<Array<TaskItem>>({ queryKey: orpc.myWork.done.key() }, (data) =>
    data ? patchList(data, patches) : data,
  );
  queryClient.setQueriesData<WeekData>({ queryKey: orpc.week.get.key() }, (data) =>
    data ? { ...data, urgent: patchList(data.urgent, patches) } : data,
  );
  queryClient.setQueriesData<TaskData>({ queryKey: orpc.task.get.key() }, (data) =>
    data ? { ...patchOne(data, patches), subtasks: patchList(data.subtasks, patches) } : data,
  );
  queryClient.setQueriesData<ProjectData>({ queryKey: orpc.project.get.key() }, (data) =>
    data ? { ...data, tasks: patchList(data.tasks, patches) } : data,
  );
  return () => {
    for (const [key, data] of saved) {
      queryClient.setQueryData(key, data);
    }
  };
}

/** Reads every work list again in the background. */
export function refreshWork(queryClient: QueryClient) {
  for (const queryKey of workKeys()) {
    // Without cancelling a read already on its way: it would only be asked again.
    void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}

// ---- Words and options --------------------------------------------------------------------------

const label = (tasks: ReadonlyArray<TaskLike>) =>
  tasks.length === 1 && tasks[0] ? taskKey(tasks[0].number) : `${tasks.length} tasks`;

const ISO = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const WEEKDAY_LONG = new Intl.DateTimeFormat("en-GB", { weekday: "long" });
const DAY_MONTH = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** The due-day picker's choices: today, tomorrow, the next two weeks by name, and none. */
export function dueOptions(now = new Date()): Array<PickerOption<string>> {
  const out: Array<PickerOption<string>> = [];
  for (let offset = 0; offset < 21; offset += 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const day = ISO(date);
    const name =
      offset === 0
        ? "Today"
        : offset === 1
          ? "Tomorrow"
          : offset < 7
            ? WEEKDAY_LONG.format(date)
            : offset < 14
              ? `Next ${WEEKDAY_LONG.format(date)}`
              : DAY_MONTH.format(date);
    out.push({
      value: day,
      label: name,
      hint: offset < 14 ? DAY_MONTH.format(date) : undefined,
      keywords: [DAY_MONTH.format(date), WEEKDAY_LONG.format(date), day],
      icon: <Glyph name="clock" size={14} />,
    });
  }
  out.push({ value: "none", label: "No due day", icon: <Glyph name="x" size={14} /> });
  return out;
}

/** "Fri 12 Dec" for the rail. */
export const dueWords = (day: string | null) => {
  if (!day) {
    return "";
  }
  const days = daysFromToday(day);
  const words = DAY_MONTH.format(parseDay(day));
  return days === 0 ? `Today · ${words}` : days === 1 ? `Tomorrow · ${words}` : words;
};

/** The fields `fields` changes, as `task` had them. */
function asWas(task: TaskLike, fields: Fields): Fields {
  const was: Fields = {};
  if (fields.status !== undefined) {
    was.status = task.status;
  }
  if (fields.priority !== undefined) {
    was.priority = task.priority;
  }
  if (fields.dueOn !== undefined) {
    was.dueOn = task.dueOn;
  }
  if (fields.title !== undefined) {
    was.title = task.title;
  }
  if (fields.assigneeIds !== undefined) {
    was.assigneeIds = [...task.assigneeIds];
    was.assignees = [...task.assignees];
  }
  if (fields.reviewerId !== undefined) {
    was.reviewerId = task.reviewerId;
  }
  return was;
}

/** Puts back what `fields` changed on `task`. */
async function restore(task: TaskLike, fields: Fields) {
  if (fields.status !== undefined) {
    await client.task.setStatus({ id: task.id, status: task.status });
  }
  if (
    fields.priority !== undefined ||
    fields.dueOn !== undefined ||
    fields.title !== undefined ||
    fields.reviewerId !== undefined
  ) {
    await client.task.update({
      id: task.id,
      priority: fields.priority === undefined ? undefined : task.priority,
      dueOn: fields.dueOn === undefined ? undefined : task.dueOn,
      title: fields.title === undefined ? undefined : task.title,
      reviewerId: fields.reviewerId === undefined ? undefined : task.reviewerId,
    });
  }
  if (fields.assigneeIds !== undefined) {
    await client.task.setAssignees({ id: task.id, assigneeIds: [...task.assigneeIds] });
  }
}

/** The one value all `tasks` share, for a picker's tick; null for several. */
function single<V>(tasks: ReadonlyArray<TaskLike>, pick: (task: TaskLike) => V): V | null {
  return tasks.length === 1 && tasks[0] ? pick(tasks[0]) : null;
}

// ---- The actions ---------------------------------------------------------------------------------

export interface TaskActions {
  /** Applies `fields` to `tasks` now, saves, and rolls back on failure. */
  change: (
    tasks: ReadonlyArray<TaskLike>,
    fields: (task: TaskLike) => Fields,
    save: (task: TaskLike) => Promise<{ id: string }>,
    words: { done: string; undo?: boolean; failed: string },
  ) => void;
  setStatus: (tasks: ReadonlyArray<TaskLike>, status: TaskStatus) => void;
  setPriority: (tasks: ReadonlyArray<TaskLike>, priority: TaskPriority) => void;
  setDue: (tasks: ReadonlyArray<TaskLike>, day: string | null) => void;
  toggleAssignee: (tasks: ReadonlyArray<TaskLike>, person: { id: string; name: string }) => void;
  setAssignees: (
    tasks: ReadonlyArray<TaskLike>,
    people: ReadonlyArray<{ id: string; name: string }>,
  ) => void;
  assignToMe: (tasks: ReadonlyArray<TaskLike>) => void;
  setReviewer: (task: TaskLike, person: { id: string; name: string } | null) => void;
  rename: (task: TaskLike, title: string) => void;
  pickStatus: (tasks: ReadonlyArray<TaskLike>, anchor?: Anchor) => void;
  pickPriority: (tasks: ReadonlyArray<TaskLike>, anchor?: Anchor) => void;
  pickDue: (tasks: ReadonlyArray<TaskLike>, anchor?: Anchor) => void;
  pickAssignee: (tasks: ReadonlyArray<TaskLike>, anchor?: Anchor) => void;
  pickReviewer: (task: TaskLike, anchor?: Anchor) => void;
  /** The signed-in member. */
  me: { id: string; name: string } | null;
}

/** Where a picker opens for these tasks: beside the first one's row, or mid-screen. */
export function anchorFor(tasks: ReadonlyArray<TaskLike>, anchor?: Anchor): Anchor {
  if (anchor) {
    return anchor;
  }
  const row = tasks[0] && document.querySelector(`[data-task-id="${tasks[0].id}"]`);
  return row ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 };
}

/** The rail's (or the inline line's) control for a property, when one is on screen. */
function propAnchor(label: string): Anchor | undefined {
  const found = [...document.querySelectorAll(`[aria-label="${label}: change"]`)].find(
    (element) => element.getClientRects().length > 0,
  );
  return found ?? undefined;
}

export function useTaskActions(): TaskActions {
  const queryClient = useQueryClient();
  const { me } = useRouteContext({ from: "/_app" });
  const members = useQuery({ ...orpc.member.list.queryOptions(), staleTime: 60_000 });
  const self = me.membership ? { id: me.membership.id, name: me.user.name } : null;

  const change: TaskActions["change"] = (tasks, fields, save, words) => {
    if (tasks.length === 0) {
      return;
    }
    const before = new Map(tasks.map((task) => [task.id, task]));
    const rollback = patchTaskCaches(
      queryClient,
      new Map(tasks.map((task) => [task.id, fields(task)])),
    );
    void Promise.all(tasks.map((task) => save(task))).then(
      () => {
        refreshWork(queryClient);
        toast(
          words.undo
            ? {
                message: words.done,
                undo: async () => {
                  const back = patchTaskCaches(
                    queryClient,
                    new Map(
                      [...before.values()].map((task) => [task.id, asWas(task, fields(task))]),
                    ),
                  );
                  try {
                    await Promise.all(
                      [...before.values()].map((task) => restore(task, fields(task))),
                    );
                  } catch (error) {
                    back();
                    throw error;
                  } finally {
                    refreshWork(queryClient);
                  }
                },
              }
            : words.done,
        );
      },
      () => {
        rollback();
        refreshWork(queryClient);
        toast({ message: words.failed, tone: "bad" });
      },
    );
  };

  const setStatus: TaskActions["setStatus"] = (tasks, status) => {
    const moving = tasks.filter((task) => task.status !== status);
    const closing = status === "done" || status === "wont_do";
    change(
      moving,
      () => ({ status }),
      (task) =>
        status === "done"
          ? client.task.complete({ id: task.id })
          : client.task.setStatus({ id: task.id, status }),
      {
        done:
          status === "done"
            ? `${label(moving)} done`
            : status === "wont_do"
              ? `${label(moving)} won't do`
              : `${label(moving)} moved to ${statusWords[status]}`,
        undo: closing || moving.length > 1 || status === "backlog",
        failed:
          status === "in_review"
            ? `Couldn't move ${label(moving)} to review. Say who reviews it first.`
            : `Couldn't change ${label(moving)}. It's back as it was.`,
      },
    );
  };

  const setPriority: TaskActions["setPriority"] = (tasks, priority) =>
    change(
      tasks.filter((task) => task.priority !== priority),
      () => ({ priority }),
      (task) => client.task.update({ id: task.id, priority }),
      {
        done: `${label(tasks)} set to ${priorityLabel[priority]}`,
        failed: `Couldn't set the priority. It's back as it was.`,
      },
    );

  const setDue: TaskActions["setDue"] = (tasks, day) =>
    change(
      tasks.filter((task) => task.dueOn !== day),
      () => ({ dueOn: day }),
      (task) => client.task.update({ id: task.id, dueOn: day }),
      {
        done: day ? `${label(tasks)} due ${dueWords(day)}` : `${label(tasks)} has no due day`,
        failed: `Couldn't change the due day. It's back as it was.`,
      },
    );

  const setAssignees: TaskActions["setAssignees"] = (tasks, people) =>
    change(
      tasks,
      () => ({ assigneeIds: people.map((one) => one.id), assignees: [...people] }),
      (task) => client.task.setAssignees({ id: task.id, assigneeIds: people.map((one) => one.id) }),
      {
        done:
          people.length === 0
            ? `${label(tasks)} is open to anyone`
            : `${label(tasks)} is on ${people.map((one) => one.name).join(", ")}`,
        undo: true,
        failed: `Couldn't change who it's on. It's back as it was.`,
      },
    );

  const toggleAssignee: TaskActions["toggleAssignee"] = (tasks, person) => {
    const onAll = tasks.every((task) => task.assigneeIds.includes(person.id));
    for (const task of tasks) {
      const people = onAll
        ? task.assignees.filter((one) => one.id !== person.id)
        : [...task.assignees.filter((one) => one.id !== person.id), person];
      change(
        [task],
        () => ({ assigneeIds: people.map((one) => one.id), assignees: people }),
        (one) => client.task.setAssignees({ id: one.id, assigneeIds: people.map((p) => p.id) }),
        {
          done: onAll
            ? `${person.name} is off ${taskKey(task.number)}`
            : `${taskKey(task.number)} is on ${person.name}`,
          undo: true,
          failed: `Couldn't change who ${taskKey(task.number)} is on.`,
        },
      );
    }
  };

  const assignToMe: TaskActions["assignToMe"] = (tasks) => {
    if (self) {
      toggleAssignee(
        tasks.filter((task) => !task.assigneeIds.includes(self.id)),
        self,
      );
    }
  };

  const setReviewer: TaskActions["setReviewer"] = (task, person) =>
    change(
      [task],
      () => ({ reviewerId: person?.id ?? null, reviewer: person }),
      (one) => client.task.update({ id: one.id, reviewerId: person?.id ?? null }),
      {
        done: person ? `${person.name} reviews ${taskKey(task.number)}` : "No reviewer",
        failed: "Couldn't set the reviewer.",
      },
    );

  const rename: TaskActions["rename"] = (task, title) => {
    const clean = title.trim();
    if (!clean || clean === task.title) {
      return;
    }
    change(
      [task],
      () => ({ title: clean }),
      (one) => client.task.update({ id: one.id, title: clean }),
      { done: `Renamed ${taskKey(task.number)}`, failed: "Couldn't rename it." },
    );
  };

  const people = members.data ?? [];

  return {
    me: self,
    change,
    setStatus,
    setPriority,
    setDue,
    setAssignees,
    toggleAssignee,
    assignToMe,
    setReviewer,
    rename,
    pickStatus: (tasks, anchor) =>
      tasks.length > 0 &&
      void openPicker({
        anchor: anchorFor(tasks, anchor),
        title: "Change status",
        options: tasks.every(canEditTask)
          ? statusOptions
          : statusOptions.filter(({ value }) => value === "doing" || value === "done"),
        value: single(tasks, (task) => task.status),
        onSelect: (status) => setStatus(tasks, status),
      }),
    pickPriority: (tasks, anchor) =>
      tasks.length > 0 &&
      void openPicker({
        anchor: anchorFor(tasks, anchor),
        title: "Set priority",
        options: priorityOptions.filter((option) => option.value !== "none"),
        value: single(tasks, (task) => task.priority),
        onSelect: (priority) => priority !== "none" && setPriority(tasks, priority),
      }),
    pickDue: (tasks, anchor) =>
      tasks.length > 0 &&
      void openPicker({
        anchor: anchorFor(tasks, anchor),
        title: "Due on",
        options: dueOptions(),
        value: single(tasks, (task) => task.dueOn ?? "none"),
        numbered: false,
        onSelect: (day) => setDue(tasks, day === "none" ? null : day),
      }),
    pickAssignee: (tasks, anchor) =>
      tasks.length > 0 &&
      void openPicker({
        anchor: anchorFor(tasks, anchor),
        title: "Assign to",
        numbered: false,
        options: [
          ...people.map((person) => ({
            value: person.id,
            label: person.id === self?.id ? `${person.name} (you)` : person.name,
            icon: <Avatar name={person.name} size="sm" title={false} />,
            keywords: person.id === self?.id ? ["me"] : undefined,
            group: "People",
          })),
          { value: "nobody", label: "No one: open to anyone", icon: <Glyph name="x" size={14} /> },
        ],
        value:
          tasks.filter((task) => task.assigneeIds.length > 0).length === tasks.length
            ? tasks
                .flatMap((task) => [...task.assigneeIds])
                .filter((id) => tasks.every((task) => task.assigneeIds.includes(id)))
            : [],
        onSelect: (id) => {
          if (id === "nobody") {
            setAssignees(tasks, []);
            return;
          }
          const person = people.find((one) => one.id === id);
          if (person) {
            toggleAssignee(tasks, person);
          }
        },
      }),
    pickReviewer: (task, anchor) =>
      void openPicker({
        anchor: anchorFor([task], anchor),
        title: "Reviewed by",
        numbered: false,
        options: [
          ...people.map((person) => ({
            value: person.id,
            label: person.id === self?.id ? `${person.name} (you)` : person.name,
            icon: <Avatar name={person.name} size="sm" title={false} />,
          })),
          ...(task.status === "in_review"
            ? []
            : [{ value: "nobody", label: "No reviewer", icon: <Glyph name="x" size={14} /> }]),
        ],
        value: task.reviewerId ?? "nobody",
        onSelect: (id) =>
          setReviewer(task, id === "nobody" ? null : (people.find((one) => one.id === id) ?? null)),
      }),
  };
}

// ---- Menu and keys -------------------------------------------------------------------------------

/** The right-click menu for tasks, with extra entries (Open, Peek) on top. */
export function taskMenu(
  actions: TaskActions,
  tasks: ReadonlyArray<TaskLike>,
  extra: ReadonlyArray<MenuEntry> = [],
): Array<MenuEntry> {
  const anchor = anchorFor(tasks);
  const canEdit = tasks.every(canEditTask);
  return [
    { kind: "label", id: "label", label: label(tasks) },
    ...extra,
    ...(extra.length > 0 ? [{ kind: "separator" as const, id: "sep-0" }] : []),
    {
      id: "status",
      label: "Change status…",
      icon: <Status status={tasks[0]?.status ?? "to_do"} label="" />,
      keys: "s",
      onSelect: () => actions.pickStatus(tasks, anchor),
    },
    {
      id: "priority",
      label: "Set priority…",
      icon: <Priority priority={tasks[0]?.priority ?? "normal"} label="" />,
      keys: "p",
      disabled: !canEdit,
      onSelect: () => actions.pickPriority(tasks, anchor),
    },
    {
      id: "assign",
      label: "Assign…",
      icon: <Glyph name="people" size={14} />,
      keys: "a",
      disabled: !canEdit,
      onSelect: () => actions.pickAssignee(tasks, anchor),
    },
    {
      id: "due",
      label: "Due on…",
      icon: <Glyph name="clock" size={14} />,
      keys: "d",
      disabled: !canEdit,
      onSelect: () => actions.pickDue(tasks, anchor),
    },
    {
      id: "me",
      label: "Assign to me",
      icon: <Glyph name="myWork" size={14} />,
      keys: "i",
      disabled:
        !canEdit ||
        !actions.me ||
        tasks.every((task) => task.assigneeIds.includes(actions.me?.id ?? "")),
      onSelect: () => actions.assignToMe(tasks),
    },
    { kind: "separator", id: "sep-1" },
    {
      id: "done",
      label: "Mark done",
      icon: <Status status="done" label="" />,
      keys: "e",
      onSelect: () => actions.setStatus(tasks, "done"),
    },
    {
      id: "backlog",
      label: "Move to backlog",
      disabled: !canEdit,
      icon: <Status status="backlog" label="" />,
      onSelect: () => actions.setStatus(tasks, "backlog"),
    },
    {
      id: "wont",
      label: "Won't do",
      disabled: !canEdit,
      icon: <Status status="wont_do" label="" />,
      keys: "shift+e",
      danger: true,
      onSelect: () => actions.setStatus(tasks, "wont_do"),
    },
  ];
}

/**
 * S P A D I E and Shift+E for whatever `targets()` gives: the focused row, the selection, or the
 * open task. They also appear in ⌘K under "Acting on …".
 */
export function useTaskKeys({
  actions,
  targets,
  scope = "list",
  enabled = true,
  prefix = "task",
  extra = [],
}: {
  actions: TaskActions;
  targets: () => ReadonlyArray<TaskLike>;
  scope?: KeyScope;
  enabled?: boolean;
  /** Binding ids start with it, so two lists on a page keep apart. */
  prefix?: string;
  extra?: ReadonlyArray<KeyBinding>;
}) {
  const on = enabled && targets().length > 0;
  const canEdit = targets().every(canEditTask);
  const bind = (
    id: string,
    keys: string,
    title: string,
    icon: ReactNode,
    run: (tasks: ReadonlyArray<TaskLike>) => void,
    editOnly = false,
  ): KeyBinding => ({
    id: `${prefix}.${id}`,
    keys,
    title,
    group: "Task",
    scope,
    subject: true,
    icon,
    enabled: on && (!editOnly || canEdit),
    run: () => run(targets()),
  });
  useKeys([
    bind("status", "s", "Change status…", <Status status="doing" label="" />, (tasks) =>
      actions.pickStatus(tasks, tasks.length === 1 ? propAnchor("Status") : undefined),
    ),
    bind(
      "priority",
      "p",
      "Set priority…",
      <Priority priority="high" label="" />,
      (tasks) =>
        actions.pickPriority(tasks, tasks.length === 1 ? propAnchor("Priority") : undefined),
      true,
    ),
    bind(
      "assign",
      "a",
      "Assign…",
      <Glyph name="people" size={14} />,
      (tasks) =>
        actions.pickAssignee(tasks, tasks.length === 1 ? propAnchor("Assignee") : undefined),
      true,
    ),
    bind(
      "due",
      "d",
      "Due on…",
      <Glyph name="clock" size={14} />,
      (tasks) => actions.pickDue(tasks, tasks.length === 1 ? propAnchor("Due") : undefined),
      true,
    ),
    bind(
      "me",
      "i",
      "Assign to me",
      <Glyph name="myWork" size={14} />,
      (tasks) => actions.assignToMe(tasks),
      true,
    ),
    bind("done", "e", "Mark done", <Status status="done" label="" />, (tasks) =>
      actions.setStatus(tasks, "done"),
    ),
    bind(
      "wont",
      "shift+e",
      "Won't do",
      <Status status="wont_do" label="" />,
      (tasks) => actions.setStatus(tasks, "wont_do"),
      true,
    ),
    {
      id: `${prefix}.backlog`,
      title: "Move to backlog",
      group: "Task",
      scope,
      subject: true,
      icon: <Status status="backlog" label="" />,
      enabled: on && canEdit,
      run: () => actions.setStatus(targets(), "backlog"),
    },
    ...extra,
  ]);
}
