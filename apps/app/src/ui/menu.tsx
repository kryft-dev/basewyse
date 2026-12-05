// One list of options behind every menu, picker and right-click menu (docs/ux/README.md section
// 5, "Pickers"): arrows move, Enter applies, Esc cancels, an item's own key runs it, number keys
// pick from short ordered sets, typing filters when the list is searchable, the current value is
// ticked. Open them declaratively (<MenuButton>), or imperatively from a key binding:
// openMenu(), openPicker(), and contextMenu() for onContextMenu.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";

import { memoryValue } from "#/lib/device.ts";
import { capsOf, stepsOf, useApple } from "#/lib/keys/index.ts";
import { match } from "#/lib/match.ts";

import { Floating } from "./floating.tsx";
import type { Anchor, Placement } from "./floating.tsx";
import { Glyph } from "./icons.tsx";

export interface MenuAction {
  kind?: "item";
  id: string;
  label: string;
  /** A glyph: any node, such as <Status status="doing" /> or <Glyph name="star" />. */
  icon?: ReactNode;
  /** Muted text after the label. */
  hint?: string;
  /** Its key, shown on the right and pressed inside the menu to run it: "s", "shift+d". */
  keys?: string;
  /** A digit that picks it in a numbered list. */
  digit?: number;
  keywords?: ReadonlyArray<string>;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Runs it. The menu has closed by then. */
  onSelect: () => void;
}
export type MenuEntry =
  | MenuAction
  | { kind: "separator"; id: string }
  | { kind: "label"; id: string; label: string };

const isAction = (entry: MenuEntry): entry is MenuAction => !entry.kind || entry.kind === "item";

