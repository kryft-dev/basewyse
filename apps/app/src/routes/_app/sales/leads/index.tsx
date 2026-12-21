// Leads (CONTEXT.md, Lead): the companies reps may write to, as one dense list. Open leads group by
// how far their qualification checks have come; set-aside leads and those that became deals sit in
// their own views. Space peeks, S sets the status (set aside, reopen, make a deal), A and I give a
// lead to someone, C adds one.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import { TableSkeleton } from "#/components/finance/common.tsx";
import { SalesThread } from "#/components/sales/deals.tsx";
import {
  checksWords,
  LeadGlyph,
  leadLine,
  leadMenu,
  LeadPeek,
  useLeadActions,
  useLeadKeys,
} from "#/components/sales/leads.tsx";
import type { Lead } from "#/components/sales/leads.tsx";
import { RenameField } from "#/components/work/projects.tsx";
import { deviceValue } from "#/lib/device.ts";
import { age, count } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules, FilterChips, useUrlFilters } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { GroupHeader, List, Row } from "#/ui/list.tsx";
import { contextMenu, openMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { BulkBar, Dock, PageHeader } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";
import { Status } from "#/ui/status.tsx";

const VIEWS = ["open", "aside", "deals"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = {
  open: "Open",
  aside: "Set aside",
  deals: "Became deals",
};
const VIEW_STATUS: Record<View, Lead["status"]> = {
  open: "open",
  aside: "disqualified",
  deals: "converted",
};

export const Route = createFileRoute("/_app/sales/leads/")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    view: z.enum(VIEWS).optional(),
    filter: z.string().optional(),
    new: z.union([z.boolean(), z.number(), z.string()]).optional(),
  }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(orpc.lead.list.queryOptions()),
      context.queryClient.prefetchQuery(orpc.sales.settings.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Leads · Basewyse" }] }),
  component: LeadsPage,
});

type Grouping = "progress" | "owner" | "none";
type Order = "touched" | "newest" | "name";
const grouping = deviceValue<Grouping>(
  "leads.group",
  z.enum(["progress", "owner", "none"]),
  "progress",
);
const ordering = deviceValue<Order>(
  "leads.order",
  z.enum(["touched", "newest", "name"]),
  "touched",
);
const GROUP_WORDS: Record<Grouping, string> = {
  progress: "Checks",
  owner: "Who works it",
  none: "None",
};
const ORDER_WORDS: Record<Order, string> = {
  touched: "Last touch",
  newest: "Newest",
  name: "Name",
};

const byOrder =
  (order: Order) =>
  (a: Lead, b: Lead): number => {
    if (order === "name") {
      return a.name.localeCompare(b.name);
    }
    if (order === "newest") {
      return b.createdAt.getTime() - a.createdAt.getTime();
    }
    // Longest untouched first: those are the ones to write to next.
    return (a.lastTouchAt?.getTime() ?? 0) - (b.lastTouchAt?.getTime() ?? 0);
  };

const ticked = (lead: Lead) => Object.values(lead.checks).filter(Boolean).length;

interface Group {
  id: string;
  label: string;
  icon: ReactNode;
  leads: Array<Lead>;
}

function LeadsPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/sales/leads/" });
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const view: View = search.view ?? "open";
  const { filters, clear } = useUrlFilters();
  const group = grouping.use();
  const order = ordering.use();
  const actions = useLeadActions();
  const display = useRef<HTMLButtonElement>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const leads = useQuery(orpc.lead.list.queryOptions());
  const settings = useQuery(orpc.sales.settings.queryOptions());
  const checks = settings.data?.qualificationChecks ?? [];
  const all = leads.data ?? [];

  useEffect(() => {
    if (search.new) {
      actions.newLead();
      void navigate({ search: (prev) => ({ ...prev, new: undefined }), replace: true });
    }
    // Once, when another page's "New lead" lands here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.new]);

  const matches = (lead: Lead) =>
    filters.every((filter) =>
      filter.field === "owner"
        ? (lead.owner?.id ?? "none") === filter.value
        : filter.field === "source"
          ? (lead.source?.id ?? "none") === filter.value
          : filter.field === "country"
            ? (lead.country ?? "none") === filter.value
            : filter.field === "needs"
              ? filter.value === "touch"
                ? lead.touchCount === 0
                : filter.value === "owner"
                  ? lead.owner === null
                  : lead.qualified && lead.status === "open"
              : true,
    );
  const shown = all.filter(matches);
  const inView = shown.filter((one) => one.status === VIEW_STATUS[view]);
  const counts = Object.fromEntries(
    VIEWS.map((value) => [value, shown.filter((one) => one.status === VIEW_STATUS[value]).length]),
  );

  const groups: Array<Group> = [];
  const sorted = [...inView].sort(byOrder(order));
  if (view === "open" && group === "progress") {
    const bands: Array<[string, string, (lead: Lead) => boolean, ReactNode]> = [
      [
        "qualified",
        "Qualified",
        (lead) => lead.qualified,
        <Status key="qualified" status="review" label="" />,
      ],
      [
        "checking",
        "Being checked",
        (lead) => !lead.qualified && ticked(lead) > 0,
        <Status key="checking" status="doing" label="" />,
      ],
      [
        "unchecked",
        "Not checked yet",
        (lead) => !lead.qualified && ticked(lead) === 0,
        <Status key="unchecked" status="todo" label="" />,
      ],
    ];
    for (const [id, label, test, icon] of bands) {
      const inBand = sorted.filter(test);
      if (inBand.length > 0) {
        groups.push({ id, label, icon, leads: inBand });
      }
    }
  } else if (group === "owner") {
    const owners = new Map<string, Group>();
    for (const lead of sorted) {
      const id = lead.owner?.id ?? "none";
      let found = owners.get(id);
      if (!found) {
        found = {
          id,
          label: lead.owner?.name ?? "Nobody yet",
          icon: lead.owner ? (
            <Avatar name={lead.owner.name} size="sm" title={false} />
          ) : (
            <Glyph name="people" size={14} />
          ),
          leads: [],
        };
        owners.set(id, found);
      }
      found.leads.push(lead);
    }
    groups.push(
      ...[...owners.values()].sort((a, b) =>
        a.id === "none" ? 1 : b.id === "none" ? -1 : a.label.localeCompare(b.label),
      ),
    );
  } else {
    groups.push({ id: "all", label: "", icon: null, leads: sorted });
  }
  const grouped = group === "owner" || (group === "progress" && view === "open");
  const folded = (one: Group) => grouped && collapsed.has(one.id);
  const visible = groups.flatMap((one) => (folded(one) ? [] : one.leads));
  const peeked = all.find((one) => one.id === peekId);

  const open = (lead: Lead) =>
    void router.navigate({ to: "/sales/leads/$leadId", params: { leadId: lead.id } });
  const nav = useListNav({
    items: visible,
    getId: (lead) => lead.id,
    subjectOf: (lead) => ({
      key: "Lead",
      label: lead.name,
      icon: <LeadGlyph lead={lead} label="" />,
    }),
    noun: ["lead", "leads"],
    onOpen: open,
    onPeek: (lead) => setPeekId(lead?.id ?? null),
    peekId,
  });
  useLeadKeys({ actions, targets: nav.targets, onRename: (one) => setRenamingId(one.id) });

  const setView = (next: View) => {
    setPeekId(null);
    nav.clearSelection();
    void navigate({ search: (prev) => ({ ...prev, view: next === "open" ? undefined : next }) });
  };

  const displayEntries = (): Array<MenuEntry> => [
    { kind: "label", id: "group", label: "Group by" },
    ...(["progress", "owner", "none"] as const).map((value) => ({
      id: `group-${value}`,
      label: GROUP_WORDS[value],
      checked: group === value,
      onSelect: () => grouping.set(value),
    })),
    { kind: "separator", id: "sep" },
    { kind: "label", id: "order", label: "Order by" },
    ...(["touched", "newest", "name"] as const).map((value) => ({
      id: `order-${value}`,
      label: ORDER_WORDS[value],
      checked: order === value,
      onSelect: () => ordering.set(value),
    })),
  ];
  const openDisplay = () => {
    if (display.current) {
      openMenu({ anchor: display.current, entries: displayEntries(), label: "Display" });
    }
  };

  useKeys([
    {
      id: "leads.new",
      keys: "c",
      title: "New lead",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: actions.mayAdd,
      run: actions.newLead,
    },
    {
      id: "leads.display",
      keys: "shift+v",
      title: "Display options",
      group: "View",
      icon: <Glyph name="filter" size={14} />,
      run: openDisplay,
    },
    ...VIEWS.map((value, index) => ({
      id: `leads.view-${value}`,
      keys: `alt+${index + 1}`,
      title: `Leads: ${VIEW_WORDS[value]}`,
      group: "View",
      run: () => setView(value),
    })),
  ]);

  const owners = [
    ...new Map(all.map((one) => [one.owner?.id ?? "none", one.owner?.name ?? "Nobody yet"])),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const sources = [
    ...new Map(all.map((one) => [one.source?.id ?? "none", one.source?.name ?? "Not said"])),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const countries = [...new Set(all.map((one) => one.country ?? "none"))].sort();
  const fields: Array<FilterField> = [
    {
      id: "owner",
      label: "Who works it",
      values: owners.map(([value, label]) => ({
        value,
        label: value === me.membership?.id ? `${label} (you)` : label,
        icon: <Avatar name={label} size="sm" title={false} />,
      })),
    },
    { id: "source", label: "Source", values: sources.map(([value, label]) => ({ value, label })) },
    {
      id: "country",
      label: "Country",
      values: countries.map((value) => ({
        value,
        label: value === "none" ? "Not said" : value,
      })),
    },
    {
      id: "needs",
      label: "Needs",
      values: [
        { value: "touch", label: "a first touch", icon: <Glyph name="chat" size={14} /> },
        { value: "owner", label: "someone to work it", icon: <Glyph name="people" size={14} /> },
        { value: "deal", label: "making a deal", icon: <Glyph name="deal" size={14} /> },
      ],
    },
  ];

  const menuFor = (lead: Lead) =>
    contextMenu(() =>
      leadMenu(actions, nav.selection.has(lead.id) ? nav.selected : [lead], {
        extra: [
          {
            id: "open",
            label: "Open",
            icon: <Glyph name="chevronRight" size={14} />,
            keys: "enter",
            onSelect: () => open(lead),
          },
          {
            id: "peek",
            label: "Peek",
            icon: <Glyph name="search" size={14} />,
            keys: "space",
            onSelect: () => setPeekId(lead.id),
          },
        ],
        onRename: (one) => setRenamingId(one.id),
      }),
    );

  const body = leads.isPending ? (
    <TableSkeleton rows={12} />
  ) : leads.isError ? (
    <EmptyState next={<Button onClick={() => void leads.refetch()}>Try again</Button>}>
      Couldn’t load the leads.
    </EmptyState>
  ) : all.length === 0 ? (
    <EmptyState
      next={
        actions.mayAdd && (
          <Button icon="plus" keys="c" onClick={actions.newLead}>
            New lead
          </Button>
        )
      }
    >
      No leads yet. Add a company you could write to, then tick off the checks before it becomes a
      deal.
    </EmptyState>
  ) : shown.length === 0 ? (
    <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
      No lead matches {filters.length === 1 ? "this filter" : "these filters"}.
    </EmptyState>
  ) : inView.length === 0 ? (
    <EmptyState>
      {view === "open"
        ? "No open leads. Every lead is a deal or set aside."
        : view === "aside"
          ? "Nothing set aside."
          : "No lead has become a deal yet."}
    </EmptyState>
  ) : (
    <List label={`${VIEW_WORDS[view]} leads`} {...nav.listProps} className="pb-28">
      {groups.map((one) => (
        <div key={one.id}>
          {grouped && (
            <GroupHeader
              icon={one.icon}
              label={one.label}
              count={one.leads.length}
              collapsed={collapsed.has(one.id)}
              onToggle={() =>
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (!next.delete(one.id)) {
                    next.add(one.id);
                  }
                  return next;
                })
              }
            />
          )}
          {!folded(one) &&
            one.leads.map((lead) => (
              <Row
                key={lead.id}
                {...nav.rowProps(lead)}
                data-lead-id={lead.id}
                onContextMenu={menuFor(lead)}
                dim={lead.status !== "open"}
                lead={<LeadGlyph lead={lead} />}
                title={lead.name}
                sub={
                  renamingId === lead.id ? (
                    <RenameField
                      value={lead.name}
                      label="Lead name"
                      onDone={(name) => {
                        setRenamingId(null);
                        if (name !== null) {
                          actions.rename(lead, name);
                        }
                      }}
                    />
                  ) : (
                    leadLine(lead)
                  )
                }
                meta={[lead.source?.name, lead.country].filter(Boolean).join(" · ")}
                tail={
                  <>
                    {lead.status === "open" && checks.length > 0 && (
                      <span
                        className="w-[52px] text-right font-mono text-sm text-faint tabular-nums"
                        title={checksWords(lead, checks.length)}
                      >
                        {Math.min(ticked(lead), checks.length)}/{checks.length}
                      </span>
                    )}
                    <span
                      className="w-12 text-right text-sm whitespace-nowrap text-faint tabular-nums"
                      title={`${count(lead.touchCount, "touch")}`}
                      suppressHydrationWarning
                    >
                      {lead.lastTouchAt ? age(lead.lastTouchAt) : "–"}
                    </span>
                    {lead.owner ? (
                      <Avatar name={lead.owner.name} size="sm" />
                    ) : (
                      <span className="inline-block size-5" aria-label="Nobody yet" />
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
        thread={<SalesThread page="leads" />}
        views={
          <Capsules
            label="Leads"
            value={view}
            onChange={setView}
            items={VIEWS.map((value) => ({
              value,
              label: VIEW_WORDS[value],
              count: leads.data ? counts[value] : undefined,
            }))}
          />
        }
        actions={
          actions.mayAdd && (
            <Button tone="primary" icon="plus" keys="c" onClick={actions.newLead}>
              New lead
            </Button>
          )
        }
      >
        <button
          ref={display}
          type="button"
          onClick={openDisplay}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 font-[inherit] text-sm whitespace-nowrap text-muted hover:text-ink max-md:hidden"
        >
          Group: {GROUP_WORDS[group].toLowerCase()} · Order: {ORDER_WORDS[order].toLowerCase()}{" "}
          <Keys combo="shift+v" />
        </button>
      </PageHeader>

      <div className="flex h-full min-h-0 flex-col">
        <div className="flex flex-wrap items-center gap-2 px-[22px] pt-3 pb-2">
          <FilterChips fields={fields} />
          {leads.data && view === "open" && (
            <span className="ml-auto text-sm text-muted max-md:hidden">
              {count(inView.filter((one) => one.qualified).length, "lead")} ready to become deals ·{" "}
              {count(inView.filter((one) => one.owner === null).length, "lead")} with nobody
            </span>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{body}</div>
      </div>

      {peeked && (
        <LeadPeek
          lead={peeked}
          actions={actions}
          checks={checks}
          onClose={() => setPeekId(null)}
          onExpand={() => open(peeked)}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["lead", "leads"]}
        onClear={nav.clearSelection}
        actions={[
          { label: "Status", keys: "s", onClick: () => actions.pickStatus(nav.selected) },
          ...(actions.mayAssign
            ? [
                {
                  label: "Who works it",
                  keys: "a",
                  onClick: () => actions.pickOwner(nav.selected),
                },
                {
                  label: "Assign to me",
                  keys: "i",
                  onClick: () => actions.assignToMe(nav.selected),
                },
              ]
            : []),
          { label: "Set aside", danger: true, onClick: () => actions.disqualify(nav.selected) },
        ]}
      />
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "space", label: "peek lead", ids: ["list.peek"] },
          { keys: "s", label: "status", ids: ["lead.status"] },
          { keys: "c", label: "new lead", ids: ["leads.new"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
      {actions.dialog}
    </>
  );
}
