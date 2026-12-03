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

import { client, orpc } from "#/lib/orpc.ts";

import { Icon } from "./icons.tsx";
import { SubmitButton } from "./submit-button.tsx";
import { useMembershipId } from "./tasks.tsx";

export type Deal = Awaited<ReturnType<ApiClient["deal"]["list"]>>[number];
export type Stage = Deal["stage"];

export const STAGES = ["lead", "contacted", "proposal", "won", "lost"] as const;
export const OPEN_STAGES = ["lead", "contacted", "proposal"] as const;
export type OpenStage = (typeof OPEN_STAGES)[number];
export const stageWords = {
  lead: "Lead",
  contacted: "Contacted",
  proposal: "Proposal",
  won: "Won",
  lost: "Lost",
} as const satisfies Record<Stage, string>;

export const isOpenStage = (stage: Stage): stage is OpenStage =>
  stage === "lead" || stage === "contacted" || stage === "proposal";

/** A won deal whose project has started stays where it is. */
export const hasStarted = (deal: Pick<Deal, "stage" | "project">) =>
  deal.stage === "won" && deal.project !== null;

const tones = {
  lead: "bg-[rgb(20_20_22/0.07)] text-ink",
  contacted: "bg-[rgb(120_170_230/0.22)] text-[#1F4E86]",
  proposal: "bg-[rgb(242_84_45/0.14)] text-accent-ink",
  won: "bg-[rgb(43_163_107/0.14)] text-[#1E7A4F]",
  lost: "bg-[rgb(20_20_22/0.07)] text-muted",
} as const satisfies Record<Stage, string>;

/** A deal's stage as a small rounded pill. */
export function StagePill({ stage }: { stage: Stage }) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ${tones[stage]}`}
    >
      {stageWords[stage]}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Money: integer minor units with the currency beside them (ADR 0001).

const digitsByCurrency = new Map<string, number>();

/** How many minor units a currency has: 2 for USD, 0 for JPY. */
export function minorDigits(currency: string) {
  let digits = digitsByCurrency.get(currency);
  if (digits === undefined) {
    try {
      digits =
        new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
          .maximumFractionDigits ?? 2;
    } catch {
      digits = 2;
    }
    digitsByCurrency.set(currency, digits);
  }
  return digits;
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
      <DialogBackdrop className="fixed inset-0 z-30 bg-[rgb(20_20_22/0.28)] backdrop-blur-[2px]" />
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
  const alreadyWon = deal.stage === "won";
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
        await client.deal.lose({ id: deal.id, reason: reason.trim() });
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

      {!alreadyWon && (
        <Field>
          <FieldLabel className="label">
            {mode === "lose" ? "Why was it lost?" : "Why did we win it? (optional)"}
          </FieldLabel>
          <Input
            required={mode === "lose"}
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
                  className="flex cursor-pointer items-center gap-2.5 rounded-[14px] px-3 py-2 text-[15px] has-[:checked]:bg-white has-[:checked]:font-semibold has-[:checked]:shadow-[0_2px_8px_rgb(20_20_22/0.08)]"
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
      className={`flex cursor-pointer items-start gap-3 rounded-[18px] border px-3.5 py-3 ${checked ? "border-[var(--bw-glass-border)] bg-white shadow-[0_2px_8px_rgb(20_20_22/0.08)]" : "border-transparent bg-[rgb(20_20_22/0.04)]"}`}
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
          {OPEN_STAGES.flatMap((stage) =>
            stage === deal.stage
              ? []
              : [
                  <MenuItem
                    key={stage}
                    value={stage}
                    className="menu-item"
                    onSelect={() => onMove(stage)}
                  >
                    {stageWords[stage]}
                  </MenuItem>,
                ],
          )}
        </MenuGroup>
        <MenuSeparator className="mx-2 my-1 h-px bg-[var(--bw-line)]" />
        {deal.stage !== "won" && (
          <MenuItem value="won" className="menu-item" onSelect={() => onMove("won")}>
            <Icon name="check" size={15} />
            Won…
          </MenuItem>
        )}
        {deal.stage !== "lost" && (
          <MenuItem value="lost" className="menu-item" onSelect={() => onMove("lost")}>
            <Icon name="close" size={15} />
            Lost…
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
    mutationFn: (input: { id: string; stage: OpenStage }) => client.deal.move(input),
    onMutate: async ({ id, stage }) => {
      const key = orpc.deal.list.queryKey();
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, (old) =>
        old?.map((one) =>
          one.id === id ? { ...one, stage, closedAt: null, closedReason: null } : one,
        ),
      );
    },
    onSettled: () => queryClient.invalidateQueries(),
  });
  return (deal: Deal, stage: Stage) => {
    if (stage === deal.stage || hasStarted(deal)) {
      return;
    }
    if (isOpenStage(stage)) {
      move.mutate({ id: deal.id, stage });
    } else {
      ask({ mode: stage === "won" ? "win" : "lose", deal });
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
              className="grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(255_255_255/0.45)]"
            >
              <span aria-hidden="true" className="size-2.5 rounded-full bg-accent" />
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-xs font-semibold text-muted">
                  {deal.company.name} · {stageWords[deal.stage]}
                </span>
                <span className="truncate text-[15px] font-semibold">{deal.title}</span>
                <span className="text-[13px] text-accent-ink" suppressHydrationWarning>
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