function Highlight({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  if (ranges.length === 0) {
    return <>{text}</>;
  }
  const parts: Array<ReactNode> = [];
  let at = 0;
  for (const [start, end] of ranges) {
    parts.push(text.slice(at, start), <mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

export interface OptionListProps {
  entries: ReadonlyArray<MenuEntry>;
  onClose: () => void;
  /** A search field on top, focused; its placeholder. */
  search?: string;
  /** Number keys pick options by their `digit` (or position, 1–9) when the search is empty. */
  numbered?: boolean;
  /** Keep open after choosing, for picking several. */
  stayOpen?: boolean;
  label?: string;
}

/** The keyboard list itself. Lives in a Floating, a Sheet, or anywhere. */
export function OptionList({
  entries,
  onClose,
  search,
  numbered = false,
  stayOpen = false,
  label,
}: OptionListProps) {
  const apple = useApple();
  const listId = useId();
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const allActions = useMemo(() => entries.filter(isAction), [entries]);
  const digitOf = (entry: MenuAction) => {
    const index = allActions.indexOf(entry);
    return entry.digit ?? (index >= 0 && index < 9 ? index + 1 : undefined);
  };

  const shown = useMemo(() => {
    const base: Array<{ entry: MenuEntry; ranges: Array<[number, number]> }> =
      !search || !query.trim()
        ? entries.map((entry) => ({ entry, ranges: [] }))
        : allActions
            .flatMap((entry) => {
              const found = match(query, entry.label, entry.keywords);
              return found ? [{ entry, found }] : [];
            })
            .sort((a, b) => b.found.score - a.found.score)
            .map((one) => ({ entry: one.entry, ranges: one.found.ranges }));
    // Each enabled action's place among those the arrows move through.
    const movable = base.map((one) => isAction(one.entry) && !one.entry.disabled);
    return base.map((one, index) => ({
      ...one,
      actionIndex: movable[index] ? movable.slice(0, index).filter(Boolean).length : -1,
    }));
  }, [entries, allActions, query, search]);

  const actions = shown.flatMap((one) =>
    isAction(one.entry) && !one.entry.disabled ? [one.entry] : [],
  );
  const firstChecked = actions.findIndex((entry) => entry.checked);
  const [active, setActive] = useState(Math.max(0, firstChecked));
  const activeEntry: MenuAction | undefined = actions[Math.min(active, actions.length - 1)];

  useEffect(() => {
    (search ? inputRef.current : listRef.current)?.focus({ preventScroll: true });
  }, [search]);

  useEffect(() => {
    if (activeEntry) {
      document.getElementById(`${listId}-${activeEntry.id}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [activeEntry, listId]);

  const choose = (entry: MenuAction) => {
    if (entry.disabled) {
      return;
    }
    if (!stayOpen) {
      onClose();
    }
    entry.onSelect();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const key = event.key;
    if (
      key === "ArrowDown" ||
      (key === "Tab" && !event.shiftKey) ||
      (event.ctrlKey && key === "n")
    ) {
      event.preventDefault();
      setActive((index) => (actions.length ? (index + 1) % actions.length : 0));
    } else if (
      key === "ArrowUp" ||
      (key === "Tab" && event.shiftKey) ||
      (event.ctrlKey && key === "p")
    ) {
      event.preventDefault();
      setActive((index) => (actions.length ? (index - 1 + actions.length) % actions.length : 0));
    } else if (key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (key === "End") {
      event.preventDefault();
      setActive(actions.length - 1);
    } else if (key === "Enter") {
      event.preventDefault();
      if (activeEntry) {
        choose(activeEntry);
      }
    } else if (numbered && !query && /^[0-9]$/.test(key) && !event.metaKey && !event.ctrlKey) {
      const hit = allActions.find((entry) => digitOf(entry) === Number(key));
      if (hit) {
        event.preventDefault();
        choose(hit);
      }
    } else if (!search && key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // An item's own key runs it, as on the page; otherwise jump to the next item by its letter.
      const step = event.shiftKey ? `shift+${key.toLowerCase()}` : key.toLowerCase();
      const own = allActions.find(
        (entry) =>
          entry.keys && stepsOf(entry.keys).length === 1 && stepsOf(entry.keys)[0] === step,
      );
      if (own) {
        event.preventDefault();
        choose(own);
        return;
      }
      const starts = (entry: MenuAction) => entry.label.toLowerCase().startsWith(key.toLowerCase());
      const next = actions.findIndex((entry, index) => index > active && starts(entry));
      const wrap = actions.findIndex(starts);
      const to = next >= 0 ? next : wrap;
      if (to >= 0) {
        setActive(to);
      }
    }
  };

  return (
    <div className="bw-menu" onKeyDown={onKeyDown} ref={listRef} tabIndex={-1} aria-label={label}>
      {search && (
        <div className="bw-menu-search">
          <Glyph name="search" size={14} className="text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            placeholder={search}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${listId}-list`}
            aria-activedescendant={activeEntry ? `${listId}-${activeEntry.id}` : undefined}
            aria-autocomplete="list"
          />
        </div>
      )}
      <div role="listbox" id={`${listId}-list`} aria-label={label}>
        {shown.length === 0 && <div className="bw-menu-label">No match for “{query}”</div>}
        {shown.map(({ entry, ranges, actionIndex }) => {
          if (entry.kind === "separator") {
            return <div key={entry.id} className="bw-menu-sep" role="separator" />;
          }
          if (entry.kind === "label") {
            return (
              <div key={entry.id} className="bw-menu-label" role="presentation">
                {entry.label}
              </div>
            );
          }
          const digit = numbered ? digitOf(entry) : undefined;
          return (
            <div
              key={entry.id}
              id={`${listId}-${entry.id}`}
              role="option"
              aria-selected={entry === activeEntry}
              aria-checked={entry.checked}
              aria-disabled={entry.disabled || undefined}
              className="bw-mi"
              data-active={entry === activeEntry ? true : undefined}
              data-danger={entry.danger ? true : undefined}
              onMouseMove={() => actionIndex >= 0 && setActive(actionIndex)}
              onClick={() => choose(entry)}
            >
              {entry.icon !== undefined && <span className="g">{entry.icon}</span>}
              <span className="l">
                <Highlight text={entry.label} ranges={ranges} />
                {entry.hint && <span className="hint"> {entry.hint}</span>}
              </span>
              {entry.checked && <Glyph name="check" size={14} className="tick" />}
              {entry.keys && (
                <span className="bw-kbds">
                  {capsOf(entry.keys, apple).map((cap) => (
                    <kbd key={cap} className="bw-kbd">
                      {cap}
                    </kbd>
                  ))}
                </span>
              )}
              {digit !== undefined && !query && <span className="num">{digit}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Imperative overlays: a key binding or a right-click opens one; <OverlayHost> (in the shell)
// draws it.

interface OpenOverlay {
  id: number;
  anchor: Anchor;
  placement?: Placement;
  entries: ReadonlyArray<MenuEntry>;
  search?: string;
  numbered?: boolean;
  stayOpen?: boolean;
  label?: string;
  onClose?: () => void;
}

const overlays = memoryValue<ReadonlyArray<OpenOverlay>>([]);
let overlayId = 1;

export interface OpenMenuOptions {
  anchor: Anchor;
  entries: ReadonlyArray<MenuEntry>;
  placement?: Placement;
  /** A search field with this placeholder. */
  search?: string;
  numbered?: boolean;
  stayOpen?: boolean;
  label?: string;
  onClose?: () => void;
}

/** Opens a menu next to `anchor`. Returns a function that closes it. */
export function openMenu(options: OpenMenuOptions): () => void {
  const id = overlayId++;
  overlays.set((current) => [...current, { id, ...options }]);
  return () => closeOverlay(id);
}

function closeOverlay(id: number) {
  const closing = overlays.get().find((one) => one.id === id);
  overlays.set((current) => current.filter((one) => one.id !== id));
  closing?.onClose?.();
}

/** Closes every open menu and picker. */
export function closeMenus() {
  for (const one of overlays.get()) {
    closeOverlay(one.id);
  }
}

/** For onContextMenu: opens `entries` at the pointer. Pass the same actions the row's keys do. */
export function contextMenu(entries: ReadonlyArray<MenuEntry> | (() => ReadonlyArray<MenuEntry>)) {
  return (event: ReactMouseEvent) => {
    event.preventDefault();
    openMenu({
      anchor: { x: event.clientX, y: event.clientY },
      entries: typeof entries === "function" ? entries() : entries,
      label: "Actions",
    });
  };
}

export interface PickerOption<V extends string> {
  value: V;
  label: string;
  icon?: ReactNode;
  hint?: string;
  keywords?: ReadonlyArray<string>;
  /** The number key that picks it. Ordered sets number themselves 1–9 without it. */
  digit?: number;
  /** A heading above this option, to group (for example agents apart from people). */
  group?: string;
}

export interface OpenPickerOptions<V extends string> {
  anchor: Anchor;
  /** "Change status…": the search field's placeholder and the list's name. */
  title: string;
  options: ReadonlyArray<PickerOption<V>>;
  /** The current value or values, ticked. */
  value?: V | ReadonlyArray<V> | null;
  onSelect: (value: V) => void;
  /** Number keys pick (P then 2 sets High). Default true when there are 9 or fewer options. */
  numbered?: boolean;
  /** For multi-value properties (labels): stay open, toggle each. */
  multiple?: boolean;
  placement?: Placement;
  onClose?: () => void;
}

/** The entries a picker shows for its options. */
export function pickerEntries<V extends string>(
  options: ReadonlyArray<PickerOption<V>>,
  value: V | ReadonlyArray<V> | null | undefined,
  onSelect: (value: V) => void,
): Array<MenuEntry> {
  const current = new Set<string>(
    value === null || value === undefined ? [] : typeof value === "string" ? [value] : value,
  );
  const out: Array<MenuEntry> = [];
  let group: string | undefined;
  for (const option of options) {
    if (option.group && option.group !== group) {
      group = option.group;
      out.push({ kind: "label", id: `group-${group}`, label: group });
    }
    out.push({
      id: option.value,
      label: option.label,
      icon: option.icon,
      hint: option.hint,
      keywords: option.keywords,
      digit: option.digit,
      checked: current.has(option.value),
      onSelect: () => onSelect(option.value),
    });
  }
  return out;
}

/** Opens a property picker next to `anchor`: search focused, Enter applies, Esc cancels. */
export function openPicker<V extends string>(options: OpenPickerOptions<V>): () => void {
  return openMenu({
    anchor: options.anchor,
    placement: options.placement,
    entries: pickerEntries(options.options, options.value, options.onSelect),
    search: `${options.title}…`,
    numbered: options.numbered ?? options.options.length <= 9,
    stayOpen: options.multiple,
    label: options.title,
    onClose: options.onClose,
  });
}

/** Draws the open menus and pickers. The shell mounts it once. */
export function OverlayHost() {
  const open = overlays.use();
  return (
    <>
      {open.map((one) => (
        <Floating
          key={one.id}
          anchor={one.anchor}
          placement={one.placement}
          onClose={() => closeOverlay(one.id)}
          role="menu"
          label={one.label}
        >
          <OptionList
            entries={one.entries}
            onClose={() => closeOverlay(one.id)}
            search={one.search}
            numbered={one.numbered}
            stayOpen={one.stayOpen}
            label={one.label}
          />
        </Floating>
      ))}
    </>
  );
}

/**
 * A trigger that opens a menu below itself. `children` is the trigger's content; pass
 * `className` to style it (default: a quiet button).
 */
export function MenuButton({
  entries,
  children,
  className = "bw-btn",
  label,
  placement = "bottom-start",
  search,
  title,
}: {
  entries: ReadonlyArray<MenuEntry> | (() => ReadonlyArray<MenuEntry>);
  children: ReactNode;
  className?: string;
  /** The menu's accessible name, and the trigger's when it has no text. */
  label: string;
  placement?: Placement;
  search?: string;
  title?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const close = useRef<(() => void) | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <button
      ref={ref}
      type="button"
      className={className}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={label}
      title={title}
      onClick={() => {
        if (close.current) {
          close.current();
          return;
        }
        if (!ref.current) {
          return;
        }
        setOpen(true);
        close.current = openMenu({
          anchor: ref.current,
          placement,
          entries: typeof entries === "function" ? entries() : entries,
          search,
          label,
          onClose: () => {
            close.current = null;
            setOpen(false);
          },
        });
      }}
    >
      {children}
    </button>
  );
}
