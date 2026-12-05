// A project's status (CONTEXT.md: Project status) as words and as a small rounded pill.
export const statusWords = { active: "Active", on_hold: "On hold", done: "Done" } as const;

/** A project's status as a small rounded pill. */
export function StatusPill({ status }: { status: keyof typeof statusWords }) {
  const tone =
    status === "active"
      ? "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good"
      : status === "on_hold"
        ? "bg-[rgb(var(--bw-bad-rgb)/0.14)] text-bad"
        : "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-muted";
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ${tone}`}
    >
      {statusWords[status]}
    </span>
  );
}
