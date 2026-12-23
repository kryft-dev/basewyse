// A task in full (docs/ux/README.md sections 7 "Detail page" and 9 "Task"): a reading column
// (title, notes, subtasks, activity) and the properties rail on the right. Used by the task page
// and by the Inbox's right pane. Where the pane is narrow (the Inbox split, a phone) the rail's
// main properties sit as one line of capsules under the title and the rest opens in a sheet.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouteContext, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { age, dueDay, taskKey } from "#/lib/format.ts";
import { hrefFor } from "#/lib/objects.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import {
  dueWords,
  patchTaskCaches,
  refreshWork,
  taskMenu,
  useTaskActions,
} from "#/lib/task-actions.tsx";
import type { TaskActions, TaskLike } from "#/lib/task-actions.tsx";
import { isClosed, priorityWords, statusWords } from "#/lib/tasks.ts";
import { Button } from "#/ui/button.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { HrefLink } from "#/ui/href-link.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { PropRow, Rail, RailFoot, RailLabel } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";
import { Sheet } from "#/ui/pane.tsx";
import { Avatar, AvatarStack } from "#/ui/people.tsx";
import { Priority, Status } from "#/ui/status.tsx";
import { toast } from "#/ui/toast.tsx";

import { QuickAdd } from "./quick-add.tsx";
import type { QuickAddHandle } from "./quick-add.tsx";

export type TaskPage = Awaited<ReturnType<typeof client.task.get>>;

const DATE = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** The task's query, shared by the page, the peek and the Inbox pane. */
export const taskQuery = (id: string) => orpc.task.get.queryOptions({ input: { id } });

/** The task as the reading column and rail show it, with its loading and missing states. */
export function TaskView({
  taskId,
  subtaskKey,
  titleRef,
}: {
  taskId: string;
  /** The key that focuses "Add a subtask" (C on the task page). None in the Inbox pane. */
  subtaskKey?: string;
  /** For R (rename) on the task page. */
  titleRef?: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const task = useQuery(taskQuery(taskId));
  if (task.isPending) {
    return <TaskSkeleton />;
  }
  if (task.isError || !task.data) {
    return (
      <div className="mx-auto max-w-[700px] px-8 py-16">
        <EmptyState next={<Link to="/my-work">Back to My work</Link>}>
          This task is gone, or not yours to see.
        </EmptyState>
      </div>
    );
  }
  return <TaskBody task={task.data} subtaskKey={subtaskKey} titleRef={titleRef} />;
}

function TaskSkeleton() {
  return (
    <div className="mx-auto flex max-w-[700px] flex-col gap-4 px-8 py-10" aria-busy="true">
      <div className="h-7 w-2/3 rounded-[10px] bg-tint" />
      <div className="h-4 w-full rounded-[8px] bg-hover" />
      <div className="h-4 w-4/5 rounded-[8px] bg-hover" />
    </div>
  );
}

function TaskBody({
  task,
  subtaskKey,
  titleRef,
}: {
  task: TaskPage;
  subtaskKey?: string;
  titleRef?: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const actions = useTaskActions();
  const [sheet, setSheet] = useState(false);
  return (
    <div className="@container flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-auto">
        <article className="mx-auto max-w-[720px] px-8 pt-8 pb-32 max-md:px-4 max-md:pt-4">
          {task.parent && (
            <Link
              to="/tasks/$taskId"
              params={{ taskId: task.parent.id }}
              className="mb-2 inline-flex items-center gap-1.5 rounded-full text-sm text-muted no-underline hover:text-ink"
            >
              <span className="font-mono text-xs text-faint">{taskKey(task.parent.number)}</span>
              Subtask of {task.parent.title}
            </Link>
          )}
          <TitleField key={task.title} task={task} actions={actions} titleRef={titleRef} />
          <InlineProps task={task} actions={actions} onMore={() => setSheet(true)} />
          {task.sourceMessage && (
            <Link
              to="/channels/$channelId"
              params={{ channelId: task.sourceMessage.channelId }}
              search={{ messageId: task.sourceMessage.id }}
              className="my-2 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"
            >
              <Glyph name="chat" size={14} />
              Open source message
            </Link>
          )}
          <NotesField task={task} />
          {!task.parent && <Subtasks task={task} actions={actions} subtaskKey={subtaskKey} />}
          <Activity task={task} />
        </article>
      </div>
      <div className="hidden @[920px]:flex">
        <TaskRail task={task} actions={actions} />
      </div>
      {sheet && (
        <Sheet label={`Properties of ${taskKey(task.number)}`} onClose={() => setSheet(false)}>
          <div className="max-h-[70vh] overflow-auto px-3 pb-4 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:shadow-none">
            <TaskRail task={task} actions={actions} />
          </div>
        </Sheet>
      )}
    </div>
  );
}

// ---- Title and notes -----------------------------------------------------------------------------

/** A textarea that grows with its text. */
function useAutosize(ref: React.RefObject<HTMLTextAreaElement | null>, value: string) {
  useEffect(() => {
    const element = ref.current;
    if (element) {
      element.style.height = "0px";
      element.style.height = `${element.scrollHeight}px`;
    }
  }, [ref, value]);
}

function TitleField({
  task,
  actions,
  titleRef,
}: {
  task: TaskPage;
  actions: TaskActions;
  titleRef?: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = titleRef ?? own;
  // Keyed by the title (below), so a change from elsewhere starts the field over.
  const [draft, setDraft] = useState(task.title);
  useAutosize(ref, draft);
  const save = () => {
    if (draft.trim() && draft.trim() !== task.title) {
      actions.rename(task, draft);
    } else {
      setDraft(task.title);
    }
  };
  return (
    <h1 className="m-0 mb-3">
      <textarea
        ref={ref}
        value={draft}
        rows={1}
        readOnly={!task.canEdit}
        aria-label="Title"
        maxLength={500}
        onChange={(event) => setDraft(event.target.value.replaceAll("\n", " "))}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDraft(task.title);
            requestAnimationFrame(() => ref.current?.blur());
          }
        }}
        className="block w-full resize-none overflow-hidden rounded-[10px] border-0 bg-transparent p-0 font-[inherit] text-xl leading-[1.25] font-semibold tracking-[-0.02em] text-ink outline-none focus-visible:bg-hover"
      />
    </h1>
  );
}

