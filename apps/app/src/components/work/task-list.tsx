// The pieces every task list shares: the row with its lanes and right-click menu, the peek, the
// skeleton before the first load, and the helpers that order and open tasks.
import { useQuery } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { dueDay, taskKey } from "#/lib/format.ts";
import type { ListRowProps } from "#/lib/keys/index.ts";
import { taskMenu } from "#/lib/task-actions.tsx";
import type { TaskActions, TaskLike } from "#/lib/task-actions.tsx";
import { isClosed } from "#/lib/tasks.ts";
import type { TaskPriority } from "#/lib/tasks.ts";
import { taskTrail } from "#/lib/trail.ts";
import { Button } from "#/ui/button.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Row } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Peek } from "#/ui/pane.tsx";
import { AvatarStack } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";

import { taskQuery, TaskRail } from "./task-view.tsx";

/** A task as lists show it: what the actions need, and its project. */
export interface ListTask extends TaskLike {
  overdue: boolean;
  project: { id: string; name: string } | null;
}

const RANK: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** Most urgent first, then soonest due (none last), then by number, newest first. */
export function byPriorityThenDue(a: ListTask, b: ListTask): number {
  return (
    RANK[a.priority] - RANK[b.priority] ||
    (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
    b.number - a.number
  );
}

/** Opens a task's page, remembering the list it came from for J and K there. */
export function openTask(
  router: AnyRouter,
  task: { id: string },
  trail: { label: string; href: string; ids: ReadonlyArray<string> },
) {
  taskTrail.set(trail);
  void router.navigate({ to: "/tasks/$taskId", params: { taskId: task.id } });
}

/** One task row: priority, key, status, title, project, due day, people. */
export function TaskRow({
  task,
  rowProps,
  actions,
  targets,
  menuExtra,
  meta,
}: {
  task: ListTask;
  rowProps: ListRowProps;
  actions: TaskActions;
  /** What the right-click menu acts on: the selection when this row is in it. */
  targets: () => ReadonlyArray<ListTask>;
  /** Open and Peek, on top of the menu. */
  menuExtra: ReadonlyArray<MenuEntry>;
  /** The related-object lane; the project's name by default. */
  meta?: ReactNode;
}) {
  return (
    <Row
      {...rowProps}
      data-task-id={task.id}
      onContextMenu={contextMenu(() => taskMenu(actions, targets(), menuExtra))}
      priority={task.priority}
      itemKey={taskKey(task.number)}
      lead={<Status status={task.status} label="" />}
      title={task.title}
      meta={meta === undefined ? (task.project?.name ?? "") : meta}
      due={dueDay(task.dueOn, { closed: isClosed(task.status) })}
      dim={isClosed(task.status)}
      tail={
        task.assignees.length > 0 ? (
          <AvatarStack names={task.assignees.map((one) => one.name)} />
        ) : (
          <span className="text-xs text-faint">Anyone</span>
        )
      }
    />
  );
}

/** Rows of faint bars while a list loads for the first time. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="px-[22px] pt-3">
      {Array.from({ length: rows }, (_one, index) => (
        <div key={index} className="flex h-[38px] items-center gap-3">
          <span className="size-3.5 rounded-[4px] bg-tint" />
          <span className="h-3 w-10 rounded-full bg-hover" />
          <span
            className="h-3 rounded-full bg-tint"
            style={{ width: `${28 + ((index * 17) % 30)}%` }}
          />
        </div>
      ))}
    </div>
  );
}

/** Space on a task row: the task in a solid glass sheet over the list. */
export function TaskPeek({
  taskId,
  onClose,
  onExpand,
  actions,
}: {
  taskId: string;
  onClose: () => void;
  onExpand: () => void;
  actions: TaskActions;
}) {
  const task = useQuery(taskQuery(taskId)).data;
  return (
    <Peek
      itemKey={task ? taskKey(task.number) : undefined}
      title="Task"
      onClose={onClose}
      onExpand={onExpand}
      actions={
        task?.canWork && (
          <>
            {isClosed(task.status) ? (
              <Button icon="undo" onClick={() => actions.setStatus([task], "to_do")}>
                Reopen
              </Button>
            ) : (
              <Button icon="check" keys="e" onClick={() => actions.setStatus([task], "done")}>
                Mark done
              </Button>
            )}
          </>
        )
      }
    >
      {task ? (
        <>
          <h3 className="mt-1 mb-2 text-lg leading-[1.3] font-semibold tracking-[-0.015em]">
            {task.title}
          </h3>
          {task.notes && (
            <p className="mt-0 mb-3 line-clamp-6 text-base leading-[1.55] whitespace-pre-line text-muted">
              {task.notes}
            </p>
          )}
          {task.subtasks.length > 0 && (
            <p className="mt-0 mb-3 flex items-center gap-1.5 text-sm text-muted">
              <Glyph name="task" size={13} />
              {task.subtasks.filter((one) => one.status === "done").length} of{" "}
              {task.subtasks.length} subtasks done
            </p>
          )}
          <div className="-mx-1 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:p-1 [&_.bw-rail]:shadow-none">
            <TaskRail task={task} actions={actions} />
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-3 pt-2" aria-busy="true">
          <span className="h-5 w-3/4 rounded-[8px] bg-tint" />
          <span className="h-3 w-full rounded-full bg-hover" />
        </div>
      )}
    </Peek>
  );
}
