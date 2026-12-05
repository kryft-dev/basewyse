// Deals (CONTEXT.md: Deal, Stage, Pipeline): their money, stages and the dialogs that win or lose one.
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";
import { minorDigitsOf } from "@basewyse/db/currencies";

import { client, orpc } from "#/lib/orpc.ts";

import { Icon } from "./icons.tsx";
import { SubmitButton } from "./submit-button.tsx";
import { useMembershipId } from "./tasks.tsx";

export type Deal = Awaited<ReturnType<ApiClient["deal"]["list"]>>[number];
export type Stage = Deal["stage"];

export type BoardStage = Awaited<ReturnType<ApiClient["pipeline"]["get"]>>["stages"][number];

/** The board's stages and lost reasons (pipeline.get), shared by every view of the pipeline. */
export function usePipeline() {
  return useQuery(orpc.pipeline.get.queryOptions());
}

/** A won deal whose project has started stays where it is. */
export const hasStarted = (deal: Pick<Deal, "outcome" | "project">) =>
  deal.outcome === "won" && deal.project !== null;

/**
 * A stage's tone: won green, lost grey, and open stages darkening from grey to ink as they get
 * likelier to win.
 */
export function stageTone(stage: Pick<Stage, "kind" | "probability">) {
  if (stage.kind === "won") {
    return {
      pill: "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good",
      dot: "bg-[rgb(var(--bw-good-rgb))]",
    };
  }
  if (stage.kind === "lost") {
    return {
      pill: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-muted",
      dot: "bg-[rgb(var(--bw-fg-rgb)/0.18)]",
    };
  }
  if (stage.probability >= 50) {
    return { pill: "bg-ink text-on-ink", dot: "bg-ink" };
  }
  if (stage.probability >= 15) {
    return {
      pill: "bg-[rgb(var(--bw-fg-rgb)/0.14)] text-ink",
      dot: "bg-[rgb(var(--bw-fg-rgb)/0.45)]",
    };
  }
  return {
    pill: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-ink",
    dot: "bg-[rgb(var(--bw-fg-rgb)/0.3)]",
  };
}