function NotesField({ task }: { task: TaskPage }) {
  const queryClient = useQueryClient();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(task.notes);
  const saved = useRef(task.notes);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // Take the server's notes when someone else changed them and this field is not being edited.
    if (document.activeElement !== ref.current) {
      setDraft(task.notes);
      saved.current = task.notes;
    }
  }, [task.notes]);
  useAutosize(ref, draft);

  const save = (notes: string) => {
    clearTimeout(timer.current);
    if (notes === saved.current) {
      return;
    }
    const before = saved.current;
    saved.current = notes;
    const rollback = patchTaskCaches(queryClient, new Map([[task.id, { notes }]]));
    client.task.update({ id: task.id, notes }).then(
      () => refreshWork(queryClient),
      () => {
        rollback();
        saved.current = before;
        toast({ message: "Couldn't save the notes. Your text is still here.", tone: "bad" });
      },
    );
  };

  if (!task.canEdit && !task.notes) {
    return null;
  }
  return (
    <textarea
      ref={ref}
      value={draft}
      readOnly={!task.canEdit}
      aria-label="Notes"
      placeholder="Add notes…"
      maxLength={20_000}
      onChange={(event) => {
        const value = event.target.value;
        setDraft(value);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => save(value), 700);
      }}
      onBlur={() => save(draft)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          save(draft);
          event.currentTarget.blur();
        }
      }}
      className="mt-2 block min-h-[48px] w-full resize-none overflow-hidden rounded-[10px] border-0 bg-transparent p-0 font-[inherit] text-[14.5px] leading-[1.6] text-ink outline-none placeholder:text-faint"
    />
  );
}

// ---- Properties ----------------------------------------------------------------------------------

