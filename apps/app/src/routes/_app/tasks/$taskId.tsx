import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Textarea } from "@ui-sdk/react/textarea";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { LiveBadge } from "#/components/app-shell.tsx";
import { ClientLink } from "#/components/client-link.tsx";
import { Icon } from "#/components/icons.tsx";
import { PriorityMark, TaskStatusPill, useSetTaskStatus } from "#/components/tasks.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  isClosed,
  priorityWords,
  statusWords,
} from "#/lib/tasks.ts";
import type { TaskPriority } from "#/lib/tasks.ts";

export const Route = createFileRoute("/_app/tasks/$taskId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.task.get.queryOptions({ input: { id: params.taskId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData ? `#${loaderData.number} ${loaderData.title}` : "Task"} · Basewyse` },
    ],
  }),
  component: TaskPage,
  errorComponent: TaskMissing,
});

const NOTES_MAX = 20_000;

/**
 * A task on its own page: its status and priority, what it is for, its notes, its subtasks and
 * the channels where it is talked about. Whoever may not work it sees the same, read-only.
 */
function TaskPage() {
  const { taskId } = Route.useParams();
  const queryClient = useQueryClient();
  const page = useQuery(orpc.task.get.queryOptions({ input: { id: taskId } }));
  const move = useSetTaskStatus();
  const update = useMutation({
    mutationFn: (changes: { priority?: TaskPriority; notes?: string }) =>
      client.task.update({ id: taskId, ...changes }),
    onSettled: () => queryClient.invalidateQueries(),
  });

  if (page.isError) {
    return <TaskMissing />;
  }
  if (!page.data) {
    return null;
  }
  const task = page.data;
  const closed = isClosed(task.status);
  // In review waits in its reviewer's Inbox, so it is offered only once someone reviews it.
  const statuses = TASK_STATUSES.filter(
    (status) => status !== "in_review" || task.reviewerId || task.status === "in_review",
  );

  return (
    <>
      <header className="flex flex-col gap-3">
        <BackLink task={task} />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted tabular-nums">
            Task #{task.number}
            {task.parent && " · Subtask"}
          </span>
          <h1
            className={`m-0 text-[30px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere] ${closed ? "text-muted line-through decoration-[rgb(var(--bw-fg-rgb)/0.3)]" : ""}`}
          >
            {task.title}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {task.canWork ? (
            <Menu>
              <MenuTrigger
                className="cursor-pointer rounded-full border-0 bg-transparent p-0"
                aria-label={`Status: ${statusWords[task.status]}. Change it`}
              >
                <TaskStatusPill status={task.status}>
                  {statusWords[task.status]}
                  <span className="ml-1 inline-flex rotate-90">
                    <Icon name="chevron" size={11} />
                  </span>
                </TaskStatusPill>
              </MenuTrigger>
              <MenuContent
                side="bottom"
                align="start"
                sideOffset={8}
                collisionPadding={16}
                className="glass glass-card z-20 min-w-[180px] !bg-[var(--bw-glass-solid)] p-1.5"
              >
                <MenuRadioGroup
                  value={task.status}
                  onValueChange={(value) => {
                    const status = TASK_STATUSES.find((one) => one === value);
                    if (status && status !== task.status) {
                      move.mutate({ task, status });
                    }
                  }}
                >
                  {statuses.map((status) => (
                    <MenuRadioItem closeOnSelect key={status} value={status} className="menu-item">
                      <span className="flex-1">{statusWords[status]}</span>
                      {status === task.status && <Icon name="check" size={15} />}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          ) : (
            <TaskStatusPill status={task.status} />
          )}

          {task.canWork ? (
            <Menu>
              <MenuTrigger
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border-0 bg-[rgb(var(--bw-fg-rgb)/0.06)] px-2.5 font-[inherit] text-xs font-semibold text-muted"
                aria-label={`Priority: ${priorityWords[task.priority]}. Change it`}
              >
                <PriorityText priority={task.priority} />
                <span className="inline-flex rotate-90">
                  <Icon name="chevron" size={11} />
                </span>
              </MenuTrigger>
              <MenuContent
                side="bottom"
                align="start"
                sideOffset={8}
                collisionPadding={16}
                className="glass glass-card z-20 min-w-[180px] !bg-[var(--bw-glass-solid)] p-1.5"
              >
                <MenuRadioGroup
                  value={task.priority}
                  onValueChange={(value) => {
                    const priority = TASK_PRIORITIES.find((one) => one === value);
                    if (priority && priority !== task.priority) {
                      update.mutate({ priority });
                    }
                  }}
                >
                  {TASK_PRIORITIES.map((priority) => (
                    <MenuRadioItem
                      closeOnSelect
                      key={priority}
                      value={priority}
                      className="menu-item"
                    >
                      <span className={`flex-1 ${priority === "urgent" ? "text-bad" : ""}`}>
                        {priorityWords[priority]}
                      </span>
                      {priority === task.priority && <Icon name="check" size={15} />}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          ) : (
            <span className="inline-flex h-6 items-center rounded-full bg-[rgb(var(--bw-fg-rgb)/0.06)] px-2.5 text-xs font-semibold text-muted">
              <PriorityText priority={task.priority} />
            </span>
          )}
          <LiveBadge />
        </div>
        {(move.isError || (update.isError && update.variables.priority)) && (
          <p role="alert" className="m-0 text-[13px] font-medium text-bad">
            {move.error?.message ?? "Could not save that. Try again."}
          </p>
        )}
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Notes
            key={task.id}
            notes={task.notes}
            canWork={task.canWork}
            saving={update.isPending}
            failed={update.isError}
            onSave={async (notes) => {
              await update.mutateAsync({ notes });
            }}
          />
          {(task.parent === null || task.subtasks.length > 0) && <Subtasks task={task} />}
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Details">
            <dl className="m-0">
              {task.company && (
                <Detail label="Client">
                  <ClientLink company={task.company} />
                </Detail>
              )}
              <Detail label="Project">
                {task.project ? (
                  <Link
                    to="/projects/$projectId"
                    params={{ projectId: task.project.id }}
                    className="text-inherit underline decoration-[rgb(var(--bw-fg-rgb)/0.25)] underline-offset-2 hover:decoration-current"
                  >
                    {task.project.name}
                  </Link>
                ) : (
                  <span className="text-muted">Not on a project</span>
                )}
              </Detail>
              {task.parent && (
                <Detail label="Subtask of">
                  <Link
                    to="/tasks/$taskId"
                    params={{ taskId: task.parent.id }}
                    className="text-inherit underline decoration-[rgb(var(--bw-fg-rgb)/0.25)] underline-offset-2 hover:decoration-current"
                  >
                    #{task.parent.number} {task.parent.title}
                  </Link>
                </Detail>
              )}
              <Detail label="On">
                {task.assignees.length === 0 ? (
                  <span className="text-muted">Open to anyone</span>
                ) : (
                  task.assignees.map((person) => person.name).join(", ")
                )}
              </Detail>
              {task.reviewer && <Detail label="Reviewer">{task.reviewer.name}</Detail>}
              <Detail label="From">{task.createdByName}</Detail>
              <Detail label="Due">
                {task.dueOn ? (
                  <span className={task.overdue ? "font-semibold text-bad" : ""}>
                    {task.overdue ? "Overdue · " : ""}
                    {formatDay(task.dueOn)}
                  </span>
                ) : (
                  <span className="text-muted">No due day</span>
                )}
              </Detail>
              {task.completedAt && closed && (
                <Detail label={statusWords[task.status]}>
                  <time dateTime={task.completedAt.toISOString()} suppressHydrationWarning>
                    {task.completedAt.toLocaleDateString(undefined, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </time>
                </Detail>
              )}
            </dl>
          </Card>

          {task.channels.length > 0 && (
            <Card title="Channels">
              <ul className="m-0 list-none p-0">
                {task.channels.map((channel) => (
                  <Row key={channel.id}>
                    <Link
                      to="/channels/$channelId"
                      params={{ channelId: channel.id }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-inherit no-underline hover:underline"
                    >
                      <Icon name="channels" size={15} />
                      <span className="truncate">
                        {channel.kind === "client" ? "Client channel" : "Internal channel"}
                      </span>
                    </Link>
                  </Row>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

type TaskPageData = Awaited<ReturnType<ApiClient["task"]["get"]>>;

/** Back to where the task lives: its parent task, its project, or My work. */
function BackLink({ task }: { task: TaskPageData }) {
  const className = "btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline";
  if (task.parent) {
    return (
      <Link to="/tasks/$taskId" params={{ taskId: task.parent.id }} className={className}>
        <Icon name="back" size={16} />#{task.parent.number}
      </Link>
    );
  }
  if (task.project) {
    return (
      <Link to="/projects/$projectId" params={{ projectId: task.project.id }} className={className}>
        <Icon name="back" size={16} />
        <span className="max-w-[240px] truncate">{task.project.name}</span>
      </Link>
    );
  }
  return (
    <Link to="/my-work" className={className}>
      <Icon name="back" size={16} />
      My work
    </Link>
  );
}

function PriorityText({ priority }: { priority: TaskPriority }) {
  return (
    <span className={priority === "urgent" ? "text-bad" : ""}>
      {priority === "normal" || priority === "low"
        ? `${priorityWords[priority]} priority`
        : priorityWords[priority]}
    </span>
  );
}

/** The task's notes: saved when the field loses focus, or with Save. */
function Notes({
  notes,
  canWork,
  saving,
  failed,
  onSave,
}: {
  notes: string;
  canWork: boolean;
  saving: boolean;
  failed: boolean;
  onSave: (notes: string) => Promise<void>;
}) {
  // What is typed and not saved yet; null shows the saved notes, so changes from others arrive.
  const [draft, setDraft] = useState<string | null>(null);
  const changed = draft !== null && draft !== notes;
  const save = async () => {
    if (!changed) {
      setDraft(null);
      return;
    }
    await onSave(draft).then(
      () => setDraft(null),
      () => undefined,
    );
  };

  if (!canWork) {
    return (
      <Card title="Notes">
        {notes ? (
          <p className="m-0 py-1 text-[14px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {notes}
          </p>
        ) : (
          <Empty>No notes yet.</Empty>
        )}
      </Card>
    );
  }
  return (
    <Card
      title="Notes"
      more={
        changed ? (
          <button
            type="button"
            className="btn btn-ink btn-small"
            disabled={saving}
            // Keeps focus in the notes, so their blur does not save them a second time.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void save()}
          >
            {saving ? "Saving" : "Save"}
          </button>
        ) : undefined
      }
    >
      <Field>
        <FieldLabel className="sr-only">Notes</FieldLabel>
        <Textarea
          rows={6}
          maxLength={NOTES_MAX}
          value={draft ?? notes}
          onValueChange={(next) => setDraft(next)}
          onBlur={() => void save()}
          placeholder="What it is for, links, what done looks like."
          className="control !h-auto min-h-[150px] resize-y py-3 leading-relaxed"
        />
      </Field>
      {failed && changed ? (
        <p role="alert" className="m-0 mt-2 text-[13px] font-medium text-bad">
          Could not save the notes. Try again.
        </p>
      ) : (
        (draft ?? notes).length > NOTES_MAX - 1000 && (
          <p className="m-0 mt-2 text-[13px] text-muted tabular-nums">
            {(draft ?? notes).length.toLocaleString()} of {NOTES_MAX.toLocaleString()} characters
          </p>
        )
      )}
    </Card>
  );
}

/** A task's steps, each opening its own page, and a field for a new one on a top-level task. */
function Subtasks({ task }: { task: TaskPageData }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const create = useMutation(
    orpc.task.create.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(),
    }),
  );
  const open = task.subtasks.filter((one) => !isClosed(one.status)).length;
  // Subtasks have no subtasks of their own: one level deep.
  const canAdd = task.canWork && task.parent === null;

  return (
    <Card
      title="Subtasks"
      count={task.subtasks.length > 0 ? `${open} open of ${task.subtasks.length}` : undefined}
    >
      {task.subtasks.length === 0 ? (
        <Empty>No subtasks yet.</Empty>
      ) : (
        <ul className="m-0 list-none p-0">
          {task.subtasks.map((one) => (
            <Row key={one.id}>
              <div className="min-w-0 flex-1 truncate text-[14px] font-medium">
                <span className="mr-1.5 text-muted tabular-nums">#{one.number}</span>
                {!isClosed(one.status) && <PriorityMark priority={one.priority} />}
                <Link
                  to="/tasks/$taskId"
                  params={{ taskId: one.id }}
                  className={`text-inherit no-underline hover:underline ${isClosed(one.status) ? "text-muted line-through" : ""}`}
                >
                  {one.title}
                </Link>
              </div>
              <TaskStatusPill status={one.status} />
            </Row>
          ))}
        </ul>
      )}
      {canAdd && (
        <form
          className="mt-2 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = title.trim();
            if (!trimmed) {
              return;
            }
            create.mutate({ title: trimmed, parentId: task.id }, { onSuccess: () => setTitle("") });
          }}
        >
          <Field className="min-w-0 flex-1">
            <FieldLabel className="sr-only">New subtask</FieldLabel>
            <Input
              value={title}
              onValueChange={(value) => setTitle(value)}
              placeholder="Add a subtask"
              maxLength={500}
              className="control !h-10 !text-[14px]"
            />
          </Field>
          <button
            type="submit"
            className="btn btn-ink btn-round !size-10"
            aria-label="Add subtask"
            disabled={create.isPending || !title.trim()}
          >
            <Icon name="plus" size={18} color="var(--bw-on-ink)" />
          </button>
        </form>
      )}
      {create.isError && (
        <p role="alert" className="m-0 mt-2 text-[13px] font-medium text-bad">
          Could not add it. Try again.
        </p>
      )}
    </Card>
  );
}

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** A `YYYY-MM-DD` day as words, read as the day itself, whatever the time zone. */
function formatDay(day: string) {
  return dayFormat.format(new Date(`${day}T00:00:00Z`));
}

function Card({
  title,
  count,
  more,
  children,
}: {
  title: string;
  count?: number | string;
  more?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="glass glass-card px-5 py-4">
      <h2 className="m-0 mb-2 flex min-h-8 items-center gap-2 text-[14px] font-semibold">
        {title}
        {count !== undefined && <span className="font-medium text-muted">{count}</span>}
        {more && <span className="ml-auto text-[13px] font-medium">{more}</span>}
      </h2>
      {children}
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return (
    <li className="flex min-h-11 items-center gap-3 border-t border-line py-2 first:border-t-0">
      {children}
    </li>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-10 items-baseline gap-3 border-t border-line py-2 text-[14px] first:border-t-0">
      <dt className="w-[84px] flex-none text-[13px] text-muted">{label}</dt>
      <dd className="m-0 min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="m-0 py-3 text-[14px] text-muted">{children}</p>;
}

function TaskMissing() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This task is not here</p>
      <p className="mt-1.5 mb-4 text-[15px] text-muted">
        It may have been removed, or it is on a project you are not on.
      </p>
      <Link to="/my-work" className="btn btn-glass btn-small text-ink no-underline">
        My work
      </Link>
    </div>
  );
}