/** A deal's stage as a small rounded pill. */
export function StagePill({ stage }: { stage: Stage }) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ${stageTone(stage).pill}`}
    >
      {stage.name}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Money: integer minor units with the currency beside them (ADR 0001).

/** How many minor units a currency has: 2 for USD, 0 for JPY. */
export function minorDigits(currency: string) {
  return minorDigitsOf(currency);
}

/** An amount for people to read. `whole` drops the cents, for cards and totals. */
export function formatMoney(minor: number, currency: string, whole = false) {
  const digits = minorDigits(currency);
  const major = minor / 10 ** digits;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: whole ? 0 : digits,
      maximumFractionDigits: whole ? 0 : digits,
    }).format(major);
  } catch {
    return `${major.toFixed(whole ? 0 : digits)} ${currency}`;
  }
}

/** Reads an amount someone typed, such as "12,500.50", as minor units. Null if it is not one. */
export function toMinor(text: string, currency: string): number | null {
  const cleaned = text.replaceAll(/[\s,]/g, "");
  if (cleaned === "") {
    return 0;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value * 10 ** minorDigits(currency));
}

/** Minor units as the plain number a person would type back, "12500.5". */
export const toMajorText = (minor: number, currency: string) =>
  minor === 0 ? "" : String(minor / 10 ** minorDigits(currency));

/** The sum of some deals, one amount per currency: "$12,000 + €3,000". */
export function totalOf(deals: ReadonlyArray<Pick<Deal, "valueMinor" | "currency">>) {
  const sums = new Map<string, number>();
  for (const deal of deals) {
    sums.set(deal.currency, (sums.get(deal.currency) ?? 0) + deal.valueMinor);
  }
  if (sums.size === 0) {
    return null;
  }
  // The app's TypeScript library predates toSorted, and the array is a fresh copy anyway.
  return [...sums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, minor]) => formatMoney(minor, currency, true))
    .join(" + ");
}

const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayYearFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** A calendar day, `YYYY-MM-DD`, as "18 Dec", with the year when it is not this year. */
export function formatDay(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  return date.getUTCFullYear() === new Date().getUTCFullYear()
    ? dayFormat.format(date)
    : dayYearFormat.format(date);
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

// ---------------------------------------------------------------------------------------------
// Winning and losing

/** A deal about to be won or lost, or null when neither dialog is open. */
export type Closing = { mode: "win" | "lose"; deal: Deal } | null;

type ProjectMode = "create" | "link" | "none";

/**
 * Wins or loses a deal. Winning offers to create the project (CONTEXT.md, Deal): owners and admins
 * start one for the deal's company or link one of its projects, in the same step as the win.
 */
export function CloseDealDialog({
  closing,
  onClose,
  canStartProject,
}: {
  closing: Closing;
  onClose: () => void;
  canStartProject: boolean;
}) {
  return (
    <Dialog
      open={closing !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-30 bg-[rgb(var(--bw-fg-rgb)/0.28)] backdrop-blur-[2px]" />
      <DialogContent className="glass glass-panel fixed top-1/2 left-1/2 z-40 m-0 flex max-h-[calc(100dvh-32px)] w-[min(520px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto !bg-[var(--bw-glass-solid)] p-6 text-ink">
        {closing && (
          <CloseDealForm
            // A fresh form for each deal, so nothing typed for one carries over to the next.
            key={`${closing.mode}:${closing.deal.id}`}
            closing={closing}
            onClose={onClose}
            canStartProject={canStartProject}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CloseDealForm({
  closing,
  onClose,
  canStartProject,
}: {
  closing: NonNullable<Closing>;
  onClose: () => void;
  canStartProject: boolean;
}) {
  const queryClient = useQueryClient();
  const { deal, mode } = closing;
  const offerProject = mode === "win" && canStartProject && deal.project === null;
  const page = useQuery({
    ...orpc.deal.get.queryOptions({ input: { id: deal.id } }),
    enabled: offerProject,
  });
  const companyProjects = page.data?.companyProjects ?? [];
  const me = useMembershipId();
  const alreadyWon = deal.outcome === "won";
  const reasons = usePipeline().data?.lostReasons ?? [];
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [reason, setReason] = useState(alreadyWon ? (deal.closedReason ?? "") : "");
  const [projectMode, setProjectMode] = useState<ProjectMode>(offerProject ? "create" : "none");
  const [projectName, setProjectName] = useState(deal.title);
  const [linkTo, setLinkTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const linkChoice = linkTo ?? companyProjects[0]?.id ?? null;

  const submit = async () => {
    setError(null);
    try {
      if (mode === "lose") {
        if (!reasonId && !reason.trim()) {
          setError("Choose a reason or say why.");
          return;
        }
        await client.deal.lose({
          id: deal.id,
          reason: reason.trim() || undefined,
          lostReasonId: reasonId ?? undefined,
        });
      } else {
        const project =
          !offerProject || projectMode === "none"
            ? undefined
            : projectMode === "link" && linkChoice
              ? { mode: "link" as const, projectId: linkChoice }
              : { mode: "create" as const, name: projectName.trim() || undefined };
        await client.deal.win({ id: deal.id, reason: reason.trim() || undefined, project });
      }
      await queryClient.invalidateQueries();
      onClose();
    } catch {
      setError(
        mode === "lose" ? "Could not mark it lost. Try again." : "Could not win it. Try again.",
      );
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => event.preventDefault()}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="m-0 text-[22px] font-bold tracking-[-0.02em]">
            {mode === "lose" ? "Mark as lost" : alreadyWon ? "Start the project" : "Mark as won"}
          </DialogTitle>
          <DialogDescription className="m-0 text-[15px] text-muted [overflow-wrap:anywhere]">
            {deal.title} · {deal.company.name}
            {deal.valueMinor > 0 ? ` · ${formatMoney(deal.valueMinor, deal.currency, true)}` : ""}
          </DialogDescription>
        </div>
        <DialogClose className="btn btn-glass btn-small btn-round !size-9" aria-label="Close">
          <Icon name="close" size={16} />
        </DialogClose>
      </div>

      {mode === "lose" && reasons.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Lost reason">
          {reasons.map((one) => (
            <label
              key={one.id}
              className="inline-flex h-9 cursor-pointer items-center rounded-full bg-[rgb(var(--bw-fg-rgb)/0.05)] px-3.5 text-sm font-semibold text-muted has-[:checked]:bg-ink has-[:checked]:text-on-ink has-[:focus-visible]:shadow-[var(--bw-focus)]"
            >
              <input
                type="radio"
                name="lost-reason"
                className="sr-only"
                checked={reasonId === one.id}
                onChange={() => setReasonId(one.id)}
              />
              {one.name}
            </label>
          ))}
        </div>
      )}
      {!alreadyWon && (
        <Field>
          <FieldLabel className="label">
            {mode === "lose"
              ? reasons.length > 0
                ? "In a few words (optional)"
                : "Why was it lost?"
              : "Why did we win it? (optional)"}
          </FieldLabel>
          <Input
            required={mode === "lose" && reasons.length === 0}
            maxLength={500}
            value={reason}
            onValueChange={(value) => setReason(value)}
            placeholder={mode === "lose" ? "They went with a cheaper studio" : "Best portfolio"}
            className="control"
          />
        </Field>
      )}

      {offerProject && (
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="label">The project</legend>
          <Choice
            name="project"
            checked={projectMode === "create"}
            onChange={() => setProjectMode("create")}
            title="Start a project"
            text={
              deal.owner.id === me
                ? `For ${deal.company.name}, with you managing it.`
                : `For ${deal.company.name}, with ${deal.owner.name} and you managing it.`
            }
          />
          {projectMode === "create" && (
            <Field className="pl-9">
              <FieldLabel className="sr-only">Project name</FieldLabel>
              <Input
                required
                maxLength={120}
                value={projectName}
                onValueChange={(value) => setProjectName(value)}
                className="control"
              />
            </Field>
          )}
          {companyProjects.length > 0 && (
            <Choice
              name="project"
              checked={projectMode === "link"}
              onChange={() => setProjectMode("link")}
              title="Link an existing project"
              text={`One of ${deal.company.name}'s projects.`}
            />
          )}
          {projectMode === "link" && (
            <div className="flex flex-col gap-1.5 pl-9" role="radiogroup" aria-label="Project">
              {companyProjects.map((project) => (
                <label
                  key={project.id}
                  className="flex cursor-pointer items-center gap-2.5 rounded-[12px] px-3 py-2 text-[15px] has-[:checked]:bg-surface has-[:checked]:font-semibold has-[:checked]:shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.08)]"
                >
                  <input
                    type="radio"
                    name="link-project"
                    className="size-4 accent-[var(--bw-ink)]"
                    checked={linkChoice === project.id}
                    onChange={() => setLinkTo(project.id)}
                  />
                  {project.name}
                </label>
              ))}
            </div>
          )}
          <Choice
            name="project"
            checked={projectMode === "none"}
            onChange={() => setProjectMode("none")}
            title="No project yet"
            text="Start it from the deal later."
          />
        </fieldset>
      )}
      {mode === "win" && !canStartProject && (
        <p className="m-0 text-[13px] text-muted">
          An owner or admin starts the project for a won deal.
        </p>
      )}

      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <SubmitButton
          className={mode === "lose" ? "btn btn-ink" : "btn btn-accent"}
          onSubmit={submit}
        >
          {mode === "lose" ? "Mark as lost" : alreadyWon ? "Start the project" : "Mark as won"}
        </SubmitButton>
      </div>
    </form>
  );
}

