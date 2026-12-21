import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";

import { ChannelView } from "#/components/chat.tsx";
import { Icon } from "#/components/icons.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/portal/channels/$channelId")({
  loader: async ({ context, params }) => {
    const channel = await context.queryClient.ensureQueryData(
      orpc.channel.get.queryOptions({ input: { id: params.channelId } }),
    );
    if (channel.kind !== "client" || channel.project || !channel.programme) {
      throw notFound();
    }
    return channel.name;
  },
  head: ({ loaderData }) => ({ meta: [{ title: loaderData ?? "Programme chat" }] }),
  component: ProgrammeChat,
  errorComponent: Unavailable,
  notFoundComponent: Unavailable,
});

function Unavailable() {
  return (
    <section className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This chat is unavailable</p>
      <Link to="/portal" className="mt-2 inline-block text-sm font-semibold text-ink">
        Back to your portal
      </Link>
    </section>
  );
}

function ProgrammeChat() {
  const { channelId } = Route.useParams();
  const { membershipId } = Route.useRouteContext();
  const page = useQuery({
    ...orpc.channel.get.queryOptions({ input: { id: channelId } }),
    retry: false,
  });
  const channel = page.data;
  if (
    page.isError ||
    !channel ||
    channel.kind !== "client" ||
    channel.project ||
    !channel.programme
  ) {
    return <Unavailable />;
  }
  return (
    <>
      <Link to="/portal" className="btn btn-glass btn-small w-fit no-underline">
        <Icon name="back" size={16} />
        Portal
      </Link>
      <ChannelView
        channelId={channelId}
        portal={{ me: membershipId }}
        className="h-[min(700px,calc(100dvh-13rem))] min-h-[420px]"
        header={<h1 className="m-0 text-lg font-semibold">{channel.programme.name} chat</h1>}
      />
    </>
  );
}
