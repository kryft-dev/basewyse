import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { PortalHeading, PortalNote, PortalProjects } from "#/components/portal-overview.tsx";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/portal/projects/")({
  beforeLoad: ({ context }) => {
    if (!can(context.me, "portal.projects")) {
      throw redirect({ to: "/portal" });
    }
  },
  head: () => ({ meta: [{ title: "Projects" }] }),
  component: Projects,
});

function Projects() {
  const home = useQuery(orpc.portal.home.queryOptions());
  return (
    <>
      <PortalHeading>Projects</PortalHeading>
      {home.isError && <PortalNote alert>Couldn’t load your projects.</PortalNote>}
      {home.data && <PortalProjects projects={home.data.projects} />}
    </>
  );
}
