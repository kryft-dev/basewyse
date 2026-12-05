// Pinned (spec section 4): any page, object or view a person stars with ⌥F sits in the sidebar
// under Pinned, and O then its letter opens it. Kept per device until pins have a backend.
import { z } from "zod";

import { deviceValue } from "./device.ts";

export interface Pin {
  /** The app path with its search: "/projects/…", "/finance?tab=ledger". */
  href: string;
  label: string;
}

export const pins = deviceValue<ReadonlyArray<Pin>>(
  "pins",
  z.array(z.object({ href: z.string(), label: z.string() })),
  [],
);

export const isPinned = (list: ReadonlyArray<Pin>, href: string) =>
  list.some((pin) => pin.href === href);

/** Stars or unstars a page. Returns whether it is pinned now. */
export function togglePin(pin: Pin): boolean {
  const pinned = isPinned(pins.get(), pin.href);
  pins.set((list) => (pinned ? list.filter((one) => one.href !== pin.href) : [...list, pin]));
  return !pinned;
}

/** Each pin's letter for O then a letter: its first free letter, in order. */
export function pinLetters(list: ReadonlyArray<Pin>): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const pin of list) {
    const letters = [
      ...pin.label
        .toLowerCase()
        .replaceAll(/[^a-z]/g, "")
        .split(""),
      ..."abcdefghijklmnopqrstuvwxyz".split(""),
    ];
    const letter = letters.find((one) => !used.has(one));
    if (letter) {
      used.add(letter);
      out.set(pin.href, letter);
    }
  }
  return out;
}
