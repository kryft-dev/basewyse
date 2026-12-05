// Moving through a list (docs/ux/README.md sections 5 and 7). One cursor per list: J/K and the
// arrows move it and lift the row into the focus capsule; the pointer moves it too, drawn as the
// fainter hover capsule ("hover counts as focus", so a key acts on the row under the pointer).
import { useCallback, useId, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";

import { isElement } from "../dom.ts";
import { isApple } from "./combo.ts";
import { ESC, useEscape, useKeys } from "./registry.ts";
import { useSubject } from "./subject.ts";
import type { Subject } from "./subject.ts";

export interface ListNavOptions<T> {
  /** The rows in the order they are drawn, without those in collapsed groups. */
  items: ReadonlyArray<T>;
  getId: (item: T) => string;
  /** What "Acting on" says for one row: its key and title. */
  subjectOf?: (item: T) => Subject;
  /** Words for a selection: ["task", "tasks"] makes "3 tasks". */
  noun?: readonly [string, string];
  /** Enter, or a click on the row: open it. */
  onOpen?: (item: T) => void;
  /** Space: peek at the row, or null to close the peek. Without it, Space does nothing. */
  onPeek?: (item: T | null) => void;
  /** The id of the row in the peek now, so Space closes it and J/K carry it along. */
  peekId?: string | null;
  /** X, Shift+X and ⌘A select rows. Default true. */
  selectable?: boolean;
  /** Off while another list on the page has the keys. Default true. */
  enabled?: boolean;
}

export type FocusVia = "keyboard" | "pointer";

/** The props `rowProps` gives a row: spread them onto `<Row>` or `<InboxRow>`. */
export interface ListRowProps {
  id: string;
  role: "option";
  "aria-selected": boolean;
  "data-focus"?: true;
  "data-hover"?: true;
  "data-selected"?: true;
  onMouseMove: () => void;
  onClick: (event: MouseEvent) => void;
}

export interface ListNav<T> {
  focusId: string | null;
  focused: T | undefined;
  /** How the cursor last moved: keyboard draws the focus capsule, pointer the hover capsule. */
  via: FocusVia;
  selection: ReadonlySet<string>;
  selected: Array<T>;
  setFocus: (id: string | null, via?: FocusVia) => void;
  setSelection: (ids: Iterable<string>) => void;
  clearSelection: () => void;
  toggle: (id: string) => void;
  rowProps: (item: T) => ListRowProps;
  listProps: {
    role: "listbox";
    "aria-multiselectable": boolean;
    "aria-activedescendant"?: string;
    onMouseLeave: () => void;
  };
  /** The items the keys act on: the selection if there is one, else the focused row. */
  targets: () => Array<T>;
}

/**
 * The list keys for one list. Registers J/K, arrows, Enter, Space (peek; hold to peek while held),
 * X, Shift+X, ⌘A and Esc (clears the selection) in the list scope, and sets what the command menu
 * acts on. Page actions on rows (S status, E done...) are the page's own `useKeys` bindings that
 * call `targets()`.
 */
export function useListNav<T>(options: ListNavOptions<T>): ListNav<T> {
  const {
    items,
    getId,
    subjectOf,
    noun = ["item", "items"],
    onOpen,
    onPeek,
    peekId = null,
    selectable = true,
    enabled = true,
  } = options;
  const listId = useId();
  // The cursor remembers its row and where that row was, for when the row goes away.
  const [cursor, setCursor] = useState<{ id: string; index: number } | null>(null);
  const [via, setVia] = useState<FocusVia>("keyboard");
  const [picked, setSelectionState] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);

  const ids = useMemo(() => items.map(getId), [items, getId]);
  const index = cursor ? ids.indexOf(cursor.id) : -1;
  // The focused row went away (done, filtered out): keep the cursor where it was.
  const effectiveId =
    index >= 0
      ? (cursor?.id ?? null)
      : cursor && ids.length > 0
        ? ids[Math.min(cursor.index, ids.length - 1)]
        : null;
  const focused = effectiveId ? items[ids.indexOf(effectiveId)] : undefined;
  // Rows that went away leave the selection too.
  const selection = useMemo<ReadonlySet<string>>(
    () => new Set([...picked].filter((id) => ids.includes(id))),
    [picked, ids],
  );

  const domId = useCallback((id: string) => `${listId}-${id}`, [listId]);

  const setFocus = useCallback(
    (id: string | null, how: FocusVia = "keyboard") => {
      setCursor(id === null ? null : { id, index: Math.max(0, ids.indexOf(id)) });
      setVia(how);
    },
    [ids],
  );

  const scrollTo = useCallback(
    (id: string) => {
      requestAnimationFrame(() =>
        document.getElementById(domId(id))?.scrollIntoView({ block: "nearest" }),
      );
    },
    [domId],
  );

  const move = (delta: number, extend = false) => {
    if (ids.length === 0) {
      return;
    }
    const from = effectiveId ? ids.indexOf(effectiveId) : -1;
    const to =
      from < 0
        ? delta > 0
          ? 0
          : ids.length - 1
        : Math.max(0, Math.min(ids.length - 1, from + delta));
    const id = ids[to];
    setFocus(id, "keyboard");
    scrollTo(id);
    if (extend && selectable) {
      const start = anchor.current ?? effectiveId ?? id;
      anchor.current = start;
      selectRange(start, id);
    }
    if (peekId && onPeek) {
      onPeek(items[to]);
    }
  };

  const selectRange = (from: string, to: string) => {
    const a = ids.indexOf(from);
    const b = ids.indexOf(to);
    if (a < 0 || b < 0) {
      return;
    }
    const [lo, hi] = a < b ? [a, b] : [b, a];
    setSelectionState((current) => new Set([...current, ...ids.slice(lo, hi + 1)]));
  };

  const toggle = useCallback((id: string) => {
    anchor.current = id;
    setSelectionState((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    anchor.current = null;
    setSelectionState(new Set());
  }, []);

  const selected = useMemo(
    () => items.filter((item) => selection.has(getId(item))),
    [items, selection, getId],
  );

  const targets = () => (selected.length > 0 ? selected : focused ? [focused] : []);

  useKeys(
    enabled
      ? [
          {
            id: "list.next",
            keys: ["j", "arrowdown"],
            title: "Next row",
            group: "List",
            scope: "list",
            command: false,
            run: () => move(1),
          },
          {
            id: "list.previous",
            keys: ["k", "arrowup"],
            title: "Previous row",
            group: "List",
            scope: "list",
            command: false,
            run: () => move(-1),
          },
          {
            id: "list.extend-down",
            keys: ["shift+j", "shift+arrowdown"],
            title: "Extend selection down",
            group: "List",
            scope: "list",
            command: false,
            enabled: selectable,
            run: () => move(1, true),
          },
          {
            id: "list.extend-up",
            keys: ["shift+k", "shift+arrowup"],
            title: "Extend selection up",
            group: "List",
            scope: "list",
            command: false,
            enabled: selectable,
            run: () => move(-1, true),
          },
          {
            id: "list.open",
            keys: "enter",
            title: "Open",
            group: "List",
            scope: "list",
            command: false,
            enabled: Boolean(onOpen && focused),
            run: () => focused && onOpen?.(focused),
          },
          {
            id: "list.peek",
            keys: "space",
            title: "Peek (hold to peek while pressed)",
            group: "List",
            scope: "list",
            command: false,
            enabled: Boolean(onPeek && focused),
            run: () => {
              if (!focused || !onPeek) {
                return;
              }
              onPeek(peekId === getId(focused) ? null : focused);
            },
            release: (heldMs) => {
              if (heldMs > 350) {
                onPeek?.(null);
              }
            },
          },
          {
            id: "list.select",
            keys: "x",
            title: "Select",
            group: "List",
            scope: "list",
            command: false,
            enabled: selectable && Boolean(focused),
            run: () => effectiveId && toggle(effectiveId),
          },
          {
            id: "list.select-range",
            keys: "shift+x",
            title: "Extend selection",
            group: "List",
            scope: "list",
            command: false,
            enabled: selectable && Boolean(focused),
            run: () => {
              if (!effectiveId) {
                return;
              }
              if (anchor.current) {
                selectRange(anchor.current, effectiveId);
              } else {
                toggle(effectiveId);
              }
            },
          },
          {
            id: "list.select-all",
            keys: "mod+a",
            title: "Select all",
            group: "List",
            scope: "list",
            enabled: selectable && ids.length > 0,
            run: () => setSelectionState(new Set(ids)),
          },
        ]
      : [],
  );

  useEscape(enabled && selection.size > 0 ? clearSelection : undefined, ESC.selection);

  useSubject(
    !enabled
      ? null
      : selection.size > 1
        ? { label: `${selection.size} ${noun[1]}` }
        : selected.length === 1 && subjectOf
          ? subjectOf(selected[0])
          : focused && subjectOf
            ? subjectOf(focused)
            : null,
  );

  const rowProps = (item: T): ListRowProps => {
    const id = getId(item);
    const isFocus = id === effectiveId;
    return {
      id: domId(id),
      role: "option",
      "aria-selected": selection.has(id),
      "data-focus": isFocus && via === "keyboard" ? true : undefined,
      "data-hover": isFocus && via === "pointer" ? true : undefined,
      "data-selected": selection.has(id) ? true : undefined,
      onMouseMove: () => {
        if (effectiveId !== id || via !== "pointer") {
          setFocus(id, "pointer");
        }
      },
      onClick: (event) => {
        const mod = isApple ? event.metaKey : event.ctrlKey;
        if (selectable && event.shiftKey) {
          event.preventDefault();
          selectRange(anchor.current ?? effectiveId ?? id, id);
          return;
        }
        if (selectable && mod) {
          event.preventDefault();
          toggle(id);
          return;
        }
        // A click on a control inside the row (a property, a menu) is that control's.
        if (
          isElement(event.target) &&
          event.target.closest("button, a, input, [data-row-control]")
        ) {
          return;
        }
        onOpen?.(item);
      },
    };
  };

  return {
    focusId: effectiveId,
    focused,
    via,
    selection,
    selected,
    setFocus,
    setSelection: (next) => setSelectionState(new Set(next)),
    clearSelection,
    toggle,
    rowProps,
    listProps: {
      role: "listbox",
      "aria-multiselectable": selectable,
      "aria-activedescendant": effectiveId ? domId(effectiveId) : undefined,
      onMouseLeave: () => {
        if (via === "pointer") {
          setCursor(null);
        }
      },
    },
    targets,
  };
}
