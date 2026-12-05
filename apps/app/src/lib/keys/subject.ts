// What single keys and the command menu act on right now: the open object, the selection, or the
// focused row (docs/ux/README.md section 6: "Acting on #214", "3 tasks").
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

export interface Subject {
  /** The object's key in mono, such as "#214" or "INV-0042". */
  key?: string;
  /** Its title, or for a selection "3 tasks". */
  label: string;
  /** A glyph before it, such as its status. */
  icon?: ReactNode;
}

interface Layer {
  order: number;
  get: () => Subject | null | undefined;
}
const layers = new Map<number, Layer>();
const listeners = new Set<() => void>();
let order = 1;
let snapshot: Subject | null = null;

function recompute() {
  const top = [...layers.values()]
    .sort((a, b) => b.order - a.order)
    .map((layer) => layer.get())
    .find(Boolean);
  const next = top ?? null;
  // Compared by key and label: the icon is a new element every render.
  if (next?.key !== snapshot?.key || next?.label !== snapshot?.label) {
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  }
}

/**
 * Declares what this component acts on while mounted. The latest mounted non-null subject wins,
 * so a peek over a list, or a selection over a focused row, takes over and gives back on close.
 */
export function useSubject(subject: Subject | null | undefined) {
  const latest = useRef(subject);
  useLayoutEffect(() => {
    latest.current = subject;
    recompute();
  });
  useEffect(() => {
    const mine = order++;
    layers.set(mine, { order: mine, get: () => latest.current });
    recompute();
    return () => {
      layers.delete(mine);
      recompute();
    };
  }, []);
}

/** The current subject, as React state. */
export function useCurrentSubject(): Subject | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => snapshot,
    () => null,
  );
}
