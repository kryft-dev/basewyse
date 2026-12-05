// What a page puts into the shell's frosted pane besides its content: the header (thread, view
// capsules, one primary action), the peek, the bulk bar and the key dock. Each portals into a slot
// the shell provides, so pages stay plain components.
import { createContext, use, useEffect } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { memoryValue } from "#/lib/device.ts";
import { ESC, keyUses, useEscape, useKeys, useModal } from "#/lib/keys/index.ts";

import { Button } from "./button.tsx";
import { Keys } from "./kbd.tsx";

export interface PaneSlots {
  /** The header row's page part, right of nothing: the page fills it. */
  header: HTMLElement | null;
  /** A layer over the pane, for the peek, bulk bar and dock. */
  layer: HTMLElement | null;
}

export const PaneContext = createContext<PaneSlots>({ header: null, layer: null });

/** How many PageHeaders are mounted: the shell draws its default header when none is. */
export const pageHeaders = memoryValue(0);
/** How many peeks are open: the pane narrows its list while one is. */
export const peeksOpen = memoryValue(0);

/**
 * The page's header, in the pane's top row: the thread on the left, view capsules, anything
 * else, and on the right the page's one primary action with its key. Without one, the shell
 * shows a thread of the dashboard and the page.
 */
export function PageHeader({
  thread,
  views,
  children,
  actions,
}: {
  /** <Thread steps={…} /> */
  thread?: ReactNode;
  /** <Capsules … /> */
  views?: ReactNode;
  /** Anything between the views and the actions, such as "3 of 12 in My work". */
  children?: ReactNode;
  /** The primary action, right-aligned: <Button tone="primary" keys="c">New task</Button>. */
  actions?: ReactNode;
}) {
  const { header } = use(PaneContext);
  useEffect(() => {
    pageHeaders.set((n) => n + 1);
    return () => pageHeaders.set((n) => n - 1);
  }, []);
  if (!header) {
    return null;
  }
  return createPortal(
    <>
      {thread}
      {views && <div className="bw-header-views">{views}</div>}
      <span className="sp" />
      {children}
      {actions && <div className="bw-header-actions">{actions}</div>}
    </>,
    header,
  );
}

/**
 * The peek (docs/ux/README.md section 7): the object in a solid glass sheet floating on the right
 * of the pane, over the list, which narrows so its lanes stay readable. Enter expands to the page,
 * Esc closes. Render it only while open; J/K in the list carry it along.
 */
export function Peek({
  itemKey,
  title,
  onClose,
  onExpand,
  actions,
  children,
}: {
  /** "INV-0042". */
  itemKey?: string;
  /** "Peek", or the object's kind. */
  title?: string;
  onClose: () => void;
  onExpand?: () => void;
  /** Buttons under the header, such as Send reminder (R). */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { layer } = use(PaneContext);
  useEscape(onClose, ESC.peek);
  useKeys([
    {
      id: "peek.expand",
      keys: "enter",
      title: "Open in full",
      group: "Peek",
      scope: "list",
      enabled: Boolean(onExpand),
      run: () => onExpand?.(),
    },
  ]);
  useEffect(() => {
    peeksOpen.set((n) => n + 1);
    return () => peeksOpen.set((n) => n - 1);
  }, []);
  if (!layer) {
    return null;
  }
  return createPortal(
    <section className="bw-peek" aria-label={itemKey ? `Peek: ${itemKey}` : "Peek"}>
      <header className="bw-peek-head">
        {itemKey && <code>{itemKey}</code>}
        <span>{title ?? "Peek"}</span>
        <span className="flex-1" />
        {onExpand && (
          <button
            type="button"
            className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-sm text-muted hover:text-ink"
            onClick={onExpand}
          >
            <Keys combo="enter" /> open
          </button>
        )}
        <button
          type="button"
          className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-sm text-muted hover:text-ink"
          onClick={onClose}
          aria-label="Close peek"
        >
          <Keys combo="escape" />
        </button>
      </header>
      {actions && <div className="flex flex-wrap gap-2 px-5 pb-3">{actions}</div>}
      <div className="bw-peek-body">{children}</div>
    </section>,
    layer,
  );
}

export interface BulkAction {
  label: string;
  keys?: string;
  onClick: () => void;
  danger?: boolean;
}

/** With a selection: a glass capsule at the bottom with the count and the common actions. */
export function BulkBar({
  count,
  noun = ["item", "items"],
  actions,
  onClear,
}: {
  count: number;
  noun?: readonly [string, string];
  actions: ReadonlyArray<BulkAction>;
  onClear: () => void;
}) {
  const { layer } = use(PaneContext);
  if (!layer || count === 0) {
    return null;
  }
  return createPortal(
    <div className="bw-bulk bw-float" role="toolbar" aria-label="Selection">
      <span className="count">
        {count} {count === 1 ? noun[0] : noun[1]}
      </span>
      {actions.map((action) => (
        <Button
          key={action.label}
          tone={action.danger ? "danger" : "default"}
          keys={action.keys}
          onClick={action.onClick}
        >
          {action.label}
        </Button>
      ))}
      <Button tone="quiet" keys="escape" onClick={onClear}>
        Clear
      </Button>
    </div>,
    layer,
  );
}

export interface DockItem {
  /** The combo to show: "s", "j", "mod+k". Several draw side by side: ["j", "k"]. */
  keys: string | ReadonlyArray<string>;
  /** What it does, lower case: "status", "next task", "everything". */
  label: string;
  /** The registry binding ids it stands for, to count uses. Without, it never fades. */
  ids?: ReadonlyArray<string>;
}

/** After this many uses of every key in it, the dock steps aside. */
const KNOWN_AFTER = 5;

/**
 * The key dock (docs/ux/README.md section 2): a small floating capsule centred at the bottom of
 * the page with the three or four keys that matter here. It fades once a person has used them a
 * few times on this device; `?` still lists every key.
 */
export function Dock({ items }: { items: ReadonlyArray<DockItem> }) {
  const { layer } = use(PaneContext);
  const uses = keyUses.use();
  const counted = items.filter((item) => item.ids?.length);
  const known =
    counted.length > 0 &&
    counted.every((item) => item.ids?.some((id) => (uses[id] ?? 0) >= KNOWN_AFTER));
  const peeking = peeksOpen.use() > 0;
  if (!layer || known) {
    return null;
  }
  return createPortal(
    <div className="bw-dockwrap" style={peeking ? { right: "min(530px, 47%)" } : undefined}>
      <div className="bw-dock" aria-label="Keys for this page">
        {items.map((item) => (
          <span key={item.label}>
            {(typeof item.keys === "string" ? [item.keys] : item.keys).map((combo) => (
              <Keys key={combo} combo={combo} />
            ))}
            {item.label}
          </span>
        ))}
      </div>
    </div>,
    layer,
  );
}

/** A bottom sheet for the phone: the sidebar, a rail's properties, an approval. */
export function Sheet({
  onClose,
  label,
  children,
}: {
  onClose: () => void;
  label: string;
  children: ReactNode;
}) {
  useModal(true);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div
      className="bw-sheet-scrim"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="bw-sheet bw-float" role="dialog" aria-modal="true" aria-label={label}>
        <div className="bw-sheet-grip" />
        {children}
      </div>
    </div>,
    document.body,
  );
}
