// The figure card the sales dashboard still shows. The Finance dashboard moved to
// routes/_app/finance and components/finance/; this file keeps only what Sales imports.
import type { ReactNode } from "react";

export function Figure({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  tone?: "good" | "warn";
}) {
  return (
    <div
      className={`glass glass-card flex min-h-[124px] flex-col gap-1.5 px-6 py-5 ${tone === "warn" ? "shadow-[var(--bw-glass-shadow),inset_0_0_0_1.5px_rgb(242_84_45/0.45)]" : ""}`}
    >
      <span className="text-sm font-semibold text-muted">{label}</span>
      <span
        className={`text-[28px] leading-tight font-bold tracking-[-0.03em] tabular-nums [overflow-wrap:anywhere] ${tone === "good" ? "text-[#1E7A4F]" : ""}`}
        suppressHydrationWarning
      >
        {value}
      </span>
      {note && <span className="mt-auto text-[13px] text-muted">{note}</span>}
    </div>
  );
}
