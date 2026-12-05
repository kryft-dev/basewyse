import { createFileRoute } from "@tanstack/react-router";

import { Icon } from "#/components/icons.tsx";

export const Route = createFileRoute("/_app/channels/")({
  component: NoChannel,
});

function NoChannel() {
  return (
    <div className="glass glass-card hidden flex-col items-center justify-center gap-2 px-6 py-14 text-center md:flex">
      <span className="grid size-12 place-items-center rounded-full bg-[rgb(var(--bw-hi-rgb)/0.8)]">
        <Icon name="channels" size={22} />
      </span>
      <p className="m-0 text-[17px] font-semibold">Pick a channel</p>
      <p className="m-0 max-w-[340px] text-[15px] text-muted">
        Talk with the team in general channels, and about each project in its own. Client channels
        are marked, so nobody forgets who will read them.
      </p>
    </div>
  );
}
