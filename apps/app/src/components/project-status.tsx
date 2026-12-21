// A project's status (CONTEXT.md: Project status) as words and as a small rounded pill.
export const statusWords = { active: "Active", on_hold: "On hold", done: "Done" } as const;

/** A project's status as a small rounded pill. */
export function StatusPill({ status }: { status: keyof typeof statusWords }) {
  const tone =
    status === "active"
      ? "bg-[rgb(43_163_107/0.14)] text-[#1E7A4F]"
      : status === "on_hold"
        ? "bg-[rgb(242_84_45/0.14)] text-accent-ink"
        : "bg-[rgb(20_20_22/0.07)] text-muted";
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ${tone}`}
    >
      {statusWords[status]}
    </span>
  );
}
