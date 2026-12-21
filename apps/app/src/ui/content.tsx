// Small reading pieces: empty states, big money figures, and the agent's strip and suggestions.
import type { ReactNode } from "react";

import { ESC, useEscape, useKeys } from "#/lib/keys/index.ts";

import { Button } from "./button.tsx";
import { Kbd } from "./kbd.tsx";
import { AgentChip } from "./people.tsx";

/**
 * One sentence and the next useful thing, never an illustration: "Nothing needs you. Next:
 * Oakline reel due Tue." A filtered list that matches nothing says which filter to remove.
 */
export function EmptyState({ children, next }: { children: ReactNode; next?: ReactNode }) {
  return (
    <p className="bw-empty" role="status">
      {children}
      {next && <> {next}</>}
    </p>
  );
}

/** Money as a large Geist Mono figure, never a KPI tile: "$48,350" over "owed across 11 invoices". */
export function BigFigure({
  value,
  label,
  size = "lg",
  tone,
}: {
  value: string;
  label?: ReactNode;
  size?: "md" | "lg";
  tone?: "bad";
}) {
  return (
    <div>
      <div className="bw-figure" data-size={size === "lg" ? undefined : size} data-tone={tone}>
        {value}
      </div>
      {label && <div className="bw-figure-label">{label}</div>}
    </div>
  );
}

/**
 * An agent's proposal on the page it concerns (docs/ux/README.md section 2): a purple glass strip
 * with the agent chip, one line saying what it proposes, and one primary button with its key
 * (A by default, registered while the strip is shown). Nothing it proposes happens until then.
 */
export function AgentStrip({
  agent,
  working,
  children,
  action,
  onAction,
  actionKeys = "a",
  secondary,
}: {
  /** "Hammad's agent". */
  agent: string;
  working?: boolean;
  /** The one line: what it proposes. */
  children: ReactNode;
  /** The verb: "Approve", "Post", "Create tasks". */
  action: string;
  onAction: () => void;
  actionKeys?: string;
  /** A quiet second control, such as Edit (E). */
  secondary?: ReactNode;
}) {
  useKeys([
    {
      id: `agent.${action.toLowerCase().replaceAll(" ", "-")}`,
      keys: actionKeys,
      title: `${action}: ${agent}'s proposal`,
      group: "Agent",
      subject: true,
      run: onAction,
    },
  ]);
  return (
    <div className="bw-strip" role="region" aria-label={`${agent} proposes`}>
      <AgentChip name={agent} working={working} />
      <span className="line">{children}</span>
      {secondary}
      <Button tone="agent" keys={actionKeys} onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

/**
 * A one-line composer suggestion in place, purple (docs/ux/README.md section 6): Tab accepts, Esc
 * dismisses. The page registers Tab/Esc while it shows; dismissals are its feedback.
 */
export function Suggestion({
  children,
  onAccept,
  onDismiss,
  from = "Composer",
}: {
  children: ReactNode;
  onAccept: () => void;
  onDismiss: () => void;
  from?: string;
}) {
  useKeys([
    {
      id: "suggestion.accept",
      keys: "tab",
      title: "Accept suggestion",
      group: "Agent",
      run: onAccept,
    },
  ]);
  // Above the selection, below a peek: Esc dismisses the suggestion before it leaves the page.
  useEscape(onDismiss, ESC.selection + 5);
  return (
    <div className="bw-suggest" role="note">
      <AgentChip name={from} />
      <span className="flex-1">{children}</span>
      <button type="button" className="contents cursor-pointer" onClick={onAccept}>
        <Kbd>Tab</Kbd>
        <span>accept</span>
      </button>
      <button
        type="button"
        className="contents cursor-pointer"
        onClick={onDismiss}
        aria-label="Dismiss"
      >
        <Kbd>Esc</Kbd>
      </button>
    </div>
  );
}
