// The one keyboard registry (docs/ux/README.md section 5). Every shortcut in the app is a
// binding registered here with `useKeys`; one window listener dispatches them. The `?` sheet and
// the command menu read the same registry, so every action with a key is also in ⌘K and the sheet.
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import { memoryValue } from "../device.ts";
import { isHTMLElement } from "../dom.ts";
import { isTyping, stepOf, stepsOf } from "./combo.ts";

/**
 * Where a binding lives. When two bindings share a key, the narrower scope wins
 * (list over page over global), and among equals the one mounted last.
 */
export type KeyScope = "global" | "page" | "list";

export interface KeyBinding {
  /** Unique and stable, such as "task.status" or "go.inbox". The dock counts uses by it. */
  id: string;
  /** "mod+k", "s", "shift+x", "g i", "?". Several for one action: ["j", "arrowdown"]. */
  keys?: string | ReadonlyArray<string>;
  /** What it does, as a command: "Change status", "Go to Inbox". */
  title: string;
  /** Its section in the shortcuts sheet and the command menu: "Navigation", "List", "Task". */
  group?: string;
  scope?: KeyScope;
  run: () => void;
  /** Runs when the key is let go after `run`, for hold-to-peek. */
  release?: (heldMs: number) => void;
  /** Off for now: not dispatched, not listed. */
  enabled?: boolean;
  /** Fire while typing in a field. Default: only combos with ⌘/Ctrl do; false stops those too. */
  inInputs?: boolean;
  /** List it in the command menu. Default true; false for keys that only make sense as keys (J/K). */
  command?: boolean;
  /** Acts on the focused, selected or open object: the command menu lists it first. */
  subject?: boolean;
  /** A glyph for the command menu row. */
  icon?: ReactNode;
  /** Muted text after the title in the command menu, such as the current value: "Doing". */
  hint?: string;
  /** Extra words the command menu matches on. */
  keywords?: ReadonlyArray<string>;
  /** Let the browser keep the key's default action too. */
  allowDefault?: boolean;
}

interface Entry {
  order: number;
  get: () => ReadonlyArray<KeyBinding>;
}

const entries = new Map<number, Entry>();
let nextOrder = 1;

const SCOPE_RANK: Record<KeyScope, number> = { list: 3, page: 2, global: 1 };

/** Every enabled binding, narrowest scope and latest mounted first. */
export function allBindings(): Array<KeyBinding> {
  const out: Array<{ binding: KeyBinding; order: number }> = [];
  for (const entry of entries.values()) {
    for (const binding of entry.get()) {
      if (binding.enabled !== false) {
        out.push({ binding, order: entry.order });
      }
    }
  }
  out.sort(
    (a, b) =>
      SCOPE_RANK[b.binding.scope ?? "page"] - SCOPE_RANK[a.binding.scope ?? "page"] ||
      b.order - a.order,
  );
  // The same id registered twice (a remount): keep the first, which wins anyway.
  const seen = new Set<string>();
  const unique: Array<KeyBinding> = [];
  for (const { binding } of out) {
    if (!seen.has(binding.id)) {
      seen.add(binding.id);
      unique.push(binding);
    }
  }
  return unique;
}

/** A binding's combos as a list. */
export function combosOf(binding: Pick<KeyBinding, "keys">): Array<string> {
  if (!binding.keys) {
    return [];
  }
  return typeof binding.keys === "string" ? [binding.keys] : [...binding.keys];
}

/**
 * Registers key bindings while the component is mounted. Pass a fresh array each render: the
 * latest `run` is always the one called, and the list can change (an action that appears only
 * with a selection). Bindings without `keys` are commands only: in ⌘K, never on the keyboard.
 */
export function useKeys(bindings: ReadonlyArray<KeyBinding>) {
  const latest = useRef(bindings);
  useLayoutEffect(() => {
    latest.current = bindings;
  });
  useEffect(() => {
    const order = nextOrder++;
    entries.set(order, { order, get: () => latest.current });
    return () => {
      entries.delete(order);
    };
  }, []);
}

// ---------------------------------------------------------------------------------------------
// Modal overlays (⌘K, pickers, menus, the shortcuts sheet) take the keyboard: while one is open,
// the registry dispatches nothing and the overlay handles its own keys.

let modals = 0;

/** Marks a modal overlay as open while `open` is true. */
export function useModal(open: boolean) {
  useEffect(() => {
    if (!open) {
      return;
    }
    modals += 1;
    return () => {
      modals -= 1;
    };
  }, [open]);
}

export const isModalOpen = () => modals > 0;

// ---------------------------------------------------------------------------------------------
// Esc goes back out, innermost first (docs/ux/README.md section 4): a menu, then a peek, then the
// selection, then the page. Each layer registers with a priority; the highest, then latest, wins.

