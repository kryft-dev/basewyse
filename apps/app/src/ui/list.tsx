// Collections are lists of one-line rows (docs/ux/README.md section 7). Row is 38 px with fixed
// lanes, left to right: priority, key, lead glyph (status), title (the only full-strength text),
// one muted sub-line, then right-aligned related object, due day and people. Lanes are fixed per
// view: pass a lane's prop (even empty) on every row of a view, so the eye scans down a column.
// An empty property draws nothing.
import { forwardRef } from "react";
import type { HTMLAttributes, ReactNode } from "react";

import type { Due } from "#/lib/format.ts";

import { Button } from "./button.tsx";
import { Glyph } from "./icons.tsx";
import { Priority, RowCheck } from "./status.tsx";
import type { PriorityKind } from "./status.tsx";

type DivProps = Omit<HTMLAttributes<HTMLDivElement>, "title">;

export interface RowProps extends DivProps {
  /** The priority lane. Pass "none" to keep the lane empty; leave out for views without it. */
  priority?: PriorityKind;
  /** The object's key, muted mono: "#214", "INV-0042". Pass "" to keep the lane. */
  itemKey?: string;
  /** Glyphs after the key, usually <Status />. */
  lead?: ReactNode;
  title: ReactNode;
  /** One muted line after the title. */
  sub?: ReactNode;
  /** The related object, right-aligned: "Harbour & Pine · Website rebuild". */
  meta?: ReactNode;
  /** The due day, from `dueDay()`. Pass { label: "", tone: "plain" } to keep the lane. */
  due?: Due;
  /** People and agents at the end. */
  tail?: ReactNode;
  /** A money figure, right-aligned mono, after the due lane. */
  amount?: ReactNode;
  /** Closed rows (done, won't do) read quieter. */
  dim?: boolean;
  /** Double-click on the title renames. */
  onRename?: () => void;
  // From useListNav().rowProps(item):
  "data-focus"?: true;
  "data-hover"?: true;
  "data-selected"?: true;
}

export const Row = forwardRef<HTMLDivElement, RowProps>(function Row(
  { priority, itemKey, lead, title, sub, meta, due, tail, amount, dim, onRename, ...rest },
  ref,
) {
  const selected = rest["data-selected"];
  return (
    <div
      ref={ref}
      className="bw-row"
      data-due-tone={due?.tone}
      data-dim={dim ? true : undefined}
      {...rest}
    >
      {(priority !== undefined || selected) && (
        <span className="pri">
          {selected ? <RowCheck /> : <Priority priority={priority ?? "none"} />}
        </span>
      )}
      {itemKey !== undefined && <span className="k">{itemKey}</span>}
      {lead && <span className="ld">{lead}</span>}
      <span className="t" onDoubleClick={onRename}>
        {title}
      </span>
      <span className="sub">{sub}</span>
      {meta !== undefined && <span className="m">{meta}</span>}
      {due !== undefined && (
        // Relative ages ("13m") can tick between the server render and hydration.
        <span className="d" suppressHydrationWarning>
          {due.label}
        </span>
      )}
      {amount !== undefined && <span className="amt">{amount}</span>}
      {tail !== undefined && <span className="tl">{tail}</span>}
    </div>
  );
});

/** A list body: give it useListNav().listProps. */
export function List({
  children,
  label,
  ...rest
}: DivProps & { label: string; children: ReactNode }) {
  return (
    <div aria-label={label} {...rest}>
      {children}
    </div>
  );
}

/**
 * The text band over a group of rows: glyph, name, count, and on the right a total where it
 * means something. Sticky, collapsible, with + to create inside the group.
 */
