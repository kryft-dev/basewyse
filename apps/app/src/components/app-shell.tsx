// The shell moved to components/shell/ with the redesign. This module keeps the names pages built
// before it still import; delete it once none does.
import { use } from "react";

import { LiveContext } from "./shell/app-shell.tsx";

export { AppShell, LiveContext } from "./shell/app-shell.tsx";

/**
 * Was the "Live" pill in old page headers. The spec drops it (S1-23): only a quiet
 * "Reconnecting…" shows, and only when offline.
 */
export function LiveBadge() {
  const state = use(LiveContext);
  return state === "offline" ? (
    <span className="ml-auto text-sm text-faint" role="status">
      Reconnecting…
    </span>
  ) : (
    <span className="ml-auto" />
  );
}
