// The list a task was opened from (docs/ux/README.md section 7, "3 of 12 in My work"): inside an
// object, J and K go to the previous and next of that list. Lists set it when they open a task;
// the task page reads it. Kept in memory: a fresh load of a task page has no list behind it.
import { memoryValue } from "./device.ts";

export interface Trail {
  /** The list's name: "My work", "Inbox", "Website rebuild". */
  label: string;
  /** Where Esc goes back to. */
  href: string;
  /** The task ids in the list's order. */
  ids: ReadonlyArray<string>;
}

export const taskTrail = memoryValue<Trail | null>(null);