/** One radio choice as a rounded row with a title and a line of explanation. */
function Choice({
  name,
  checked,
  onChange,
  title,
  text,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  text: string;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 ${checked ? "border-[var(--bw-glass-border)] bg-surface shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.08)]" : "border-transparent bg-[rgb(var(--bw-fg-rgb)/0.04)]"}`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="mt-0.5 size-4 flex-none accent-[var(--bw-ink)]"
      />
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] font-semibold">{title}</span>
        <span className="text-[13px] text-muted">{text}</span>
      </span>
    </label>
  );
}

/**
 * Moves a deal from a menu: the keyboard's way to do what dragging does on the board. Won and lost
 * open their dialogs through `onMove`.
 */
export function MoveMenu({
  deal,
  onMove,
  trigger,
  triggerClassName,
}: {
  deal: Deal;
  onMove: (stage: Stage) => void;
  trigger: ReactNode;
  triggerClassName: string;
}) {
  const stages = usePipeline().data?.stages ?? [];
  const won = stages.find((one) => one.kind === "won");
  const lost = stages.find((one) => one.kind === "lost");
  return (
    <Menu>
      <MenuTrigger className={triggerClassName} aria-label={`Move “${deal.title}”`}>
        {trigger}
      </MenuTrigger>
      <MenuContent
        side="bottom"
        align="end"
        sideOffset={8}
        collisionPadding={16}
        className="glass glass-card z-20 min-w-[200px] !bg-[var(--bw-glass-solid)] p-1.5"
      >
        <MenuGroup>
          <MenuGroupLabel className="px-3 pt-2 pb-1.5 text-[13px] font-semibold text-muted">
            Move to
          </MenuGroupLabel>
          {stages.flatMap((stage) =>
            stage.kind !== "open" || stage.id === deal.stage.id
              ? []
              : [
                  <MenuItem
                    key={stage.id}
                    value={stage.id}
                    className="menu-item"
                    onSelect={() => onMove(stage)}
                  >
                    {stage.name}
                  </MenuItem>,
                ],
          )}
        </MenuGroup>
        <MenuSeparator className="mx-2 my-1 h-px bg-[var(--bw-line)]" />
        {won && deal.outcome !== "won" && (
          <MenuItem value="won" className="menu-item" onSelect={() => onMove(won)}>
            <Icon name="check" size={15} />
            {won.name}…
          </MenuItem>
        )}
        {lost && deal.outcome !== "lost" && (
          <MenuItem value="lost" className="menu-item" onSelect={() => onMove(lost)}>
            <Icon name="close" size={15} />
            {lost.name}…
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}

/**
 * Moves deals between stages: open stages save at once (and show at once on the board), won and
 * lost hand over to `ask`, which opens their dialog.
 */
export function useMoveDeal(ask: (closing: NonNullable<Closing>) => void) {
  const queryClient = useQueryClient();
  const move = useMutation({
    mutationFn: (input: { id: string; stage: Stage }) =>
      client.deal.move({ id: input.id, stageId: input.stage.id }),
    onMutate: async ({ id, stage }) => {
      const key = orpc.deal.list.queryKey();
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, (old) =>
        old?.map((one) =>
          one.id === id
            ? {
                ...one,
                stage,
                outcome: "open" as const,
                closedAt: null,
                closedReason: null,
                lostReason: null,
              }
            : one,
        ),
      );
    },
    onSettled: () => queryClient.invalidateQueries(),
  });
  return (deal: Deal, stage: Stage) => {
    if (stage.id === deal.stage.id || hasStarted(deal)) {
      return;
    }
    if (stage.kind === "open") {
      move.mutate({ id: deal.id, stage });
    } else {
      ask({ mode: stage.kind === "won" ? "win" : "lose", deal });
    }
  };
}

/** Needs you: the caller's open deals past their expected close date, each a way into the deal. */
export function OverdueDeals({ deals }: { deals: ReadonlyArray<Deal> }) {
  if (deals.length === 0) {
    return null;
  }
  return (
    <section aria-label="Deals past their close date" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">
        Deals past their close date · {deals.length}
      </h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {deals.map((deal, index) => (
          <li key={deal.id} className={index > 0 ? "border-t border-line" : ""}>
            <Link
              to="/pipeline/$dealId"
              params={{ dealId: deal.id }}
              className="grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(var(--bw-hi-rgb)/0.45)]"
            >
              <span aria-hidden="true" className="size-2.5 rounded-full bg-accent" />
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-xs font-semibold text-muted">
                  {deal.company.name} · {deal.stage.name}
                </span>
                <span className="truncate text-[15px] font-semibold">{deal.title}</span>
                <span className="text-[13px] text-bad" suppressHydrationWarning>
                  Expected to close {deal.expectedCloseOn ? formatDay(deal.expectedCloseOn) : ""}.
                  Win it, lose it, or move the date.
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span
                  className="hidden text-[15px] font-semibold tabular-nums sm:inline"
                  suppressHydrationWarning
                >
                  {formatMoney(deal.valueMinor, deal.currency, true)}
                </span>
                <Icon name="chevron" size={16} color="var(--bw-muted)" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
