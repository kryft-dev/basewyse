// The outreach log (CONTEXT.md, Outreach log): every email, call and message reps logged against
// leads and deals, newest first, one row each, grouped by day. A touch is never changed or
// deleted; a mistake is put right by a new touch logged from the lead or deal. Enter opens what
// the touch was about; the proof opens from the row's menu.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import { addDays, TableSkeleton } from "#/components/finance/common.tsx";
import { SalesThread } from "#/components/sales/deals.tsx";
import { CHANNELS, channelWords, openProof, whenText } from "#/components/sales/touches.tsx";
import type { Touch } from "#/components/sales/touches.tsx";
import { count } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules, FilterChips, useUrlFilters } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { GroupHeader, List, Row } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";
import { AgentChip, Avatar } from "#/ui/people.tsx";

const PERIODS = ["week", "month", "all"] as const;
type Period = (typeof PERIODS)[number];
const PERIOD_WORDS: Record<Period, string> = {
  week: "Last 7 days",
  month: "Last 30 days",
  all: "Latest 500",
};
const PERIOD_FROM: Record<Period, number | null> = { week: -6, month: -29, all: null };

const touchesQuery = (period: Period) => {
  const days = PERIOD_FROM[period];
  return orpc.outreach.list.queryOptions({
    input: { from: days === null ? undefined : addDays(days), limit: 500 },
  });
};

