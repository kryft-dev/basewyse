import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { client, orpc } from "#/lib/orpc.ts";
import { isClosed, statusWords } from "#/lib/tasks.ts";
import type { TaskPriority, TaskStatus } from "#/lib/tasks.ts";

import { Icon } from "./icons.tsx";
import { toast } from "./toaster.tsx";

export type TaskItem = Awaited<ReturnType<ApiClient["inbox"]["list"]>>["items"][number];
export interface Person {
  id: string;
  name: string;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** When something happened: the time today, otherwise the date. */
export function when(date: Date) {
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? timeFormat.format(date)
    : dayFormat.format(date);
}

/** The caller's membership, to tell their own tasks from others'. The shell keeps it loaded. */
export function useMembershipId(enabled = true) {
  return useQuery({ ...orpc.inbox.list.queryOptions(), enabled }).data?.membershipId;
}

/** Saves a task change, then refetches every list: the socket tells other tabs and devices. */
function useTaskChange<I>(run: (input: I) => Promise<TaskItem>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => queryClient.invalidateQueries(),
  });
}

/**
 * Moves a task to a status. Closing it, as done or won't do, shows a toast whose Undo puts back
 * the status it had. Every list refetches after, as with any task change.
 */
export function useSetTaskStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ task, status }: { task: TaskRef; status: TaskStatus }) =>
      status === "done"
        ? client.task.complete({ id: task.id })
        : client.task.setStatus({ id: task.id, status }),
    onSuccess: (_moved, { task, status }) => {
      if (isClosed(status) && task.status !== status) {
        toast(status === "done" ? "Marked done" : "Marked won't do", {
          description: `#${task.number} ${task.title}`,
          // Long enough to read it and reach Undo; the library's five seconds is not.
          duration: 10_000,
          action: {
            label: "Undo",
            onAction: async () => {
              await client.task.setStatus({ id: task.id, status: task.status });
              await queryClient.invalidateQueries();
            },
          },
        });
      }
    },
    onSettled: () => queryClient.invalidateQueries(),
  });
}

/** What a status change needs to know of a task, and to name it in its toast. */
interface TaskRef {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
}

const STATUS_TONES: Record<TaskStatus, string> = {
  backlog: "bg-[rgb(var(--bw-fg-rgb)/0.06)] text-muted",
  to_do: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-ink",
  doing: "bg-[rgb(var(--bw-wait-rgb)/0.16)] text-wait",
  in_review: "bg-[rgb(var(--bw-wait-rgb)/0.16)] text-wait",
  done: "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good",
  wont_do: "bg-[rgb(var(--bw-fg-rgb)/0.06)] text-muted",
};

/** A task's status as a small rounded pill. Colour is for status only. */
export function TaskStatusPill({ status, children }: { status: TaskStatus; children?: ReactNode }) {
  return (
    <span
      className={`inline-flex h-6 flex-none items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap ${STATUS_TONES[status]}`}
    >
      {children ?? statusWords[status]}
    </span>
  );
}

/** A small mark for high and urgent tasks; low and normal show nothing. */
export function PriorityMark({ priority }: { priority: TaskPriority }) {
  if (priority !== "high" && priority !== "urgent") {
    return null;
  }
  return (
    <span
      title={priority === "urgent" ? "Urgent" : "High priority"}
      className={`mr-1.5 inline-flex h-5 items-center rounded-full px-1.5 align-[2px] text-[11px] font-semibold ${priority === "urgent" ? "bg-[rgb(var(--bw-bad-rgb)/0.12)] text-bad" : "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-muted"}`}
    >
      {priority === "urgent" ? "Urgent" : "High"}
    </span>
  );
}

/** "On you and Sana", "On Sana", or "Open to anyone"; then who it is from, unless that is you. */
function describe(task: TaskItem, me: string | undefined) {
  const names = [
    ...task.assignees.filter((person) => person.id === me).map(() => "you"),
    ...task.assignees.filter((person) => person.id !== me).map((person) => person.name),
  ];
  const on =
    names.length === 0
      ? "Open to anyone"
      : `On ${names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and ")}`;
  return task.createdById === me ? on : `${on} · from ${task.createdByName}`;
}

