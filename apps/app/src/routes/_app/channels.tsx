import { createFileRoute, Outlet, useParams } from "@tanstack/react-router";

import { LiveBadge } from "#/components/app-shell.tsx";
import { ChannelList } from "#/components/chat.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/channels")({
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.channel.list.queryOptions()),
  head: () => ({ meta: [{ title: "Channels · Basewyse" }] }),
  component: ChannelsLayout,
});

/** The channel list beside the open channel. Below 768 px, one or the other. */
function ChannelsLayout() {
  const { channelId } = useParams({ strict: false });
  return (
    <>
      <header className={`flex items-center gap-3 ${channelId ? "max-md:hidden" : ""}`}>
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Channels</h1>
        <LiveBadge />
      </header>
      <div className="grid min-h-0 gap-4 md:h-[calc(100dvh-7.5rem)] md:grid-cols-[272px_minmax(0,1fr)]">
        <div className={`flex min-h-0 flex-col ${channelId ? "max-md:hidden" : ""}`}>
          <ChannelList activeId={channelId} />
        </div>
        <Outlet />
      </div>
    </>
  );
}
