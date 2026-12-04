import { createFileRoute, redirect } from "@tanstack/react-router";

import { client } from "#/lib/orpc.ts";
import { getMe, isClient } from "#/lib/session.ts";

// Sends people where they belong: sign in, set up a first workspace, the inbox, or the portal.
export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const me = await getMe();
    if (!me) {
      throw redirect({ to: "/sign-in" });
    }
    const workspaces = await client.workspace.list();
    const [first] = workspaces;
    if (!first) {
      throw redirect({ to: "/welcome" });
    }
    // No active workspace yet, or it is one the person has since left: use their first.
    const active = workspaces.find((workspace) => workspace.id === me.activeWorkspaceId);
    if (!active) {
      await client.workspace.setActive({ workspaceId: first.id });
    }
    // Client members see the portal, everyone else their Inbox.
    throw redirect({ to: isClient((active ?? first).role) ? "/portal" : "/inbox" });
  },
});
