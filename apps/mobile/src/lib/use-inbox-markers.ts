import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { deleteItemAsync, getItemAsync, setItemAsync } from "expo-secure-store";
import { useCallback, useEffect, useState } from "react";

import { parseInboxMarker } from "./inbox-state";
import type { InboxMarker, InboxMarkers } from "./inbox-state";

const empty: InboxMarkers = {};

/** Device-local Done and Snooze markers. Store each item separately to keep entries small. */
export function useInboxMarkers(scope: string | null, keys: ReadonlyArray<string>) {
  const [stored, setStored] = useState<{ scope: string; markers: InboxMarkers }>();
  const [now, setNow] = useState(Date.now);
  const markers = stored?.scope === scope ? (stored?.markers ?? empty) : empty;
  const scopeKey = useCallback(async () => {
    if (!scope) {
      throw new Error("Choose a workspace to change its Inbox.");
    }
    const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, scope);
    return `basewyse.inbox.${digest}`;
  }, [scope]);

  useEffect(() => {
    const unread = keys.filter((key) => !(key in markers));
    if (!scope || unread.length === 0) {
      return;
    }
    let current = true;
    void (async () => {
      const prefix = await scopeKey().catch(() => null);
      const loaded = await Promise.all(
        unread.map(async (key) => {
          const value = prefix ? await getItemAsync(`${prefix}.${key}`).catch(() => null) : null;
          return [key, parseInboxMarker(value)] as const;
        }),
      );
      if (current) {
        setStored((state) => ({
          scope,
          markers: {
            ...Object.fromEntries(loaded),
            ...(state?.scope === scope ? state.markers : null),
          },
        }));
        setNow(Date.now());
      }
    })();
    return () => {
      current = false;
    };
  }, [keys, markers, scope, scopeKey]);

  useEffect(() => {
    const until = keys.reduce((first, key) => {
      const value = markers[key];
      return typeof value === "number" && value > now ? Math.min(first, value) : first;
    }, Infinity);
    if (!Number.isFinite(until)) {
      return;
    }
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(60_000, Math.max(0, until - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [keys, markers, now]);

  const mark = useCallback(
    async (key: string, marker?: InboxMarker) => {
      if (!scope || !keys.includes(key)) {
        return;
      }
      const storageKey = `${await scopeKey()}.${key}`;
      if (marker === undefined) {
        await deleteItemAsync(storageKey);
      } else {
        await setItemAsync(storageKey, String(marker));
      }
      setStored((state) => ({
        scope,
        markers: { ...(state?.scope === scope ? state.markers : null), [key]: marker },
      }));
      setNow(Date.now());
    },
    [keys, scope, scopeKey],
  );

  return { markers, mark, now, markersLoaded: !scope || keys.every((key) => key in markers) };
}
