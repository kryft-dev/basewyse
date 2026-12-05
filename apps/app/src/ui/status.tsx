// Basewyse's own glyphs (docs/ux/README.md sections 2 and 7): status is a 14 px rounded square
// that fills from the bottom like liquid as work moves; priority is three rungs in a matching
// square, and urgent is a solid red square with "!".
import type { TaskPriority, TaskStatus } from "#/lib/tasks.ts";

/** The statuses a glyph can show. "waiting" is a task waiting on a client contact. */
export type StatusKind = "backlog" | "todo" | "doing" | "review" | "done" | "wontdo" | "waiting";

/** The glyph for an API task status (backlog, to_do, doing, in_review, done, wont_do). */
export const statusKind: Record<TaskStatus, StatusKind> = {
  backlog: "backlog",
  to_do: "todo",
  doing: "doing",
  in_review: "review",
  done: "done",
  wont_do: "wontdo",
};

const isTaskStatus = (status: string): status is TaskStatus => Object.hasOwn(statusKind, status);

export const statusLabel: Record<StatusKind, string> = {
  backlog: "Backlog",
  todo: "To do",
  doing: "Doing",
  review: "In review",
  done: "Done",
  wontdo: "Won't do",
  waiting: "Waiting on client",
};

/** A status glyph. Pass an API status (`to_do`) or a glyph kind (`todo`). */
export function Status({
  status,
  label,
}: {
  status: StatusKind | TaskStatus;
  /** Spoken text; defaults to the status's name. Pass "" when the name is written beside it. */
  label?: string;
}) {
  const kind: StatusKind = isTaskStatus(status) ? statusKind[status] : status;
  const spoken = label ?? statusLabel[kind];
  return (
    <span
      className="bw-status"
      data-s={kind}
      role={spoken ? "img" : undefined}
      aria-label={spoken || undefined}
      aria-hidden={spoken ? undefined : true}
    >
      <svg viewBox="0 0 14 14" width="14" height="14">
        <rect
          className="ring"
          x="1.25"
          y="1.25"
          width="11.5"
          height="11.5"
          rx="4"
          strokeWidth="1.5"
        />
        {kind === "doing" && (
          <rect className="pie" x="3.25" y="7.25" width="7.5" height="3.5" rx="1.6" />
        )}
        {kind === "review" && (
          <rect className="pie" x="3.25" y="4.75" width="7.5" height="6" rx="1.6" />
        )}
        {kind === "done" && (
          <path
            className="mark"
            d="M4.4 7.2l1.8 1.8 3.4-3.6"
            fill="none"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {kind === "wontdo" && (
          <path
            className="mark"
            d="M5 5l4 4M9 5l-4 4"
            fill="none"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        )}
        {kind === "waiting" && (
          <path
            className="mark"
            d="M7 4.3V7l1.8 1.2"
            fill="none"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        )}
      </svg>
    </span>
  );
}

export type PriorityKind = TaskPriority | "none";

export const priorityLabel: Record<PriorityKind, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
  none: "No priority",
};

const rungsOn: Record<PriorityKind, number> = { none: 0, low: 1, normal: 2, high: 3, urgent: 0 };

/** A priority glyph. "none" keeps its lane but draws nothing. */
export function Priority({ priority, label }: { priority: PriorityKind; label?: string }) {
  const on = rungsOn[priority];
  const spoken = label ?? (priority === "none" ? "" : priorityLabel[priority]);
  return (
    <span
      className="bw-prio"
      data-p={priority}
      role={spoken ? "img" : undefined}
      aria-label={spoken || undefined}
      aria-hidden={spoken ? undefined : true}
    >
      <svg viewBox="0 0 14 14" width="14" height="14">
        <rect className="u" x="1.25" y="1.25" width="11.5" height="11.5" rx="4" />
        {priority === "urgent" ? (
          <path className="mark" d="M7 4v3.6M7 9.6v.2" strokeWidth="1.7" strokeLinecap="round" />
        ) : (
          <>
            <rect
              className={`r ${on >= 1 ? "on" : ""}`}
              x="4"
              y="9"
              width="6"
              height="1.8"
              rx=".9"
            />
            <rect
              className={`r ${on >= 2 ? "on" : ""}`}
              x="4"
              y="6.1"
              width="6"
              height="1.8"
              rx=".9"
            />
            <rect
              className={`r ${on >= 3 ? "on" : ""}`}
              x="4"
              y="3.2"
              width="6"
              height="1.8"
              rx=".9"
            />
          </>
        )}
      </svg>
    </span>
  );
}

/** The selected-row check that replaces the priority glyph in its lane. */
export function RowCheck() {
  return (
    <span className="bw-check" role="img" aria-label="Selected">
      <svg
        viewBox="0 0 14 14"
        width="10"
        height="10"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 7.4 5.8 10 11 4.4" />
      </svg>
    </span>
  );
}
