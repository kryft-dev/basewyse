import type { ApiClient } from "@basewyse/api/client";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { Mentions, channelTitle } from "#/components/chat.tsx";
import { Icon } from "#/components/icons.tsx";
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

/**
 * Everything waiting on the signed-in member, grouped by kind (usability session 1): what agents
 * and others ask them to approve or sign first, then what to read and review, then money and
 * deals, then their tasks. The strip at the top counts each kind and jumps to it.
 */
function InboxPage() {
  const inbox = useQuery(orpc.inbox.list.queryOptions());
  const channels = useQuery(orpc.channel.list.queryOptions());
  const [view, setView] = useState<View>("needs-you");
  const needsYou = inbox.data?.items ?? [];
  const deals = inbox.data?.deals ?? [];
  const mentions = inbox.data?.mentions ?? [];
  const invoices = inbox.data?.invoices ?? [];
  const briefs = inbox.data?.briefs ?? [];
  const reviews = inbox.data?.reviews ?? [];
  const approvals = inbox.data?.approvals ?? [];
  const signatures = inbox.data?.signatures ?? [];
  const waiting = inbox.data?.waitingOnOthers ?? [];
  const unread = (channels.data?.channels ?? []).filter((one) => one.unreadCount > 0);

  const kinds = [
    { id: "approvals", label: "Approvals", count: approvals.length },
    { id: "to-sign", label: "To sign", count: signatures.length },
    { id: "reviews", label: "Reviews", count: reviews.length },
    { id: "mentions", label: "Mentions", count: mentions.length },
    { id: "unread", label: "Unread channels", count: unread.length },
    { id: "invoices", label: "Overdue invoices", count: invoices.length },
    { id: "deals", label: "Overdue deals", count: deals.length },
    { id: "briefs", label: "Lead briefs", count: briefs.length },
    { id: "tasks", label: "Tasks", count: needsYou.length },
  ].filter((one) => one.count > 0);
  const total = kinds.reduce((sum, one) => sum + one.count, 0) - unread.length;

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[28px] font-bold tracking-[-0.025em]">Inbox</h1>
        <div className="glass ml-2 flex rounded-[14px] p-1" role="tablist" aria-label="Inbox">
          <Segment
            selected={view === "needs-you"}
            onSelect={() => setView("needs-you")}
            label={`Needs you · ${total}`}
          />
          <Segment
            selected={view === "waiting"}
            onSelect={() => setView("waiting")}
            label={`Waiting on others · ${waiting.length}`}
          />
        </div>
        <LiveBadge />
      </header>

      {view === "needs-you" && kinds.length > 0 && (
        <nav aria-label="Kinds in your inbox" className="flex flex-wrap gap-2">
          {kinds.map((one) => (
            <a
              key={one.id}
              href={`#${one.id}`}
              className="glass inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold text-ink no-underline hover:bg-[var(--bw-selected)]"
            >
              {one.label}
              <span className="text-muted tabular-nums">{one.count}</span>
            </a>
          ))}
        </nav>
      )}

      <AddTask placeholder="Add a task for yourself" />

      {view === "needs-you" ? (
        <>
          <Kind id="approvals">
            <ApprovalsForYou approvals={approvals} />
          </Kind>
          <Kind id="to-sign">
            <ToSign documents={signatures} />
          </Kind>
          {reviews.length > 0 && (
            <Kind id="reviews">
              <TaskList
                label={`For you to review · ${reviews.length}`}
                tasks={reviews}
                error={false}
                empty={{ title: "", text: "" }}
              />
            </Kind>
          )}
          <Kind id="mentions">
            <Mentions mentions={mentions} />
          </Kind>
          <Kind id="unread">
            <UnreadChannels channels={unread} />
          </Kind>
          <Kind id="invoices">
            <OverdueInvoices invoices={invoices} />
          </Kind>
          <Kind id="deals">
            <OverdueDeals deals={deals} />
          </Kind>
          <Kind id="briefs">
            <LeadBriefs briefs={briefs} />
          </Kind>
          <Kind id="tasks">
            <TaskList
              label={`Tasks · ${needsYou.length}`}
              tasks={needsYou}
              error={inbox.isError}
              empty={{
                title: total > 0 ? "No tasks need you" : "Nothing needs you",
                text: "Add a task above, and it will show up here.",
              }}
            />
          </Kind>
        </>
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

/** A kind's place in the Inbox, for the strip at the top to jump to. */
function Kind({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div id={id} className="scroll-mt-4 empty:hidden">
      {children}
    </div>
  );
}

type Signature = Awaited<ReturnType<ApiClient["inbox"]["list"]>>["signatures"][number];

/** Documents out for signing that wait on the member's signature for the agency. */
function ToSign({ documents }: { documents: ReadonlyArray<Signature> }) {
  if (documents.length === 0) {
    return null;
  }
  return (
    <section aria-label="Documents to sign" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">To sign · {documents.length}</h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {documents.map((one, index) => (
          <li key={one.id} className={index > 0 ? "border-t border-line" : ""}>
            <Link
              to="/documents/$documentId"
              params={{ documentId: one.id }}
              className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-3.5 text-ink no-underline transition-colors hover:bg-[rgb(var(--bw-hi-rgb)/0.45)]"
            >
              <span
                aria-hidden="true"
                className="grid size-9 place-items-center rounded-full bg-[rgb(var(--bw-wait-rgb)/0.18)] text-wait"
              >
                <Icon name="document" size={17} />
              </span>
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-[15px] font-semibold">{one.title}</span>
                <span className="truncate text-[13px] text-muted">
                  {one.company?.name ?? "Internal"} · {one.signers.signed} of {one.signers.total}{" "}
                  signed
                </span>
              </span>
              <Icon name="chevron" size={16} color="var(--bw-muted)" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

type ChannelRow = Awaited<ReturnType<ApiClient["channel"]["list"]>>["channels"][number];

/** Channels with messages the member has not read. */
function UnreadChannels({ channels }: { channels: ReadonlyArray<ChannelRow> }) {
  if (channels.length === 0) {
    return null;
  }
  return (
    <section aria-label="Unread channels" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">Unread channels · {channels.length}</h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {channels.map((one, index) => (
          <li key={one.id} className={index > 0 ? "border-t border-line" : ""}>
            <Link
              to="/channels/$channelId"
              params={{ channelId: one.id }}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3 text-ink no-underline transition-colors hover:bg-[rgb(var(--bw-hi-rgb)/0.45)]"
            >
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-[15px] font-semibold">{channelTitle(one)}</span>
                {one.kind === "client" && (
                  <span className="truncate text-[13px] text-wait">
                    Client channel{one.company ? ` · ${one.company.name}` : ""}
                  </span>
                )}
              </span>
              <span className="flex items-center gap-3">
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-on-accent tabular-nums">
                  {one.unreadCount}
                </span>
                <Icon name="chevron" size={16} color="var(--bw-muted)" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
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
