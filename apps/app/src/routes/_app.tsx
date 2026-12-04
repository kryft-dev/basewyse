import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "#/components/app-shell.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { getMe, isClient, leadsWorkspace } from "#/lib/session.ts";

/** The signed-in user and their active workspace, or a redirect to sign in or to pick one. */
async function requireWorkspace() {
  const me = await getMe();
  if (!me) {
    throw redirect({ to: "/sign-in" });
  }
  if (!me.activeWorkspaceId) {
    throw redirect({ to: "/" });
  }
  const workspaces = await client.workspace.list();
  const workspace = workspaces.find((item) => item.id === me.activeWorkspaceId);
  if (!workspace) {
    throw redirect({ to: "/" });
  }
  // Client members see the portal, never the agency's side (ADR 0003).
  if (isClient(workspace.role)) {
    throw redirect({ to: "/portal" });
  }
  return { me, workspace };
}

// Every page inside a workspace: one shell and one realtime socket while moving between them.
export const Route = createFileRoute("/_app")({
  beforeLoad: () => requireWorkspace(),
  // The shell shows the inbox count, and task lists tell the caller's own tasks by it.
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.inbox.list.queryOptions()),
  component: AppLayout,
});

function AppLayout() {
  const { me, workspace } = Route.useRouteContext();
  return (
    <AppShell
      workspaceName={workspace.name}
      userName={me.user.name}
      leads={leadsWorkspace(workspace.role)}
    >
      <Outlet />
    </AppShell>
  );
}
