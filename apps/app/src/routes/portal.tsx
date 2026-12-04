import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { PortalShell } from "#/components/portal-shell.tsx";
import { orpc } from "#/lib/orpc.ts";
import { getMe, isClient } from "#/lib/session.ts";

/** A client member in their active workspace, or a redirect to where they belong. */
async function requireClient() {
  const me = await getMe();
  if (!me) {
    throw redirect({ to: "/sign-in" });
  }
  if (!me.membership) {
    throw redirect({ to: "/" });
  }
  // Everyone who does the work has the agency's side instead.
  if (!isClient(me.membership.role)) {
    throw redirect({ to: "/inbox" });
  }
  return { me, membershipId: me.membership.id };
}

// The portal (CONTEXT.md, Portal): a client member's side of the workspace, at the same
// instance, in its own simpler frame with the workspace's name, logo and accent colour.
export const Route = createFileRoute("/portal")({
  beforeLoad: () => requireClient(),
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
  if (!brand.data) {
    return null;
  }
  return (
    <PortalShell
      brand={brand.data}
      companyName={home.data?.company?.name ?? null}
      userName={me.user.name}
    >
      <Outlet />
    </PortalShell>
  );
}
