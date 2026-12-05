import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { Mentions } from "#/components/chat.tsx";
import { OverdueDeals } from "#/components/deals.tsx";
import { LeadBriefs } from "#/components/leads.tsx";
import { OverdueInvoices } from "#/components/money.tsx";
import { ApprovalsForYou } from "#/components/production.tsx";
import { AddTask, TaskList } from "#/components/tasks.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/inbox")({
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.inbox.list.queryOptions()),
  head: () => ({ meta: [{ title: "Inbox · Basewyse" }] }),
  component: InboxPage,
});

type View = "needs-you" | "waiting";

function InboxPage() {
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  const [view, setView] = useState<View>("needs-you");
  const needsYou = inbox.data?.items ?? [];
  const deals = inbox.data?.deals ?? [];
  const mentions = inbox.data?.mentions ?? [];
  const invoices = inbox.data?.invoices ?? [];
  const briefs = inbox.data?.briefs ?? [];
  const reviews = inbox.data?.reviews ?? [];
  const approvals = inbox.data?.approvals ?? [];
  const waiting = inbox.data?.waitingOnOthers ?? [];

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Inbox</h1>
        <div className="glass ml-2 flex rounded-[16px] p-1" role="tablist" aria-label="Inbox">
          <Segment
            selected={view === "needs-you"}
            onSelect={() => setView("needs-you")}
            label={`Needs you · ${needsYou.length + deals.length + mentions.length + invoices.length + briefs.length + reviews.length + approvals.length}`}
          />
          <Segment
            selected={view === "waiting"}
            onSelect={() => setView("waiting")}
            label={`Waiting on others · ${waiting.length}`}
          />
        </div>
        <LiveBadge />
      </header>

      <AddTask placeholder="Add a task for yourself" />

      {view === "needs-you" && <Mentions mentions={mentions} />}

      {view === "needs-you" && <OverdueInvoices invoices={invoices} />}

      {view === "needs-you" && <OverdueDeals deals={deals} />}

      {view === "needs-you" && <LeadBriefs briefs={briefs} />}

      {view === "needs-you" && <ApprovalsForYou approvals={approvals} />}

      {view === "needs-you" && reviews.length > 0 && (
        <TaskList
          label={`For you to review · ${reviews.length}`}
          tasks={reviews}
          error={false}
          empty={{ title: "", text: "" }}
        />
      )}

      {view === "needs-you" ? (
        <TaskList
          label="Needs you"
          tasks={needsYou}
          error={inbox.isError}
          empty={{
            title:
              deals.length + mentions.length + invoices.length + briefs.length > 0
                ? "No tasks need you"
                : "Nothing needs you",
            text: "Add a task above, and it will show up here.",
          }}
        />
      ) : (
        <TaskList
          label="Waiting on others"
          tasks={waiting}
          error={inbox.isError}
          empty={{
            title: "Nothing is waiting on others",
            text: "Tasks you put on other people show up here until they are done.",
          }}
        />
      )}
    </>
  );
}

/** One choice in a glass segmented control: the chosen one is a white pill. */
function Segment({
  selected,
  onSelect,
  label,
}: {
  selected: boolean;
  onSelect: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={`inline-flex h-8 cursor-pointer items-center rounded-[12px] border-0 px-3.5 font-[inherit] text-sm font-semibold text-ink ${selected ? "bg-surface shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.1)]" : "bg-transparent text-muted hover:text-ink"}`}
    >
      {label}
    </button>
  );
}
