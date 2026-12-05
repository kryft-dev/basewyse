// Production on the web (docs/adr/0018-production.md): stages, deliverables, brand kits, assets,
// render runs with their costs, and approvals. Liquid Glass, rounded everywhere (ADR 0013).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { client } from "#/lib/orpc.ts";

export const STAGES = [
  "brief",
  "script",
  "storyboard",
  "assets",
  "preview",
  "approval",
  "final_render",
  "delivered",
] as const;
export type Stage = (typeof STAGES)[number];

export const stageWords: Record<Stage, string> = {
  brief: "Brief",
  script: "Script",
  storyboard: "Storyboard",
  assets: "Assets",
  preview: "Preview",
  approval: "Approval",
  final_render: "Final render",
  delivered: "Delivered",
};

export const formatWords = {
  reel: "Reel",
  edit: "Edit",
  promo: "Promo",
  product: "Product",
  episode: "Episode",
  clip: "Clip",
  other: "Other",
} as const;

const FORMATS = ["reel", "edit", "promo", "product", "episode", "clip", "other"] as const;
/** A format picked in a form, or a reel. */
export const asFormat = (value: string) => FORMATS.find((one) => one === value) ?? "reel";

export const ASSET_KINDS = [
  "music",
  "sfx",
  "font",
  "video",
  "image",
  "audio",
  "document",
  "other",
] as const;
/** An asset kind picked in a form, or other. */
export const asKind = (value: string) => ASSET_KINDS.find((one) => one === value) ?? "other";

export const runStatusWords = {
  queued: "Queued",
  running: "Running",
  succeeded: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
} as const;

export const approvalWords = {
  pending: "Waiting",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
} as const;

/** A titled glass card, as the other pages use. */
export function Card({
  title,
  children,
  aside,
  className = "",
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={`glass glass-card flex flex-col gap-4 p-6 ${className}`}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A small rounded label. `tone` picks its colour. */
export function Pill({
  children,
  tone = "plain",
}: {
  children: ReactNode;
  tone?: "plain" | "good" | "bad" | "wait" | "ink";
}) {
  const tones = {
    plain: "bg-surface/70 text-ink",
    good: "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good",
    bad: "bg-[rgb(var(--bw-bad-rgb)/0.12)] text-bad",
    wait: "bg-[rgb(var(--bw-wait-rgb)/0.18)] text-wait",
    ink: "bg-ink text-on-ink",
  } as const;
  return (
    <span
      className={`inline-flex h-7 items-center gap-1 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

/** Where a production is: each stage as a rounded step, those done filled in. */
export function StageTrack({ stage, onPick }: { stage: Stage; onPick?: (stage: Stage) => void }) {
  const at = STAGES.indexOf(stage);
  return (
    <ol aria-label="Stages" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {STAGES.map((one, index) => {
        const state = index < at ? "done" : index === at ? "now" : "later";
        const look =
          state === "now"
            ? "bg-accent text-[var(--bw-on-accent)] shadow-[0_6px_18px_var(--bw-accent-glow)]"
            : state === "done"
              ? "bg-ink text-on-ink"
              : "bg-surface/60 text-muted";
        const body = (
          <>
            <span className="tabular-nums opacity-70">{index + 1}</span>
            {stageWords[one]}
          </>
        );
        return (
          <li key={one} aria-current={state === "now" ? "step" : undefined}>
            {onPick ? (
              <button
                type="button"
                onClick={() => onPick(one)}
                className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[13px] font-semibold ${look}`}
              >
                {body}
              </button>
            ) : (
              <span
                className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold ${look}`}
              >
                {body}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Bytes in the unit a person reads: 12 KB, 3.4 MB. */
export function formatBytes(bytes: number) {
  if (bytes < 1000) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** Saves a file the API handed back, under its own name. */
export function saveFile(file: File, name = file.name) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Downloads an asset. */
export const downloadAsset = (id: string, name: string) =>
  client.asset.file({ id }).then((file) => saveFile(file, name));

interface ApprovalItem {
  id: string;
  title: string;
  kind: "preview" | "step" | "other";
  project: { id: string; name: string } | null;
  requestedBy: { name: string };
}

/** Approvals that name the member, in their Inbox: approve or reject right there. */
export function ApprovalsForYou({ approvals }: { approvals: ReadonlyArray<ApprovalItem> }) {
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (input: { id: string; decision: "approved" | "rejected" }) =>
      client.approval.decide(input),
    onSettled: () => queryClient.invalidateQueries(),
  });
  if (approvals.length === 0) {
    return null;
  }
  return (
    <Card title={`Approvals for you · ${approvals.length}`}>
      <ul className="m-0 list-none p-0">
        {approvals.map((one, index) => (
          <li
            key={one.id}
            className={`flex flex-wrap items-center gap-2 py-3 ${index === 0 ? "" : "border-t border-line"}`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[15px] font-semibold">{one.title}</span>
              <span className="text-[13px] text-muted">
                {one.project ? (
                  <Link
                    to="/production/$projectId"
                    params={{ projectId: one.project.id }}
                    className="text-ink"
                  >
                    {one.project.name}
                  </Link>
                ) : (
                  "No production"
                )}{" "}
                · asked by {one.requestedBy.name}
              </span>
            </span>
            <button
              type="button"
              className="btn btn-accent btn-small"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: one.id, decision: "approved" })}
            >
              Approve
            </button>
            <button
              type="button"
              className="btn btn-glass btn-small"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: one.id, decision: "rejected" })}
            >
              Reject
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
