// Words for a task's status and priority (CONTEXT.md: Status, Priority), for every screen.
// The phone's copy of apps/app/src/lib/tasks.ts: the phone app does not import from the web app.

import type { InboxItem } from "./api";

export type TaskStatus = InboxItem["status"];
export type TaskPriority = InboxItem["priority"];

export const statusWords: Record<TaskStatus, string> = {
  backlog: "Backlog",
  to_do: "To do",
  doing: "Doing",
  in_review: "In review",
  done: "Done",
  wont_do: "Won't do",
};

/** Done and won't do close a task. */
export const isClosed = (status: TaskStatus) => status === "done" || status === "wont_do";

export const priorityWords: Record<TaskPriority, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
};

const taskStatuses: ReadonlyArray<TaskStatus> = [
  "backlog",
  "to_do",
  "doing",
  "in_review",
  "done",
  "wont_do",
];
export const taskPriorities: ReadonlyArray<TaskPriority> = ["urgent", "high", "normal", "low"];

export function taskStatusChoices(
  task: Pick<InboxItem, "reviewer" | "status"> & { canEdit: boolean },
) {
  if (isClosed(task.status)) {
    return ["to_do"] satisfies ReadonlyArray<TaskStatus>;
  }
  return taskStatuses.filter(
    (status) =>
      status === task.status ||
      ((task.canEdit || status === "doing" || status === "done") &&
        (status !== "in_review" || task.reviewer !== null)),
  );
}

/** Validate the editable calendar day before sending it to the API. */
export function isTaskDueDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const day = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}