/** Under the title where the rail does not fit: status, priority, due, people, and More. */
function InlineProps({
  task,
  actions,
  onMore,
}: {
  task: TaskPage;
  actions: TaskActions;
  onMore: () => void;
}) {
  const due = dueDay(task.dueOn, { closed: isClosed(task.status) });
  const pill =
    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-glass-hover px-3 font-[inherit] text-sm text-ink shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover disabled:cursor-default";
  return (
    <div className="mb-3 flex flex-wrap gap-1.5 @[920px]:hidden">
      <button
        type="button"
        className={pill}
        disabled={!task.canWork}
        aria-label="Status: change"
        onClick={(event) => actions.pickStatus([task], event.currentTarget)}
      >
        <Status status={task.status} label="" /> {statusWords[task.status]}
      </button>
      <button
        type="button"
        className={pill}
        disabled={!task.canEdit}
        aria-label="Priority: change"
        onClick={(event) => actions.pickPriority([task], event.currentTarget)}
      >
        <Priority priority={task.priority} label="" /> {priorityWords[task.priority]}
      </button>
      <button
        type="button"
        className={pill}
        data-tone={due.tone}
        disabled={!task.canEdit}
        aria-label="Due: change"
        onClick={(event) => actions.pickDue([task], event.currentTarget)}
      >
        <Glyph name="clock" size={13} />
        <span
          className={due.tone === "late" ? "text-bad" : due.tone === "soon" ? "text-wait-ink" : ""}
        >
          {task.dueOn ? dueWords(task.dueOn) : "No due day"}
        </span>
      </button>
      <button
        type="button"
        className={pill}
        disabled={!task.canEdit}
        aria-label="Assignee: change"
        onClick={(event) => actions.pickAssignee([task], event.currentTarget)}
      >
        {task.assignees.length > 0 ? (
          <AvatarStack names={task.assignees.map((one) => one.name)} />
        ) : (
          <Glyph name="people" size={13} />
        )}
        {task.assignees.length === 1
          ? task.assignees[0]?.name
          : task.assignees.length === 0
            ? "Open to anyone"
            : `${task.assignees.length} people`}
      </button>
      <button type="button" className={pill} onClick={onMore}>
        <Glyph name="more" size={13} /> All properties
      </button>
    </div>
  );
}

function Person({ name, hint }: { name: string; hint?: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={name} size="sm" title={false} />
      <span className="truncate">{name}</span>
      {hint && <span className="text-sm text-faint">{hint}</span>}
    </span>
  );
}

