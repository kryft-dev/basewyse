import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { z } from "zod";

import { ChannelView } from "#/components/chat.tsx";
import { Icon } from "#/components/icons.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/portal/channels/$channelId")({
  validateSearch: z.object({ messageId: z.uuid().optional(), threadId: z.uuid().optional() }),
  loader: async ({ context, params }) => {
    const channel = await context.queryClient.ensureQueryData(
      orpc.channel.get.queryOptions({ input: { id: params.channelId } }),
    );
    if (channel.kind !== "client") {
      throw notFound();
    }
    return channel.name;
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData ?? "Conversation" }] }),
  component: PortalConversation,
  errorComponent: Unavailable,
  notFoundComponent: Unavailable,
});

function Unavailable() {
  return (
    <section className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This chat is unavailable</p>
      <Link to="/portal/messages" className="mt-2 inline-block text-sm font-semibold text-ink">
        Back to messages
      </Link>
    </section>
  );
}

function PortalConversation() {
  const { channelId } = Route.useParams();
  const { messageId, threadId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { membershipId } = Route.useRouteContext();
  const page = useQuery({
    ...orpc.channel.get.queryOptions({ input: { id: channelId } }),
    retry: false,
  });
  const channel = page.data;
  if (page.isError || !channel || channel.kind !== "client") {
    return <Unavailable />;
  }
  return (
    <>
      <Link to="/portal/messages" className="btn btn-glass btn-small w-fit no-underline">
        <Icon name="back" size={16} />
        Messages
      </Link>
      <ChannelView
        key={channelId}
        channelId={channelId}
        messageId={messageId}
        threadId={threadId}
        onNavigate={(search) => void navigate({ search })}
        portal={{ me: membershipId }}
        className="h-[min(700px,calc(100dvh-13rem))] min-h-[420px]"
        header={
          <h1 className="m-0 text-lg font-semibold">{channel.project?.name ?? channel.name}</h1>
        }
      />
    </>
  );
}
