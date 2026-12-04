import { createFileRoute, Link } from "@tanstack/react-router";

import { ChannelView } from "#/components/chat.tsx";
import { Icon } from "#/components/icons.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/channels/$channelId")({
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(orpc.channel.get.queryOptions({ input: { id: params.channelId } }))
      // A channel the caller may not read shows its own message, not an error page.
      .catch(() => undefined),
  component: ChannelPage,
});

function ChannelPage() {
  const { channelId } = Route.useParams();
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <Link
        to="/channels"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline md:hidden"
      >
        <Icon name="back" size={16} />
        Channels
      </Link>
      <ChannelView
        key={channelId}
        channelId={channelId}
        className="h-[calc(100dvh-13rem)] md:h-full"
      />
    </div>
  );
}
