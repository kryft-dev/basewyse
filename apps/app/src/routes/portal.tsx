import { useQuery } from "@tanstack/react-query";
import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router";

import { usePortalReviews } from "#/components/portal-overview.tsx";
import { PortalShell } from "#/components/portal-shell.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { resourceDestination } from "#/lib/resource-sign-in-path.ts";
import { can, getMe } from "#/lib/session.ts";

// The portal (CONTEXT.md, Portal): a client member's side of the workspace, at the same
// instance, in its own simpler frame with the workspace's name, logo and accent colour.
export const Route = createFileRoute("/portal")({
  beforeLoad: async ({ context, location, preload }) => {
    let me = await getMe();
    const destination = resourceDestination(location.href);
    const resource = destination?.client ? destination : undefined;
    if (!me) {
      throw redirect({ to: "/sign-in", search: { returnTo: resource?.href } });
    }
    // A fresh session has no active workspace. An emailed link can identify a workspace the
    // caller already belongs to as a client. The resource lookup still checks their company and programme.
    if (
      resource &&
      !preload &&
      (!me.membership || (resource.workspaceId && resource.workspaceId !== me.activeWorkspaceId))
    ) {
      const workspaces = (await client.workspace.list()).filter((workspace) => workspace.client);
      const target = resource.workspaceId
        ? workspaces.find((workspace) => workspace.id === resource.workspaceId)
        : workspaces.length === 1
          ? workspaces[0]
          : undefined;
      if (target) {
        await client.workspace.setActive({ workspaceId: target.id });
        context.queryClient.clear();
        me = await getMe();
      } else if (resource.workspaceId) {
        throw notFound();
      }
    }
    if (!me?.membership) {
      throw redirect({ to: "/" });
    }
    if (!me.membership.client) {
      throw redirect({ to: "/inbox" });
    }
    return { me, membershipId: me.membership.id };
  },
  loader: async ({ context }) => {
    const [brand] = await Promise.all([
      context.queryClient.ensureQueryData(orpc.workspace.brand.queryOptions()),
      context.queryClient.ensureQueryData(orpc.portal.home.queryOptions()),
    ]);
    return { brandName: brand.name };
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.brandName ?? "Portal" }] }),
  component: PortalLayout,
});

function PortalLayout() {
  const { me } = Route.useRouteContext();
  const brand = useQuery(orpc.workspace.brand.queryOptions());
  const home = useQuery(orpc.portal.home.queryOptions());
  const mayReview = can(me, "portal.approvals");
  const reviews = usePortalReviews(mayReview);
  const reviewCount = mayReview
    ? (reviews.data ?? []).filter((one) => one.status === "pending").length
    : 0;
  if (!brand.data) {
    return null;
  }
  return (
    <PortalShell
      brand={brand.data}
      companyName={home.data?.company?.name ?? null}
      userName={me.user.name}
      permits={(permission) => can(me, permission)}
      reviewCount={reviewCount}
    >
      <Outlet />
    </PortalShell>
  );
}
