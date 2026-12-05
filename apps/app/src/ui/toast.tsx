// Toasts (docs/ux/README.md section 7): done, won't do, archive, delete and move show one with
// Undo for 10 s; ⌘Z runs the latest Undo. Call toast() from anywhere; the shell draws them.
import { useEffect } from "react";

import { memoryValue } from "#/lib/device.ts";
import { useKeys } from "#/lib/keys/index.ts";

import { Button } from "./button.tsx";

export interface ToastOptions {
  /** What happened: "#214 done", "3 tasks moved to Website rebuild". */
  message: string;
  /** A muted second part: "Undo brings it back to Doing". */
  detail?: string;
  /** Puts it back. Shows Undo (⌘Z) for 10 s. */
  undo?: () => void | Promise<void>;
  /** "bad" for a failure: "Couldn't save #214. It's back as it was." */
  tone?: "bad";
  /** How long it stays, in ms: 10 s with Undo, else 4 s. */
  duration?: number;
}

interface Shown extends ToastOptions {
  id: number;
}

const toasts = memoryValue<ReadonlyArray<Shown>>([]);
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function dismissToast(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  toasts.set((current) => current.filter((one) => one.id !== id));
}

/** Shows a toast. Returns its id, for dismissToast. */
export function toast(options: ToastOptions | string): number {
  const one = typeof options === "string" ? { message: options } : options;
  const id = nextId++;
  toasts.set((current) => [...current.slice(-2), { ...one, id }]);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), one.duration ?? (one.undo ? 10_000 : 4000)),
  );
  return id;
}

async function undo(one: Shown) {
  dismissToast(one.id);
  try {
    await one.undo?.();
  } catch {
    toast({ message: "Couldn't undo that.", tone: "bad" });
  }
}

/** Draws the toasts and owns ⌘Z. The shell mounts it once. */
export function ToastHost() {
  const shown = toasts.use();
  const latestUndo = [...shown].reverse().find((one) => one.undo);
  useKeys([
    {
      id: "toast.undo",
      keys: "mod+z",
      title: latestUndo ? `Undo: ${latestUndo.message}` : "Undo",
      group: "General",
      scope: "global",
      // In a field, ⌘Z undoes typing.
      inInputs: false,
      enabled: Boolean(latestUndo),
      run: () => latestUndo && void undo(latestUndo),
    },
  ]);
  useEffect(() => () => timers.forEach((timer) => clearTimeout(timer)), []);
  return (
    <div className="bw-toasts" role="status" aria-live="polite">
      {shown.map((one) => (
        <div key={one.id} className="bw-toast bw-float" data-tone={one.tone}>
          <span className="msg">
            {one.message}
            {one.detail && <span> · {one.detail}</span>}
          </span>
          {one.undo ? (
            <Button keys="mod+z" onClick={() => void undo(one)}>
              Undo
            </Button>
          ) : (
            <Button
              tone="quiet"
              icon="x"
              aria-label="Dismiss"
              onClick={() => dismissToast(one.id)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
