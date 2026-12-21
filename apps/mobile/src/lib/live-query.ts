import { useCallback, useEffect, useRef, useState } from "react";

import { describeError, isAccessDenied } from "./api";
import type { ApiClient } from "./api";
import { useInbox } from "./inbox";
import { useSession } from "./session";

/**
 * Loads something through the API and loads it again whenever the realtime socket says the
 * workspace changed (the inbox provider passes those on), or on refresh. Pass a stable `load`
 * (defined outside the component, or from useCallback), as a new one loads again.
 */
export function useLiveQuery<T>(load: (api: ApiClient) => Promise<T>) {
  const { api } = useSession();
  const { onChange } = useInbox();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** Each fetch gets a number, so a slow older answer never overwrites a newer one. */
  const latest = useRef(0);

  const fetchIt = useCallback(async () => {
    if (!api) {
      return;
    }
    const call = ++latest.current;
    try {
      const result = await load(api);
      if (call === latest.current) {
        setData(result);
        setError(null);
      }
    } catch (error_) {
      if (call === latest.current) {
        if (isAccessDenied(error_)) {
          setData(null);
        }
        setError(describeError(error_));
      }
    }
  }, [api, load]);

  useEffect(() => {
    // The state changes only once the request answers, never synchronously.
    // oxlint-disable-next-line react/set-state-in-effect
    void fetchIt();
  }, [fetchIt]);
  useEffect(() => onChange(() => void fetchIt()), [onChange, fetchIt]);

  /** Pull to refresh: shows the spinner until the answer is in. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    await fetchIt();
    setRefreshing(false);
  }, [fetchIt]);
  /** Load again quietly, after a change made here. */
  const reload = useCallback(() => void fetchIt(), [fetchIt]);

  return { data, error, refreshing, refresh, reload };
}