export const ESC = { back: 0, selection: 10, peek: 20, menu: 30 } as const;

interface EscLayer {
  order: number;
  priority: number;
  get: () => (() => void) | undefined;
}
const escLayers = new Map<number, EscLayer>();

/** While mounted and `handler` is set, Esc runs it if nothing above it is open. */
export function useEscape(handler: (() => void) | undefined, priority: number) {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  useEffect(() => {
    const order = nextOrder++;
    escLayers.set(order, { order, priority, get: () => latest.current });
    return () => {
      escLayers.delete(order);
    };
  }, [priority]);
}

function runEscape(): boolean {
  const layers = [...escLayers.values()]
    .filter((layer) => layer.get())
    .sort((a, b) => b.priority - a.priority || b.order - a.order);
  const top = layers[0]?.get();
  if (top) {
    top();
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Use counts, per device, so the dock can fade keys a person already knows.

export const keyUses = memoryValue<Record<string, number>>({});
const USES_KEY = "bw.keyUses";

function noteUse(id: string) {
  const next = { ...keyUses.get(), [id]: (keyUses.get()[id] ?? 0) + 1 };
  keyUses.set(next);
  try {
    window.localStorage.setItem(USES_KEY, JSON.stringify(next));
  } catch {
    // Nothing to keep it in: the dock just stays.
  }
}

// ---------------------------------------------------------------------------------------------
// Dispatch

/** The first step of a sequence typed so far, such as "g" while waiting for "i". */
export const pendingStep = memoryValue<string | null>(null);
let pendingTimer: ReturnType<typeof setTimeout> | undefined;
let held: { key: string; binding: KeyBinding; at: number } | undefined;

function setPending(step: string | null) {
  clearTimeout(pendingTimer);
  pendingStep.set(step);
  if (step) {
    pendingTimer = setTimeout(() => pendingStep.set(null), 1200);
  }
}

/** Runs a binding by hand, as if its key was pressed: for the command menu and buttons. */
export function runBinding(binding: KeyBinding) {
  noteUse(binding.id);
  binding.run();
}

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || isModalOpen()) {
    return;
  }
  const step = stepOf(event);
  if (!step) {
    return;
  }
  const typing = isTyping(event);

  if (step === "escape") {
    if (typing) {
      if (isHTMLElement(event.target)) {
        event.target.blur();
      }
      event.preventDefault();
      return;
    }
    setPending(null);
    if (runEscape()) {
      event.preventDefault();
    }
    return;
  }

  const firing = (binding: KeyBinding, combo: string) =>
    !typing || (binding.inInputs ?? combo.includes("mod+"));
  const bindings = allBindings();
  const pending = pendingStep.get();

  if (pending) {
    setPending(null);
    for (const binding of bindings) {
      for (const combo of combosOf(binding)) {
        const steps = stepsOf(combo);
        if (
          steps.length === 2 &&
          steps[0] === pending &&
          steps[1] === step &&
          firing(binding, combo)
        ) {
          event.preventDefault();
          runBinding(binding);
          return;
        }
      }
    }
    // Not a known sequence: fall through and treat the key on its own.
  }

  for (const binding of bindings) {
    for (const combo of combosOf(binding)) {
      const steps = stepsOf(combo);
      if (steps.length === 1 && steps[0] === step && firing(binding, combo)) {
        if (event.repeat && binding.release) {
          event.preventDefault();
          return;
        }
        if (!binding.allowDefault) {
          event.preventDefault();
        }
        if (binding.release) {
          held = { key: event.code, binding, at: performance.now() };
        }
        runBinding(binding);
        return;
      }
    }
  }

  // The first step of a sequence ("g", "o"): wait for the next key.
  if (!typing && !step.includes("+")) {
    const starts = bindings.some((binding) =>
      combosOf(binding).some((combo) => {
        const steps = stepsOf(combo);
        return steps.length === 2 && steps[0] === step;
      }),
    );
    if (starts) {
      event.preventDefault();
      setPending(step);
    }
  }
}

function onKeyUp(event: KeyboardEvent) {
  if (held && event.code === held.key) {
    const { binding, at } = held;
    held = undefined;
    binding.release?.(performance.now() - at);
  }
}

let installed = false;

/** Starts listening. The app shell calls it once; calling again does nothing. */
export function installKeyboard() {
  if (installed || typeof window === "undefined") {
    return;
  }
  installed = true;
  try {
    const stored = z
      .record(z.string(), z.number())
      .safeParse(JSON.parse(window.localStorage.getItem(USES_KEY) ?? "{}"));
    if (stored.success) {
      keyUses.set(stored.data);
    }
  } catch {
    // Start counting afresh.
  }
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
}
