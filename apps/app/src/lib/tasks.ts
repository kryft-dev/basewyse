// Words for a task's status and priority (CONTEXT.md: Status, Priority), for every screen.

export const TASK_STATUSES = ["backlog", "to_do", "doing", "in_review", "done", "wont_do"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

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

export const TASK_PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const priorityWords: Record<TaskPriority, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
};
