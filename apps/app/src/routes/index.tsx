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
    if (!me.activeWorkspaceId) {
      const [first] = await client.workspace.list();
      if (!first) {
        throw redirect({ to: "/welcome" });
      }
      await client.workspace.setActive({ workspaceId: first.id });
    }
    throw redirect({ to: "/inbox" });
  },
});