export const Route = createFileRoute("/_app/sales/outreach")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    period: z.enum(PERIODS).optional(),
    filter: z.string().optional(),
  }),
  loaderDeps: ({ search }) => ({ period: search.period ?? "week" }),
  loader: ({ context, deps }) =>
    Promise.all([
      context.queryClient.prefetchQuery(touchesQuery(deps.period)),
      context.queryClient.prefetchQuery(orpc.deal.list.queryOptions()),
      context.queryClient.prefetchQuery(orpc.lead.list.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Outreach log · Basewyse" }] }),
  component: OutreachPage,
});

const DAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const TIME = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

function OutreachPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/sales/outreach" });
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const period: Period = search.period ?? "week";
  const { filters, clear } = useUrlFilters();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const touches = useQuery(touchesQuery(period));
  // Names for what each touch was about: the leads and deals the caller sees, already cached on
  // the other Sales pages.
  const leads = useQuery({
    ...orpc.lead.list.queryOptions(),
    enabled: can(me, "lead.view.own"),
    staleTime: 60_000,
  });
  const deals = useQuery({ ...orpc.deal.list.queryOptions(), staleTime: 60_000 });
  const leadNames = new Map((leads.data ?? []).map((one) => [one.id, one.name]));
  const dealNames = new Map(
    (deals.data ?? []).map((one) => [one.id, `${one.company.name} · ${one.title}`]),
  );
  const subjectOf = (touch: Touch) =>
    touch.dealId
      ? (dealNames.get(touch.dealId) ?? (deals.isPending ? "…" : "A deal"))
      : touch.leadId
        ? (leadNames.get(touch.leadId) ?? (leads.isPending ? "…" : "A lead"))
        : "";

  const all = touches.data ?? [];
  const matches = (touch: Touch) =>
    filters.every((filter) =>
      filter.field === "who"
        ? touch.member.id === filter.value
        : filter.field === "channel"
          ? touch.channel === filter.value
          : filter.field === "way"
            ? touch.direction === filter.value
            : filter.field === "about"
              ? filter.value === "deal"
                ? touch.dealId !== null
                : touch.dealId === null
              : true,
    );
  const shown = all.filter(matches);

  const groups: Array<{ id: string; label: string; touches: Array<Touch> }> = [];
  for (const touch of shown) {
    const id = dayKey(touch.happenedAt);
    const last = groups.at(-1);
    if (last?.id === id) {
      last.touches.push(touch);
    } else {
      groups.push({ id, label: DAY.format(touch.happenedAt), touches: [touch] });
    }
  }
  const visible = groups.flatMap((one) => (collapsed.has(one.id) ? [] : one.touches));

  const open = (touch: Touch) => {
    if (touch.dealId) {
      void router.navigate({ to: "/deals/$dealId", params: { dealId: touch.dealId } });
    } else if (touch.leadId) {
      void router.navigate({ to: "/sales/leads/$leadId", params: { leadId: touch.leadId } });
    }
  };
  const nav = useListNav({
    items: visible,
    getId: (touch) => touch.id,
    subjectOf: (touch) => ({
      key: touch.dealId ? "Deal" : "Lead",
      label: subjectOf(touch),
      icon: <Glyph name={touch.dealId ? "deal" : "lead"} size={14} />,
    }),
    noun: ["touch", "touches"],
    onOpen: open,
    selectable: false,
  });

  const setPeriod = (next: Period) => {
    void navigate({ search: (prev) => ({ ...prev, period: next === "week" ? undefined : next }) });
  };
  useKeys([
    ...PERIODS.map((value, index) => ({
      id: `outreach.period-${value}`,
      keys: `alt+${index + 1}`,
      title: `Outreach log: ${PERIOD_WORDS[value]}`,
      group: "View",
      run: () => setPeriod(value),
    })),
    {
      id: "outreach.proof",
      title: "Open the proof",
      group: "Touch",
      scope: "list",
      subject: true,
      icon: <Glyph name="link" size={14} />,
      enabled: Boolean(nav.focused?.proofUrl || nav.focused?.proofFile),
      run: () => nav.focused && proof(nav.focused),
    },
  ]);

  const people = [...new Map(all.map((one) => [one.member.id, one.member.name]))].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const fields: Array<FilterField> = [
    {
      id: "who",
      label: "Who",
      values: people.map(([value, label]) => ({
        value,
        label: value === me.membership?.id ? `${label} (you)` : label,
        icon: <Avatar name={label} size="sm" title={false} />,
      })),
    },
    {
      id: "channel",
      label: "Channel",
      values: CHANNELS.map((value) => ({ value, label: channelWords[value] })),
    },
    {
      id: "way",
      label: "Way",
      values: [
        { value: "out", label: "wrote", icon: <Glyph name="arrowUp" size={14} /> },
        { value: "in", label: "heard back", icon: <Glyph name="arrowDown" size={14} /> },
      ],
    },
    {
      id: "about",
      label: "About",
      values: [
        { value: "lead", label: "a lead", icon: <Glyph name="lead" size={14} /> },
        { value: "deal", label: "a deal", icon: <Glyph name="deal" size={14} /> },
      ],
    },
  ];

  const out = shown.filter((one) => one.direction === "out").length;
  const back = shown.length - out;
  const body = touches.isPending ? (
    <TableSkeleton rows={12} />
  ) : touches.isError ? (
    <EmptyState next={<Button onClick={() => void touches.refetch()}>Try again</Button>}>
      Couldn’t load the outreach log.
    </EmptyState>
  ) : all.length === 0 ? (
    <EmptyState
      next={
        period !== "all" && <Button onClick={() => setPeriod("all")}>Show the latest 500</Button>
      }
    >
      {period === "all"
        ? "No touches logged yet. Log them from a lead or a deal: commission is worked out from them."
        : `No touches in the ${PERIOD_WORDS[period].toLowerCase()}.`}
    </EmptyState>
  ) : shown.length === 0 ? (
    <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
      No touch matches {filters.length === 1 ? "this filter" : "these filters"}.
    </EmptyState>
  ) : (
    <List label="Touches" {...nav.listProps} className="pb-28">
      {groups.map((group) => (
        <div key={group.id}>
          <GroupHeader
            label={group.label}
            count={group.touches.length}
            collapsed={collapsed.has(group.id)}
            onToggle={() =>
              setCollapsed((current) => {
                const next = new Set(current);
                if (!next.delete(group.id)) {
                  next.add(group.id);
                }
                return next;
              })
            }
          />
          {!collapsed.has(group.id) &&
            group.touches.map((touch) => (
              <Row
                key={touch.id}
                {...nav.rowProps(touch)}
                onContextMenu={contextMenu(() => [
                  { kind: "label", id: "label", label: subjectOf(touch) },
                  {
                    id: "open",
                    label: touch.dealId ? "Open the deal" : "Open the lead",
                    icon: <Glyph name="chevronRight" size={14} />,
                    keys: "enter",
                    onSelect: () => open(touch),
                  },
                  {
                    id: "proof",
                    label: "Open the proof",
                    icon: <Glyph name="link" size={14} />,
                    disabled: !touch.proofUrl && !touch.proofFile,
                    onSelect: () => proof(touch),
                  },
                ])}
                dim={touch.correctedBy.length > 0}
                lead={
                  <span className="flex w-4 justify-center text-muted">
                    <Glyph name={touch.direction === "out" ? "arrowUp" : "arrowDown"} size={13} />
                  </span>
                }
                title={subjectOf(touch)}
                sub={[
                  touch.direction === "out" ? "wrote" : "heard back",
                  channelWords[touch.channel],
                  touch.correctsId ? "puts right an earlier touch" : "",
                  touch.note,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                meta={touch.proofUrl || touch.proofFile ? "proof" : ""}
                tail={
                  <>
                    <span
                      className="w-11 text-right text-sm text-faint tabular-nums"
                      title={whenText(touch.happenedAt)}
                      suppressHydrationWarning
                    >
                      {TIME.format(touch.happenedAt)}
                    </span>
                    {touch.byAgent ? (
                      <AgentChip name={touch.byAgent} bare />
                    ) : (
                      <Avatar name={touch.member.name} size="sm" />
                    )}
                  </>
                }
              />
            ))}
        </div>
      ))}
    </List>
  );

  return (
    <>
      <PageHeader
        thread={<SalesThread page="outreach" />}
        views={
          <Capsules
            label="Period"
            value={period}
            onChange={setPeriod}
            items={PERIODS.map((value) => ({ value, label: PERIOD_WORDS[value] }))}
          />
        }
      />
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 px-[22px] pt-3 pb-1">
          {touches.data && (
            <>
              <span className="inline-flex items-baseline gap-2">
                <span className="font-mono text-[26px] leading-none font-medium tracking-[-0.03em] tabular-nums">
                  {shown.length}
                </span>
                <span className="text-sm text-muted">
                  {shown.length === 1 ? "touch" : "touches"}
                </span>
              </span>
              <span className="text-sm text-muted">
                {count(out, "written", "written")} · {count(back, "reply", "replies")}
                {out > 0 && ` · ${Math.round((back / out) * 100)}% heard back`}
              </span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 px-[22px] pt-1 pb-2">
          <FilterChips fields={fields} />
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{body}</div>
      </div>
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "enter", label: "open", ids: ["list.open"] },
          { keys: "f", label: "filter", ids: ["filter.add"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}

function proof(touch: Touch) {
  if (touch.proofUrl) {
    window.open(touch.proofUrl, "_blank", "noopener");
  } else if (touch.proofFile) {
    openProof(touch);
  }
}