/** The properties rail: state, people, where, linked, and who made it. */
export function TaskRail({ task, actions }: { task: TaskPage; actions: TaskActions }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { me } = useRouteContext({ from: "/_app" });
  const due = dueDay(task.dueOn, { closed: isClosed(task.status) });
  const edit = task.canEdit;
  const clientHref = task.company ? hrefFor(router, "client", { id: task.company.id }) : undefined;
  const mayShow = can(me, "task.client_visible") && Boolean(task.company) && edit;

  const setClientVisible = (clientVisible: boolean) => {
    const rollback = patchTaskCaches(queryClient, new Map([[task.id, { clientVisible }]]));
    client.task.update({ id: task.id, clientVisible }).then(
      () => {
        refreshWork(queryClient);
        toast(
          clientVisible
            ? `${task.company?.name} sees ${taskKey(task.number)} in the portal`
            : `Hidden from the portal`,
        );
      },
      () => {
        rollback();
        toast({ message: "Couldn't change what the client sees.", tone: "bad" });
      },
    );
  };

  return (
    <Rail>
      <PropRow
        label="Status"
        keys={task.canWork ? "s" : undefined}
        onPick={task.canWork ? (anchor) => actions.pickStatus([task], anchor) : undefined}
      >
        <Status status={task.status} label="" /> {statusWords[task.status]}
      </PropRow>
      <PropRow
        label="Priority"
        keys={edit ? "p" : undefined}
        onPick={edit ? (anchor) => actions.pickPriority([task], anchor) : undefined}
      >
        <Priority priority={task.priority} label="" /> {priorityWords[task.priority]}
      </PropRow>
      <PropRow
        label="Due"
        keys={edit ? "d" : undefined}
        empty="No due day"
        onPick={edit ? (anchor) => actions.pickDue([task], anchor) : undefined}
      >
        {task.dueOn && (
          <span
            className={
              due.tone === "late" ? "text-bad" : due.tone === "soon" ? "text-wait-ink" : ""
            }
          >
            {dueWords(task.dueOn)}
            {due.tone === "late" && ` · ${due.label}`}
          </span>
        )}
      </PropRow>

      <RailLabel>People</RailLabel>
      <PropRow
        label="Assignee"
        keys={edit ? "a" : undefined}
        empty="Open to anyone"
        onPick={edit ? (anchor) => actions.pickAssignee([task], anchor) : undefined}
      >
        {task.assignees.length > 0 && (
          <span className="flex min-w-0 flex-col gap-1 py-0.5">
            {task.assignees.map((one) => (
              <Person key={one.id} name={one.name} />
            ))}
          </span>
        )}
      </PropRow>
      <PropRow
        label="Reviewer"
        empty="No reviewer"
        onPick={edit ? (anchor) => actions.pickReviewer(task, anchor) : undefined}
      >
        {task.reviewer && <Person name={task.reviewer.name} />}
      </PropRow>

      <RailLabel>Where</RailLabel>
      {task.company && (
        <PropRow label="Client">
          {clientHref ? (
            <HrefLink href={clientHref} className="truncate text-ink no-underline hover:underline">
              {task.company.name}
            </HrefLink>
          ) : (
            <span className="truncate">{task.company.name}</span>
          )}
        </PropRow>
      )}
      <PropRow label="Project" empty="No project">
        {task.project && (
          <Link
            to="/projects/$projectId"
            params={{ projectId: task.project.id }}
            className="truncate text-ink no-underline hover:underline"
          >
            {task.project.name}
          </Link>
        )}
      </PropRow>
      {task.parent && (
        <PropRow label="Parent">
          <Link
            to="/tasks/$taskId"
            params={{ taskId: task.parent.id }}
            className="truncate text-ink no-underline hover:underline"
          >
            <span className="mr-1.5 font-mono text-xs text-faint">
              {taskKey(task.parent.number)}
            </span>
            {task.parent.title}
          </Link>
        </PropRow>
      )}
      {task.company && (
        <PropRow label="Client sees">
          {mayShow ? (
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={task.clientVisible}
                onChange={(event) => setClientVisible(event.target.checked)}
                className="size-3.5 accent-[var(--color-ink)]"
              />
              {task.clientVisible ? "Title and status in the portal" : "Nothing"}
            </label>
          ) : task.clientVisible ? (
            "Title and status in the portal"
          ) : (
            <span className="text-faint">Nothing</span>
          )}
        </PropRow>
      )}

      {task.channels.length > 0 && (
        <>
          <RailLabel>Linked</RailLabel>
          {task.channels.map((one) => (
            <PropRow key={one.id} label={one.kind === "client" ? "Client chat" : "Channel"}>
              <Link
                to="/channels/$channelId"
                params={{ channelId: one.id }}
                className="inline-flex items-center gap-1.5 truncate text-ink no-underline hover:underline"
              >
                <Glyph name="chat" size={13} />
                {task.project?.name ?? "Project"}
                {one.kind === "client" ? " · client" : ""}
              </Link>
            </PropRow>
          ))}
        </>
      )}

      <RailFoot>
        Created by <b>{task.createdByName}</b> · {DATE.format(task.createdAt)}
        {task.completedAt && (
          <>
            <br />
            {task.status === "wont_do" ? "Closed" : "Done"} · {DATE.format(task.completedAt)}
          </>
        )}
      </RailFoot>
    </Rail>
  );
}

// ---- Subtasks ------------------------------------------------------------------------------------

function Subtasks({
  task,
  actions,
  subtaskKey,
}: {
  task: TaskPage;
  actions: TaskActions;
  subtaskKey?: string;
}) {
  const add = useRef<QuickAddHandle>(null);
  const done = task.subtasks.filter((one) => one.status === "done").length;
  const total = task.subtasks.length;
  if (total === 0 && !task.canEdit) {
    return null;
  }
  return (
    <section className="mt-8" aria-label="Subtasks">
      <h2 className="m-0 mb-2 flex items-center gap-2.5 text-base font-semibold">
        Subtasks
        {total > 0 && (
          <>
            <span className="font-normal text-faint tabular-nums">
              {done} of {total}
            </span>
            <span
              className="h-1 w-16 overflow-hidden rounded-full bg-tint"
              role="progressbar"
              aria-valuenow={done}
              aria-valuemax={total}
              aria-label="Subtasks done"
            >
              <span
                className="block h-full rounded-full bg-ink transition-[width]"
                style={{ width: `${(done / total) * 100}%` }}
              />
            </span>
          </>
        )}
      </h2>
      <div className="-mx-[22px]">
        {task.subtasks.map((one) => (
          <SubtaskRow key={one.id} task={one} actions={actions} canWork={task.canEdit} />
        ))}
      </div>
      {task.canEdit && (
        <QuickAdd
          ref={add}
          parentId={task.id}
          keys={subtaskKey}
          title="New subtask"
          placeholder="Add a subtask…"
          className="-mx-3 mt-1"
        />
      )}
    </section>
  );
}

