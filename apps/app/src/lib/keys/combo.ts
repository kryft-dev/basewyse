import { useSyncExternalStore } from "react";

import { isHTMLElement, isInputElement } from "../dom.ts";

// Key combos as text: "mod+k", "shift+x", "alt+f", "?", "[", "space", "enter", and sequences
// as space-separated steps: "g i", "o h". `mod` is ⌘ on Apple devices and Ctrl elsewhere.

export const isApple =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

const MODS = ["mod", "alt", "shift"] as const;

/** The step a keydown makes, in the same form as a binding's step: "mod+shift+k", "?", "j". */
export function stepOf(event: KeyboardEvent): string | undefined {
  const key = keyName(event);
  if (!key || key === "meta" || key === "control" || key === "alt" || key === "shift") {
    return undefined;
  }
  const mod = isApple ? event.metaKey : event.ctrlKey;
  const parts: Array<string> = [];
  if (mod) {
    parts.push("mod");
  }
  if (event.altKey) {
    parts.push("alt");
  }
  // Shift is part of a letter's or a named key's combo, but a symbol already says it ("?", "{").
  if (event.shiftKey && (/^[a-z0-9]$/.test(key) || key.length > 1)) {
    parts.push("shift");
  }
  parts.push(key);
  return parts.join("+");
}

/** The key's name: letters and digits by position (so ⌥F is "f"), others by what they type. */
function keyName(event: KeyboardEvent): string | undefined {
  const code = event.code ?? "";
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3).toLowerCase();
  }
  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5);
  }
  const key = event.key;
  if (!key) {
    return undefined;
  }
  if (key === " ") {
    return "space";
  }
  if (key === "Esc") {
    return "escape";
  }
  return key.toLowerCase();
}

const MOD_NAMES: ReadonlySet<string> = new Set(MODS);

const ALIASES = new Map([
  ["esc", "escape"],
  ["up", "arrowup"],
  ["down", "arrowdown"],
  ["left", "arrowleft"],
  ["right", "arrowright"],
  ["return", "enter"],
  ["cmd", "mod"],
]);

/** A binding's step written canonically: modifiers in a fixed order, lowercase. */
export function normaliseStep(step: string): string {
  const parts = step
    .toLowerCase()
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  // "shift++" or "+" alone: the plus key.
  if (step.endsWith("++") || step === "+") {
    parts.push("+");
  }
  const key = parts.filter((part) => !MOD_NAMES.has(part)).at(-1) ?? "";
  const mods = MODS.filter((mod) => parts.includes(mod));
  return [...mods, ALIASES.get(key) ?? key].join("+");
}

/** The steps of a combo: "g i" → ["g", "i"]. */
export function stepsOf(combo: string): Array<string> {
  return combo
    .trim()
    .split(/\s+/)
    .map((step) => normaliseStep(step));
}

function glyphs(apple: boolean) {
  return new Map([
    ["mod", apple ? "⌘" : "Ctrl"],
    ["alt", apple ? "⌥" : "Alt"],
    ["shift", "⇧"],
    ["enter", "↵"],
    ["escape", "Esc"],
    ["arrowup", "↑"],
    ["arrowdown", "↓"],
    ["arrowleft", "←"],
    ["arrowright", "→"],
    ["space", "Space"],
    ["tab", "Tab"],
    ["backspace", "⌫"],
    ["delete", "Del"],
  ]);
}

/**
 * A combo as the caps to draw: "mod+k" → ["⌘K"], "g i" → ["G", "I"], "shift+x" → ["⇧X"].
 * Each step is one cap, its modifiers joined in front as macOS writes them ("Ctrl+K" elsewhere).
 * Pass `apple` from `useApple()` in components, so the server render and hydration agree.
 */
export function capsOf(combo: string, apple = isApple): Array<string> {
  const names = glyphs(apple);
  return stepsOf(combo).map((step) => {
    const parts = step.split("+");
    const key = parts.at(-1) ?? "";
    const mods = parts.slice(0, -1).map((mod) => names.get(mod) ?? mod);
    const name = names.get(key) ?? (key.length === 1 ? key.toUpperCase() : key);
    return [...mods, name].join(apple ? "" : "+");
  });
}

/** Whether the event happened while typing into a field. */
export function isTyping(event: KeyboardEvent): boolean {
  const target = event.target;
  if (!isHTMLElement(target)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  if (target.tagName === "TEXTAREA" || target.tagName === "SELECT") {
    return true;
  }
  if (isInputElement(target)) {
    const type = target.type;
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color"].includes(type);
  }
  return false;
}

const never = () => () => {};

/** Whether this is an Apple device, as React state: false on the server and during hydration. */
export function useApple(): boolean {
  return useSyncExternalStore(
    never,
    () => isApple,
    () => false,
  );
}