/** A glass card of tasks, or a friendly empty state. */
export function TaskList({
  label,
  tasks,
  empty,
  error,
  showProject = true,
  canWork = true,
  people,
}: {
  label: string;
  tasks: ReadonlyArray<TaskItem>;
  empty: { title: string; text: string };
  error?: boolean;
  /** Name each task's project above its title. Off on a project's own page. */
  showProject?: boolean;
  /** May the caller add, assign and complete tasks here (a project's viewers may not). */
  canWork?: boolean;
  /** Who the tasks may go on, to offer an Assign menu. */
  people?: ReadonlyArray<Person>;
}) {
  const me = useMembershipId();
  return (
    <section aria-label={label} className="glass glass-card overflow-hidden">
      {error ? (
        <p className="m-0 px-6 py-10 text-center text-[15px] text-muted">
          We could not load this. It will retry on its own.
        </p>
      ) : tasks.length === 0 ? (
        <div className="px-6 py-14 text-center">
          <p className="m-0 text-[17px] font-semibold">{empty.title}</p>
          <p className="mt-1.5 mb-0 text-[15px] text-muted">{empty.text}</p>
        </div>
      ) : (
        <ul className="m-0 list-none p-0">
          {tasks.map((task, index) => (
            <TaskRow
              key={task.id}
              task={task}
              me={me}
              first={index === 0}
              showProject={showProject}
              canWork={canWork}
              people={people}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function TaskRow({
  task,
  me,
  first,
  showProject,
  canWork,
  people,
}: {
  task: TaskItem;
  me: string | undefined;
  first: boolean;
  showProject: boolean;
  canWork: boolean;
  people?: ReadonlyArray<Person>;
}) {
  const move = useSetTaskStatus();
  const claim = useTaskChange((id: string) => client.task.claim({ id }));
  const setStatus = useTaskChange((status: "doing" | "in_review" | "done") =>
    client.task.setStatus({ id: task.id, status }),
  );
  const done = isClosed(task.status);
  const mine = me !== undefined && task.assigneeIds.includes(me);
  const reviewing = task.status === "in_review" && me !== undefined && task.reviewerId === me;
  const mayWork = canWork || mine;

  return (
    <li
      className={`grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 ${first ? "" : "border-t border-line"}`}
    >
      <span
        className={`size-2.5 rounded-full ${done ? "bg-[rgb(var(--bw-fg-rgb)/0.2)]" : task.assignees.length === 0 ? "border-2 border-accent" : "bg-accent"}`}
        aria-hidden="true"
      />
      <div className="flex min-w-0 flex-col gap-[3px]">
        {showProject &&
          (task.project ? (
            <Link
              to="/projects/$projectId"
              params={{ projectId: task.project.id }}
              className="w-fit max-w-full truncate rounded-full text-xs font-semibold text-muted no-underline hover:text-ink"
            >
              {task.project.name}
            </Link>
          ) : (
            <span className="text-xs font-semibold text-muted">Task</span>
          ))}
        <span
          className={`text-[15px] font-semibold [overflow-wrap:anywhere] sm:truncate ${done ? "text-muted line-through decoration-[rgb(var(--bw-fg-rgb)/0.35)]" : ""}`}
        >
          <span className="mr-1.5 font-medium text-muted tabular-nums">#{task.number}</span>
          {!done && <PriorityMark priority={task.priority} />}
          <Link
            to="/tasks/$taskId"
            params={{ taskId: task.id }}
            className="rounded-[6px] text-inherit no-underline hover:underline"
          >
            {task.title}
          </Link>
        </span>
        {(task.dueOn || task.status !== "to_do") && task.status !== "done" && (
          <span className="flex flex-wrap gap-1.5">
            {(task.status === "backlog" ||
              task.status === "doing" ||
              task.status === "wont_do") && <TaskStatusPill status={task.status} />}
            {task.dueOn && !done && (
              <span
                className={`inline-flex h-6 items-center rounded-full px-2 text-xs font-semibold ${task.overdue ? "bg-[rgb(var(--bw-bad-rgb)/0.14)] text-bad" : "bg-[rgb(var(--bw-fg-rgb)/0.06)] text-muted"}`}
                suppressHydrationWarning
              >
                {task.overdue ? "Overdue · due " : "Due "}
                {task.dueOn}
              </span>
            )}
            {task.status === "in_review" && (
              <span className="inline-flex h-6 items-center rounded-full bg-[rgb(var(--bw-fg-rgb)/0.07)] px-2 text-xs font-semibold text-ink">
                In review{task.reviewer ? ` · ${task.reviewer.name}` : ""}
              </span>
            )}
          </span>
        )}
        <span className="text-[13px] text-muted sm:truncate">
          {describe(task, me)} ·{" "}
          <time
            dateTime={(task.completedAt ?? task.createdAt).toISOString()}
            // The server may be in another time zone than the browser.
            suppressHydrationWarning
          >
            {done ? `${statusWords[task.status].toLowerCase()} ` : ""}
            {when(task.completedAt ?? task.createdAt)}
          </time>
        </span>
      </div>
      <div className="flex items-center justify-end gap-2">
        {reviewing && (
          <Button
            className="btn btn-glass btn-small"
            aria-label={`Send “${task.title}” back`}
            onClick={() => setStatus.mutateAsync("doing")}
          >
            Send back
          </Button>
        )}
        {!done && mayWork && !reviewing && task.reviewerId && task.status !== "in_review" && (
          <Button
            className="btn btn-glass btn-small"
            aria-label={`Send “${task.title}” for review`}
            onClick={() => setStatus.mutateAsync("in_review")}
          >
            For review
          </Button>
        )}
        {!done && mayWork && people && people.length > 0 && (
          <AssignMenu task={task} people={people} />
        )}
        {!done && mayWork && task.assignees.length === 0 && (
          <Button
            className="btn btn-glass btn-small max-sm:!w-[38px] max-sm:!px-0"
            aria-label={`Claim “${task.title}”`}
            onClick={() => claim.mutateAsync(task.id)}
          >
            <Icon name="hand" size={15} />
            <span className="hidden sm:inline">Claim</span>
          </Button>
        )}
        {!done && (mayWork || reviewing) && (
          <Button
            className="btn btn-glass btn-small max-sm:!w-[38px] max-sm:!px-0"
            aria-label={`Mark “${task.title}” done`}
            onClick={() => move.mutateAsync({ task, status: "done" })}
          >
            <Icon name="check" size={15} />
            <span className="hidden sm:inline">Done</span>
          </Button>
        )}
        {task.status === "done" && <Icon name="check" size={18} color="var(--bw-muted)" />}
      </div>
    </li>
  );
}

/** Says who a task is on: tick people in and out, and each change saves at once. */
function AssignMenu({ task, people }: { task: TaskItem; people: ReadonlyArray<Person> }) {
  const [chosen, setChosen] = useState<ReadonlyArray<string>>(task.assigneeIds);
  const assign = useTaskChange((assigneeIds: Array<string>) =>
    client.task.setAssignees({ id: task.id, assigneeIds }),
  );
  return (
    <Menu
      onOpenChange={(open) => {
        if (open) {
          setChosen(task.assigneeIds);
        }
      }}
    >
      <MenuTrigger
        className="btn btn-glass btn-small btn-round !size-[38px]"
        aria-label={`Say who “${task.title}” is on`}
      >
        <Icon name="person" size={16} />
      </MenuTrigger>
      <MenuContent
        side="bottom"
        align="end"
        sideOffset={8}
        collisionPadding={16}
        className="glass glass-card z-20 max-h-[320px] min-w-[220px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
      >
        <MenuGroup>
          <MenuGroupLabel className="px-3 pt-2 pb-1.5 text-[13px] font-semibold text-muted">
            On this task
          </MenuGroupLabel>
          {people.map((person) => {
            const checked = chosen.includes(person.id);
            return (
              <MenuCheckboxItem
                key={person.id}
                value={person.id}
                className="menu-item"
                closeOnSelect={false}
                checked={checked}
                onCheckedChange={(next) => {
                  const ids = next
                    ? [...chosen, person.id]
                    : chosen.filter((id) => id !== person.id);
                  setChosen(ids);
                  assign.mutate(ids);
                }}
              >
                <span
                  aria-hidden="true"
                  className={`grid size-5 flex-none place-items-center rounded-full border ${checked ? "border-ink bg-ink" : "border-[rgb(var(--bw-fg-rgb)/0.25)]"}`}
                >
                  {checked && <Icon name="check" size={12} color="var(--bw-on-ink)" />}
                </span>
                <span className="truncate">{person.name}</span>
              </MenuCheckboxItem>
            );
          })}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

/** The glass bar that adds a task: on the caller, or open to anyone on a project page. */
export function AddTask({
  placeholder,
  input: extra,
  hint,
}: {
  placeholder: string;
  /** What else goes into task.create, such as the project. */
  input?: { projectId?: string; assigneeIds?: Array<string> };
  hint?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const field = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState("");
  const create = useMutation(
    orpc.task.create.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(),
    }),
  );

  return (
    <form
      className="glass flex items-center gap-2 rounded-[20px] py-1.5 pr-1.5 pl-5"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = title.trim();
        if (!trimmed) {
          return;
        }
        create.mutate(
          { title: trimmed, ...extra, dueOn: dueOn || undefined },
          {
            onSuccess: () => {
              setTitle("");
              setDueOn("");
              field.current?.focus();
            },
          },
        );
      }}
    >
      <Field className="min-w-0 flex-1">
        <FieldLabel className="sr-only">New task</FieldLabel>
        <Input
          ref={field}
          value={title}
          onValueChange={(value) => setTitle(value)}
          placeholder={placeholder}
          maxLength={500}
          className="h-11 w-full border-0 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted"
        />
      </Field>
      <input
        type="date"
        aria-label="Due on (optional)"
        value={dueOn}
        onChange={(event) => setDueOn(event.target.value)}
        className="h-10 rounded-[14px] border-0 bg-[rgb(var(--bw-fg-rgb)/0.05)] px-3 text-[14px] text-muted max-sm:w-[44px]"
      />
      {create.isError ? (
        <span role="alert" className="text-[13px] font-medium text-bad">
          Could not add it. Try again.
        </span>
      ) : (
        hint
      )}
      <button
        type="submit"
        className="btn btn-ink btn-round"
        aria-label="Add task"
        disabled={create.isPending || !title.trim()}
      >
        <Icon name="plus" size={20} color="var(--bw-on-ink)" />
      </button>
    </form>
  );
}
