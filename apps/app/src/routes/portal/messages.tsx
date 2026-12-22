import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";

import { Icon } from "#/components/icons.tsx";
import {
  PortalHeading,
  PortalNote,
  portalRows,
  ProgrammeGroups,
} from "#/components/portal-overview.tsx";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/portal/messages")({
  beforeLoad: ({ context }) => {
    if (!can(context.me, "portal.channel")) {
      throw redirect({ to: "/portal" });
    }
  },
  head: () => ({ meta: [{ title: "Messages" }] }),
  component: Messages,
});

function Messages() {
  const home = useQuery(orpc.portal.home.queryOptions());
  const channels = home.data?.messageChannels;
  return (
    <>
      <PortalHeading>Messages</PortalHeading>
      {home.isError && <PortalNote alert>Couldn’t load your conversations.</PortalNote>}
      {channels &&
        (channels.length === 0 ? (
          <PortalNote>Conversations with your team will appear here.</PortalNote>
        ) : (
          <ProgrammeGroups items={channels} direct="Direct conversations">
            {(items) => (
              <ul className={portalRows}>
                {items.map((channel) => (
                  <li key={channel.id}>
                    <Link
                      to="/portal/channels/$channelId"
                      params={{ channelId: channel.id }}
                      className="flex items-center gap-3 rounded-2xl px-4 py-3.5 text-ink no-underline hover:bg-glass-hover sm:px-5"
                    >
                      <Icon name="channels" />
                      <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
                        {channel.project?.name ?? channel.name}
                      </span>
                      {channel.unreadCount > 0 && (
                        <span className="rounded-full bg-hover px-2 py-1 text-xs font-semibold text-ink">
                          {channel.unreadCount} unread
                        </span>
                      )}
                      <Icon name="chevron" size={16} color="var(--bw-muted)" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </ProgrammeGroups>
        ))}
    </>
  );
}
