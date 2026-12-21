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