function SubtaskRow({
  task,
  actions,
  canWork,
}: {
  task: TaskLike & { status: TaskPage["status"]; assignees: TaskPage["assignees"] };
  actions: TaskActions;
  canWork: boolean;
}) {
  const due = dueDay(task.dueOn, { closed: isClosed(task.status) });
  const [hover, setHover] = useState(false);
  return (
    <div
      className="bw-row"
      data-task-id={task.id}
      data-hover={hover ? true : undefined}
      data-dim={isClosed(task.status) ? true : undefined}
      data-due-tone={due.tone}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onContextMenu={contextMenu(() => taskMenu(actions, [task]))}
    >
      <span className="k">{taskKey(task.number)}</span>
      <button
        type="button"
        className="ld cursor-pointer border-0 bg-transparent p-0"
        disabled={!canWork}
        aria-label={
          task.status === "done"
            ? `Reopen ${taskKey(task.number)}`
            : `Mark ${taskKey(task.number)} done`
        }
        title={task.status === "done" ? "Reopen" : "Mark done"}
        onClick={() => actions.setStatus([task], task.status === "done" ? "to_do" : "done")}
      >
        <Status status={task.status} label="" />
      </button>
      <Link
        to="/tasks/$taskId"
        params={{ taskId: task.id }}
        className="t text-ink no-underline hover:underline"
      >
        {task.title}
      </Link>
      <span className="sub" />
      <span className="d">{due.label}</span>
      <span className="tl">
        {task.assignees.length > 0 && <AvatarStack names={task.assignees.map((one) => one.name)} />}
      </span>
    </div>
  );
}

// ---- Activity ------------------------------------------------------------------------------------

function Line({ children, when }: { children: ReactNode; when: Date }) {
  return (
    <li className="flex items-center gap-2.5 py-1.5 text-sm text-muted">
      {children}
      <span className="ml-auto text-xs text-faint tabular-nums" title={when.toLocaleString()}>
        {age(when)}
      </span>
    </li>
  );
}

function Activity({ task }: { task: TaskPage }) {
  const channel = task.channels.find((one) => one.kind === "project") ?? task.channels[0];
  return (
    <section className="mt-10" aria-label="Activity">
      <h2 className="m-0 mb-2 text-base font-semibold">Activity</h2>
      <ul className="m-0 list-none p-0">
        <Line when={task.createdAt}>
          <Avatar name={task.createdByName} size="sm" title={false} />
          <span>
            <b className="font-medium text-ink">{task.createdByName}</b> created the task
          </span>
        </Line>
        {task.completedAt && (
          <Line when={task.completedAt}>
            <Status status={task.status} label="" />
            <span>{task.status === "wont_do" ? "Closed as won't do" : "Marked done"}</span>
          </Line>
        )}
      </ul>
      {channel && (
        <p className="mt-4 mb-0 text-sm text-muted">
          Talk it over in{" "}
          <Link
            to="/channels/$channelId"
            params={{ channelId: channel.id }}
            className="font-medium text-ink no-underline hover:underline"
          >
            {task.project?.name ?? "the project"}’s channel
          </Link>
          .
        </p>
      )}
    </section>
  );
}

/** "Mark done" or "Reopen": the task page's one primary action. */
export function DoneButton({ task, actions }: { task: TaskPage; actions: TaskActions }) {
  if (!task.canWork) {
    return null;
  }
  return isClosed(task.status) ? (
    <Button icon="undo" onClick={() => actions.setStatus([task], "to_do")}>
      Reopen
    </Button>
  ) : (
    <Button tone="primary" icon="check" keys="e" onClick={() => actions.setStatus([task], "done")}>
      Mark done
    </Button>
  );
}
