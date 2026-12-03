import { createFileRoute, redirect } from "@tanstack/react-router";

import { client } from "#/lib/orpc.ts";
import { getMe } from "#/lib/session.ts";

// Sends people where they belong: sign in, set up a first workspace, or the inbox.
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
    if (!workspaces.some((workspace) => workspace.id === me.activeWorkspaceId)) {
      await client.workspace.setActive({ workspaceId: first.id });
    }
    throw redirect({ to: "/inbox" });
  },
});
