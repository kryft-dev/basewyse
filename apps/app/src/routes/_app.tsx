import type { QueryClient } from "@tanstack/react-query";
import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "#/components/app-shell.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { resourceDestination } from "#/lib/resource-sign-in-path.ts";
import { getMe } from "#/lib/session.ts";

/** The signed-in user and their active workspace, or a redirect to sign in or to pick one. */
async function requireWorkspace(queryClient: QueryClient, href: string, preload: boolean) {
  let me = await getMe();
  const resource = resourceDestination(href);
  if (!me) {
    throw redirect({ to: "/sign-in", search: { returnTo: resource?.href } });
  }
  const workspaces = await client.workspace.list();
  if (
    resource &&
    !resource.client &&
    resource.workspaceId &&
    resource.workspaceId !== me.activeWorkspaceId &&
    !preload
  ) {
    const target = workspaces.find((one) => one.id === resource.workspaceId && !one.client);
    if (!target) {
      throw notFound();
    }
    await client.workspace.setActive({ workspaceId: target.id });
    queryClient.clear();
    me = await getMe();
  }
  const workspace = workspaces.find((item) => item.id === me?.activeWorkspaceId);
  if (!me || !workspace) {
    throw redirect({ to: "/" });
  }
  // Client members see the portal, never the agency's side (ADR 0003).
  if (workspace.client) {
    throw redirect({ to: "/portal" });
  }
  return { me, workspace };
}

// Every page inside a workspace: one shell and one realtime socket while moving between them.
export const Route = createFileRoute("/_app")({
  beforeLoad: ({ context, location, preload }) =>
    requireWorkspace(context.queryClient, location.href, preload),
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
      permissions={me.membership?.permissions ?? []}
    >
      <Outlet />
    </AppShell>
  );
}
