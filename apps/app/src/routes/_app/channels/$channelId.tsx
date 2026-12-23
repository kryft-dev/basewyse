import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";

import { ChannelView } from "#/components/chat.tsx";
import { Icon } from "#/components/icons.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/channels/$channelId")({
  validateSearch: z.object({ messageId: z.uuid().optional(), threadId: z.uuid().optional() }),
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(orpc.channel.get.queryOptions({ input: { id: params.channelId } }))
      // A channel the caller may not read shows its own message, not an error page.
      .catch(() => undefined),
  component: ChannelPage,
});

function ChannelPage() {
  const { channelId } = Route.useParams();
  const { messageId, threadId } = Route.useSearch();
  const navigate = Route.useNavigate();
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
        messageId={messageId}
        threadId={threadId}
        onNavigate={(search) => void navigate({ search })}
        className="h-[calc(100dvh-13rem)] md:h-full"
      />
    </div>
  );
}
