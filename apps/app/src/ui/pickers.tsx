// The option sets every task picker shares, numbered as the keys pick them (P then 2 is High).
import type { TaskPriority, TaskStatus } from "#/lib/tasks.ts";

import type { PickerOption } from "./menu.tsx";
import { Priority, priorityLabel, Status, statusKind, statusLabel } from "./status.tsx";

export const statusOptions: ReadonlyArray<PickerOption<TaskStatus>> = (
  ["backlog", "to_do", "doing", "in_review", "done", "wont_do"] as const
).map((status, index) => ({
  value: status,
  label: statusLabel[statusKind[status]],
  icon: <Status status={status} label="" />,
  digit: index + 1,
}));

/** Urgent 1, High 2, Normal 3, Low 4, none 0. */
export const priorityOptions: ReadonlyArray<PickerOption<TaskPriority | "none">> = (
  [
    ["urgent", 1],
    ["high", 2],
    ["normal", 3],
    ["low", 4],
    ["none", 0],
  ] as const
).map(([priority, digit]) => ({
  value: priority,
  label: priorityLabel[priority],
  icon: <Priority priority={priority} label="" />,
  digit,
}));