export function GroupHeader({
  icon,
  label,
  count,
  total,
  collapsed,
  onToggle,
  onAdd,
  addLabel,
}: {
  icon?: ReactNode;
  label: ReactNode;
  count?: number;
  /** Right side, mono: "$9,600" or "weighted $42k". */
  total?: ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
  onAdd?: () => void;
  /** "New task in Doing". */
  addLabel?: string;
}) {
  return (
    <div
      className="bw-group"
      data-collapsed={collapsed ? true : undefined}
      role="heading"
      aria-level={3}
    >
      {onToggle && (
        <button
          type="button"
          className="tw"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand group" : "Collapse group"}
        >
          <Glyph name="chevronDown" size={12} />
        </button>
      )}
      {icon}
      <span>{label}</span>
      {count !== undefined && <span className="n">{count}</span>}
      <span className="sp" />
      {total !== undefined && <span className="tot">{total}</span>}
      {onAdd && (
        <span className="add">
          <Button
            tone="quiet"
            icon="plus"
            aria-label={addLabel ?? "Add"}
            title={addLabel}
            onClick={onAdd}
          />
        </span>
      )}
    </div>
  );
}

export interface InboxRowProps extends DivProps {
  /** The kind's glyph: an agent mark for approvals, a pen for signing, a status for reviews. */
  glyph: ReactNode;
  itemKey?: string;
  title: ReactNode;
  /** "2h", "1d". */
  age?: string;
  unread?: boolean;
  /** The verb you owe, bold: "Approve", "Sign", "Review", "Client ask". */
  verb: string;
  /** Why, muted: "Hammad's agent wants to send a reminder, 34 days late". */
  reason?: ReactNode;
  "data-focus"?: true;
  "data-hover"?: true;
  "data-selected"?: true;
}

/** The Inbox's two-line row: glyph, key, title, age; then the verb you owe and why. */
export const InboxRow = forwardRef<HTMLDivElement, InboxRowProps>(function InboxRow(
  { glyph, itemKey, title, age, unread, verb, reason, ...rest },
  ref,
) {
  return (
    <div ref={ref} className="bw-irow" data-read={unread ? undefined : true} {...rest}>
      <span className="g">{glyph}</span>
      <span className="l1">
        {itemKey && <span className="k">{itemKey}</span>}
        <span className="t">{title}</span>
      </span>
      <span className="age">
        {age}
        {unread && <span className="dot" aria-label="Unread" />}
      </span>
      <span className="l2">
        <b>{verb}</b>
        {reason}
      </span>
    </div>
  );
});

/**
 * A label and value in a rail. With `onPick` the value is a button that opens its picker (it
 * gets the button to anchor to) and shows the property's key.
 */
export function PropRow({
  label,
  children,
  keys,
  onPick,
  empty = "None",
  name,
}: {
  label: string;
  /** What the picker button is called when `label` is not unique on the page ("Project status"). */
  name?: string;
  children?: ReactNode;
  /** The key that opens the same picker: "s", "p", "d". */
  keys?: string;
  onPick?: (anchor: HTMLElement) => void;
  /** What to write when there is no value. */
  empty?: string;
}) {
  const value =
    children === undefined || children === null || children === "" ? (
      <span className="empty">{empty}</span>
    ) : (
      children
    );
  return (
    <div className="bw-prop">
      <span className="lb">{label}</span>
      {onPick ? (
        <button
          type="button"
          className="v"
          onClick={(event) => onPick(event.currentTarget)}
          aria-label={`${name ?? label}: change`}
        >
          {value}
          <span className="sp" />
          {keys && <kbd className="bw-kbd">{keys.toUpperCase()}</kbd>}
        </button>
      ) : (
        <span className="v">{value}</span>
      )}
    </div>
  );
}

/** The properties rail: solid glass floating inside the pane, on the right of a detail page. */
export function Rail({ children, label = "Properties" }: { children: ReactNode; label?: string }) {
  return (
    <aside className="bw-rail" aria-label={label}>
      {children}
    </aside>
  );
}

/** A small uppercase heading inside the rail: "People", "Where", "Linked". */
export function RailLabel({ children }: { children: ReactNode }) {
  return <div className="bw-rail-label">{children}</div>;
}

/** The rail's last lines: who made it and who last changed it, agents named with their owner. */
export function RailFoot({ children }: { children: ReactNode }) {
  return (
    <div className="mt-auto pt-4 text-xs leading-[1.7] text-faint [&_b]:font-medium [&_b]:text-muted">
      {children}
    </div>
  );
}
