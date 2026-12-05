// Preferences kept on this device only (theme, sidebar, pins, key dock): localStorage under
// `bw.<name>`, JSON-encoded and checked against a schema, shared live between components and
// tabs. The server render and the first client render see the default, so hydration never
// mismatches; the stored value follows in the next render.
import { useSyncExternalStore } from "react";
import type { z } from "zod";

type Updater<T> = T | ((current: T) => T);

const isUpdateFunction = <T>(next: Updater<T>): next is (current: T) => T =>
  typeof next === "function";

export interface DeviceValue<T> {
  /** The current value, or the default on the server. */
  get: () => T;
  set: (next: Updater<T>) => void;
  subscribe: (listener: () => void) => () => void;
  /** The current value as React state. */
  use: () => T;
}

const KEY_PREFIX = "bw.";

/** A value stored on this device, valid by `schema`. Create each once, at module level. */
export function deviceValue<T>(name: string, schema: z.ZodType<T>, fallback: T): DeviceValue<T> {
  const key = KEY_PREFIX + name;
  const listeners = new Set<() => void>();
  let cache: { raw: string | null; value: T } | undefined;

  const read = (): T => {
    if (typeof window === "undefined") {
      return fallback;
    }
    let raw: string | null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      return cache?.value ?? fallback;
    }
    if (cache && cache.raw === raw) {
      return cache.value;
    }
    let value = fallback;
    if (raw !== null) {
      try {
        const parsed = schema.safeParse(JSON.parse(raw));
        value = parsed.success ? parsed.data : fallback;
      } catch {
        value = fallback;
      }
    }
    cache = { raw, value };
    return value;
  };

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const set: DeviceValue<T>["set"] = (next) => {
    const value = isUpdateFunction(next) ? next(read()) : next;
    const raw = JSON.stringify(value);
    try {
      window.localStorage.setItem(key, raw);
    } catch {
      // Private mode or full storage: keep it for this page only.
    }
    cache = { raw, value };
    notify();
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) {
        listener();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  };

  return {
    get: read,
    set,
    subscribe,
    use: () => useSyncExternalStore(subscribe, read, () => fallback),
  };
}

/** A tiny in-memory store with a React hook, for app-wide UI state that is not persisted. */
export function memoryValue<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const get = () => value;
  const set = (next: Updater<T>) => {
    value = isUpdateFunction(next) ? next(value) : next;
    for (const listener of listeners) {
      listener();
    }
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    get,
    set,
    subscribe,
    use: () => useSyncExternalStore(subscribe, get, () => initial),
  };
}
