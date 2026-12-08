// The Pipeline (docs/ux/README.md section 9, "Pipeline and deal"; canvas frame 08), the Sales
// home: open deals as a board by stage, the same deals as a dense list, and what was won and lost.
// Columns carry their count, value, probability and a thin bar for it; each deal is two lines:
// company and value, then what it is (or that it is going stale), age and owner. Shift+. moves a
// deal to the next stage and drag works too; V switches board and list; won this month sits last.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { z } from "zod";

import { amount, TableSkeleton } from "#/components/finance/common.tsx";
import { RenameField } from "#/components/work/projects.tsx";
import {
  dealLine,
  dealMenu,
  DealPeek,
  isStale,
  openDeal,
  SalesThread,
  StageGlyph,
  totalOf,
  touchAge,
  useDealActions,
  useDealKeys,
  valueOf,
  weightedOf,
} from "#/components/sales/deals.tsx";
import type { Deal, Stage } from "#/components/sales/deals.tsx";
import { deviceValue } from "#/lib/device.ts";
import { isNode } from "#/lib/dom.ts";
import { age, count, dueDay } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import type { ListNav } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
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

const VIEWS = ["board", "list", "closed"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = { board: "Board", list: "List", closed: "Won and lost" };

export const Route = createFileRoute("/_app/sales/pipeline")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    view: z.enum(VIEWS).optional(),
    filter: z.string().optional(),
    new: z.union([z.boolean(), z.number(), z.string()]).optional(),
  }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(orpc.deal.list.queryOptions()),
      context.queryClient.prefetchQuery(orpc.pipeline.get.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Pipeline · Basewyse" }] }),
  component: PipelinePage,
});

type Grouping = "stage" | "owner" | "none";
type Order = "close" | "value" | "touched" | "newest";
const grouping = deviceValue<Grouping>(
  "pipeline.group",
  z.enum(["stage", "owner", "none"]),
  "stage",
);
const ordering = deviceValue<Order>(
  "pipeline.order",
  z.enum(["close", "value", "touched", "newest"]),
  "close",
);
const GROUP_WORDS: Record<Grouping, string> = { stage: "Stage", owner: "Owner", none: "None" };
const ORDER_WORDS: Record<Order, string> = {
  close: "Close date",
  value: "Value",
  touched: "Last touch",
  newest: "Newest",
};

const byOrder =
  (order: Order) =>
  (a: Deal, b: Deal): number => {
    if (order === "value") {
      return b.valueMinor - a.valueMinor;
    }
    if (order === "touched") {
      return (a.lastTouchAt ?? a.createdAt).getTime() - (b.lastTouchAt ?? b.createdAt).getTime();
    }
    if (order === "newest") {
      return b.createdAt.getTime() - a.createdAt.getTime();
    }
    // Soonest to close first, undated last.
    return (
      (a.expectedCloseOn ?? "9999").localeCompare(b.expectedCloseOn ?? "9999") ||
      a.company.name.localeCompare(b.company.name)
    );
  };

const thisMonth = (date: Date | null, now = new Date()) =>
  date !== null && date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();

interface Group {
  id: string;
  label: string;
  icon: ReactNode;
  stage?: Stage;
  deals: Array<Deal>;
}

function PipelinePage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/sales/pipeline" });
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const view: View = search.view ?? "board";
  const { filters, clear } = useUrlFilters();
  const group = grouping.use();
  const order = ordering.use();
  const actions = useDealActions();
  const display = useRef<HTMLButtonElement>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const mayAdd = can(me, "deal.manage.own");

  const deals = useQuery(orpc.deal.list.queryOptions());
  const pipeline = useQuery(orpc.pipeline.get.queryOptions());
  const stages = pipeline.data?.stages ?? [];
  const openStages = stages.filter((one) => one.kind === "open");
  const wonStage = stages.find((one) => one.kind === "won");
  const all = deals.data ?? [];

  // Another page's "New deal" (C anywhere, ⌘K) lands here with ?new.
  useEffect(() => {
    if (search.new && pipeline.data) {
      actions.newDeal();
      void navigate({ search: (prev) => ({ ...prev, new: undefined }), replace: true });
    }
    // Once, when the stages are known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.new, pipeline.data]);

  const matches = (deal: Deal) =>
    filters.every((filter) =>
      filter.field === "owner"
        ? deal.owner.id === filter.value
        : filter.field === "stage"
          ? deal.stage.id === filter.value
          : filter.field === "source"
            ? (deal.source?.id ?? "none") === filter.value
            : filter.field === "needs"
              ? filter.value === "stale"
                ? isStale(deal)
                : deal.overdue
              : true,
    );
  const shown = all.filter(matches);
  const open = shown.filter((one) => one.outcome === "open");
  const wonThisMonth = shown.filter((one) => one.outcome === "won" && thisMonth(one.closedAt));
  const closed = shown
    .filter((one) => one.outcome !== "open")
    .sort((a, b) => (b.closedAt?.getTime() ?? 0) - (a.closedAt?.getTime() ?? 0));

  // The rows J/K walk, in the order they are drawn.
  const groups: Array<Group> = [];
  if (view === "board") {
    for (const stage of openStages) {
      groups.push({
        id: stage.id,
        label: stage.name,
        icon: <StageGlyph stage={stage} label="" />,
        stage,
        deals: open.filter((one) => one.stage.id === stage.id).sort(byOrder("close")),
      });
    }
    if (wonStage) {
      groups.push({
        id: "won-month",
        label: "Won this month",
        icon: <StageGlyph stage={wonStage} label="" />,
        stage: wonStage,
        deals: wonThisMonth,
      });
    }
  } else if (view === "closed") {
    for (const kind of ["won", "lost"] as const) {
      const stage = stages.find((one) => one.kind === kind);
      groups.push({
        id: kind,
        label: kind === "won" ? "Won" : "Lost",
        icon: stage ? <StageGlyph stage={stage} label="" /> : null,
        stage,
        deals: closed.filter((one) => one.outcome === kind),
      });
    }
  } else if (group === "stage") {
    for (const stage of openStages) {
      groups.push({
        id: stage.id,
        label: stage.name,
        icon: <StageGlyph stage={stage} label="" />,
        stage,
        deals: open.filter((one) => one.stage.id === stage.id).sort(byOrder(order)),
      });
    }
  } else if (group === "owner") {
    const owners = new Map<string, Group>();
    for (const deal of [...open].sort(byOrder(order))) {
      let found = owners.get(deal.owner.id);
      if (!found) {
        found = {
          id: deal.owner.id,
          label: deal.owner.name,
          icon: <Avatar name={deal.owner.name} size="sm" title={false} />,
          deals: [],
        };
        owners.set(deal.owner.id, found);
      }
      found.deals.push(deal);
    }
    groups.push(...[...owners.values()].sort((a, b) => a.label.localeCompare(b.label)));
  } else {
    groups.push({ id: "all", label: "", icon: null, deals: [...open].sort(byOrder(order)) });
  }
  const folded = (one: Group) => view !== "board" && collapsed.has(one.id);
  const visible = groups.flatMap((one) => (folded(one) ? [] : one.deals));
  const peeked = all.find((one) => one.id === peekId);

  const nav = useListNav({
    items: visible,
    getId: (deal) => deal.id,
    subjectOf: (deal) => ({
      key: deal.company.name,
      label: deal.title,
      icon: <StageGlyph stage={deal.stage} label="" />,
    }),
    noun: ["deal", "deals"],
    onOpen: (deal) =>
      openDeal(router, deal, {
        label: view === "closed" ? "Won and lost" : "Pipeline",
        href: router.state.location.href,
        ids: visible.map((one) => one.id),
      }),
    onPeek: (deal) => setPeekId(deal?.id ?? null),
    peekId,
  });
  useDealKeys({ actions, targets: nav.targets, onRename: (one) => setRenamingId(one.id) });

  const setView = (next: View) => {
    setPeekId(null);
    nav.clearSelection();
    void navigate({ search: (prev) => ({ ...prev, view: next === "board" ? undefined : next }) });
  };

  /** H and L on the board: the same place in the column to the left or right. */
  const column = (by: -1 | 1) => {
    const filled = groups.filter((one) => one.deals.length > 0);
    const focused = nav.focused;
    const at = focused ? filled.findIndex((one) => one.deals.includes(focused)) : -1;
    const target = filled[at < 0 ? 0 : Math.max(0, Math.min(filled.length - 1, at + by))];
    if (!target) {
      return;
    }
    const row = focused && at >= 0 ? (filled[at]?.deals.indexOf(focused) ?? 0) : 0;
    const deal = target.deals[Math.min(row, target.deals.length - 1)];
    if (deal) {
      nav.setFocus(deal.id, "keyboard");
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-deal-id="${deal.id}"]`)
          ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
      );
      if (peekId) {
        setPeekId(deal.id);
      }
    }
  };

  const displayEntries = (): Array<MenuEntry> => [
    { kind: "label", id: "group", label: "Group by" },
    ...(["stage", "owner", "none"] as const).map((value) => ({
      id: `group-${value}`,
      label: GROUP_WORDS[value],
      checked: group === value,
      onSelect: () => grouping.set(value),
    })),
    { kind: "separator", id: "sep" },
    { kind: "label", id: "order", label: "Order by" },
    ...(["close", "value", "touched", "newest"] as const).map((value) => ({
      id: `order-${value}`,
      label: ORDER_WORDS[value],
      checked: order === value,
      onSelect: () => ordering.set(value),
    })),
  ];
  const openDisplay = () => {
    if (view !== "list") {
      setView("list");
    }
    requestAnimationFrame(() => {
      if (display.current) {
        openMenu({ anchor: display.current, entries: displayEntries(), label: "Display" });
      }
    });
  };

  useKeys([
    {
      id: "pipeline.new",
      keys: "c",
      title: "New deal",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: mayAdd && Boolean(pipeline.data),
      run: () => actions.newDeal(),
    },
    {
      id: "pipeline.layout",
      keys: ["v", "mod+b"],
      title: view === "board" ? "Show as a list" : "Show as a board",
      group: "View",
      icon: <Glyph name="pipeline" size={14} />,
      run: () => setView(view === "board" ? "list" : "board"),
    },
    {
      id: "pipeline.display",
      keys: "shift+v",
      title: "Display options",
      group: "View",
      icon: <Glyph name="filter" size={14} />,
      run: openDisplay,
    },
    ...VIEWS.map((value, index) => ({
      id: `pipeline.view-${value}`,
      keys: `alt+${index + 1}`,
      title: `Pipeline: ${VIEW_WORDS[value]}`,
      group: "View",
      run: () => setView(value),
    })),
    {
      id: "pipeline.column-left",
      keys: ["h", "arrowleft"],
      title: "Column to the left",
      group: "List",
      scope: "list",
      command: false,
      enabled: view === "board",
      run: () => column(-1),
    },
    {
      id: "pipeline.column-right",
      keys: ["l", "arrowright"],
      title: "Column to the right",
      group: "List",
      scope: "list",
      command: false,
      enabled: view === "board",
      run: () => column(1),
    },
  ]);

  const owners = [...new Map(all.map((one) => [one.owner.id, one.owner.name]))].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const sourceList = [
    ...new Map(all.map((one) => [one.source?.id ?? "none", one.source?.name ?? "Not said"])),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const fields: Array<FilterField> = [
    {
      id: "owner",
      label: "Owner",
      values: owners.map(([value, label]) => ({
        value,
        label: value === me.membership?.id ? `${label} (you)` : label,
        icon: <Avatar name={label} size="sm" title={false} />,
      })),
    },
    {
      id: "stage",
      label: "Stage",
      values: stages.map((stage) => ({
        value: stage.id,
        label: stage.name,
        icon: <StageGlyph stage={stage} label="" />,
      })),
    },
    {
      id: "source",
      label: "Source",
      values: sourceList.map(([value, label]) => ({ value, label })),
    },
    {
      id: "needs",
      label: "Needs",
      values: [
        { value: "stale", label: "a touch", icon: <Glyph name="clock" size={14} /> },
        { value: "overdue", label: "a new close date", icon: <Glyph name="urgent" size={14} /> },
      ],
    },
  ];

  const menuExtra = (deal: Deal): Array<MenuEntry> => [
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: "enter",
      onSelect: () => openDeal(router, deal),
    },
    {
      id: "peek",
      label: "Peek",
      icon: <Glyph name="search" size={14} />,
      keys: "space",
      onSelect: () => setPeekId(deal.id),
    },
  ];
  const menuFor = (deal: Deal) =>
    contextMenu(() =>
      dealMenu(actions, nav.selection.has(deal.id) ? nav.selected : [deal], {
        extra: menuExtra(deal),
        onRename: (one) => setRenamingId(one.id),
      }),
    );

  const stale = open.filter(isStale).length;
  const body = deals.isPending ? (
    view === "board" ? (
      <BoardSkeleton />
    ) : (
      <TableSkeleton rows={10} />
    )
  ) : deals.isError ? (
    <EmptyState next={<Button onClick={() => void deals.refetch()}>Try again</Button>}>
      Couldn’t load the pipeline.
    </EmptyState>
  ) : all.length === 0 ? (
    <EmptyState
      next={
        mayAdd && (
          <Button icon="plus" keys="c" onClick={() => actions.newDeal()}>
            New deal
          </Button>
        )
      }
    >
      No deals yet. Add the work you are pursuing with a company, and move it along as it goes.
    </EmptyState>
  ) : shown.length === 0 ? (
    <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
      No deal matches {filters.length === 1 ? "this filter" : "these filters"}.
    </EmptyState>
  ) : view === "board" ? (
    <Board
      groups={groups}
      nav={nav}
      onDrop={(deal, stage) => actions.move([deal], stage)}
      canDrag={actions.mayChange}
      menuFor={menuFor}
    />
  ) : (
    <List
      label={view === "closed" ? "Won and lost deals" : "Open deals"}
      {...nav.listProps}
      className="pb-28"
    >
      {groups.map((one) => (
        <div key={one.id}>
          {(view === "closed" || group !== "none") && (
            <GroupHeader
              icon={one.icon}
              label={one.label}
              count={one.deals.length}
              total={
                one.deals.length > 0
                  ? view === "closed"
                    ? totalOf(one.deals)
                    : `${totalOf(one.deals, true)} weighted`
                  : undefined
              }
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
              onAdd={
                one.stage?.kind === "open" && mayAdd
                  ? () => actions.newDeal({ stageId: one.stage?.id })
                  : undefined
              }
              addLabel={one.stage ? `New deal in ${one.stage.name}` : undefined}
            />
          )}
          {!folded(one) &&
            one.deals.map((deal) => (
              <DealRow
                key={deal.id}
                deal={deal}
                nav={nav}
                closed={view === "closed"}
                showStage={group !== "stage" || view === "closed"}
                onContextMenu={menuFor(deal)}
                renaming={renamingId === deal.id}
                onRenamed={(title) => {
                  setRenamingId(null);
                  if (title !== null) {
                    actions.rename(deal, title);
                  }
                }}
              />
            ))}
          {!folded(one) && one.deals.length === 0 && view === "closed" && (
            <p className="m-0 px-[22px] py-2 text-sm text-faint">
              Nothing {one.id === "won" ? "won" : "lost"} yet.
            </p>
          )}
        </div>
      ))}
    </List>
  );

  return (
    <>
      <PageHeader
        thread={<SalesThread page="pipeline" />}
        views={
          <Capsules
            label="Pipeline"
            value={view}
            onChange={setView}
            items={VIEWS.map((value) => ({
              value,
              label: VIEW_WORDS[value],
              count:
                !deals.data || value === "board"
                  ? undefined
                  : value === "list"
                    ? open.length
                    : closed.length,
            }))}
          />
        }
        actions={
          mayAdd && (
            <Button
              tone="primary"
              icon="plus"
              keys="c"
              onClick={() => actions.newDeal()}
              disabled={!pipeline.data}
            >
              New deal
            </Button>
          )
        }
      >
        {view === "list" && (
          <button
            ref={display}
            type="button"
            onClick={openDisplay}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 font-[inherit] text-sm whitespace-nowrap text-muted hover:text-ink max-md:hidden"
          >
            Group: {GROUP_WORDS[group].toLowerCase()} · Order: {ORDER_WORDS[order].toLowerCase()}{" "}
            <Keys combo="shift+v" />
          </button>
        )}
      </PageHeader>

      <div className="flex h-full min-h-0 flex-col">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 px-[22px] pt-3 pb-1">
          {deals.data && (
            <>
              {view === "closed" ? (
                <Figure
                  value={totalOf(closed.filter((one) => one.outcome === "won"))}
                  label={`won across ${count(closed.filter((one) => one.outcome === "won").length, "deal")}`}
                />
              ) : (
                <Figure value={totalOf(open, true)} label="weighted" />
              )}
              <span className="text-sm text-muted">
                {view === "closed"
                  ? `${count(closed.filter((one) => one.outcome === "lost").length, "deal")} lost`
                  : `${totalOf(open)} open across ${count(open.length, "deal")}`}
              </span>
              {view !== "closed" && stale > 0 && (
                <span className="text-sm text-muted">{stale} going stale</span>
              )}
              {view === "board" && actions.stages.length > 0 && (
                <span className="ml-auto inline-flex items-center gap-1.5 text-sm text-muted max-md:hidden">
                  Drag, or <Keys combo="shift+." /> to move to the next stage
                </span>
              )}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 px-[22px] pt-1 pb-2">
          <FilterChips fields={fields} />
        </div>
        <div className={view === "board" ? "min-h-0 flex-1" : "min-h-0 flex-1 overflow-auto"}>
          {body}
        </div>
      </div>

      {peeked && (
        <DealPeek
          deal={peeked}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openDeal(router, peeked)}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["deal", "deals"]}
        onClear={nav.clearSelection}
        actions={[
          { label: "Stage", keys: "s", onClick: () => actions.pickStage(nav.selected) },
          { label: "Next stage", keys: ">", onClick: () => actions.step(nav.selected, 1) },
          { label: "Owner", keys: "a", onClick: () => actions.pickOwner(nav.selected) },
          { label: "Close date", keys: "d", onClick: () => actions.pickClose(nav.selected) },
          { label: "Lose", danger: true, onClick: () => actions.lose(nav.selected) },
        ]}
      />
      <Dock
        items={
          view === "board"
            ? [
                {
                  keys: ["h", "j", "k", "l"],
                  label: "move around",
                  ids: ["list.next", "pipeline.column-right"],
                },
                { keys: "shift+.", label: "next stage", ids: ["deal.next-stage"] },
                { keys: "space", label: "peek deal", ids: ["list.peek"] },
                { keys: "mod+k", label: "everything", ids: ["command.open"] },
              ]
            : [
                { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
                { keys: "shift+.", label: "next stage", ids: ["deal.next-stage"] },
                { keys: "v", label: "board", ids: ["pipeline.layout"] },
                { keys: "mod+k", label: "everything", ids: ["command.open"] },
              ]
        }
      />
      {actions.dialog}
    </>
  );
}

/** A total in Geist Mono with its words beside it: "$112,400 weighted". */
function Figure({ value, label }: { value: string; label: string }) {
  return (
    <span className="inline-flex items-baseline gap-2">
      <span className="font-mono text-[26px] leading-none font-medium tracking-[-0.03em] tabular-nums">
        {value}
      </span>
      <span className="text-sm text-muted">{label}</span>
    </span>
  );
}

// ---- The board -----------------------------------------------------------------------------------

/** The type the board's drag carries, so drops from anywhere else are ignored. */
const DRAG_TYPE = "application/x-basewyse-deal";

function Board({
  groups,
  nav,
  onDrop,
  canDrag,
  menuFor,
}: {
  groups: ReadonlyArray<Group>;
  nav: ListNav<Deal>;
  onDrop: (deal: Deal, stage: Stage) => void;
  canDrag: (deal: Deal) => boolean;
  menuFor: (deal: Deal) => (event: React.MouseEvent) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const find = (id: string) => groups.flatMap((one) => one.deals).find((one) => one.id === id);
  return (
    <div
      className="flex h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden px-2 pb-0 [scrollbar-width:thin]"
      role="listbox"
      aria-label="Pipeline board"
      aria-multiselectable={nav.listProps["aria-multiselectable"]}
      aria-activedescendant={nav.listProps["aria-activedescendant"]}
      onMouseLeave={nav.listProps.onMouseLeave}
      onDragEnd={() => {
        setOver(null);
        setDragging(null);
      }}
    >
      {groups.map((group, index) => {
        const stage = group.stage;
        const won = stage?.kind === "won";
        const drop = (event: DragEvent) => {
          if (!stage || !event.dataTransfer.types.includes(DRAG_TYPE)) {
            return;
          }
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setOver(group.id);
        };
        return (
          <section
            key={group.id}
            aria-label={`${group.label}, ${count(group.deals.length, "deal")}`}
            className={`flex h-full w-[min(84vw,272px)] flex-none snap-start flex-col rounded-[16px] transition-colors ${index > 0 ? "shadow-[inset_1px_0_0_var(--color-line)]" : ""} ${over === group.id ? "bg-glass-hover" : ""}`}
            onDragOver={drop}
            onDragLeave={(event) => {
              if (
                !isNode(event.relatedTarget) ||
                !event.currentTarget.contains(event.relatedTarget)
              ) {
                setOver((current) => (current === group.id ? null : current));
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              setOver(null);
              const deal = find(event.dataTransfer.getData(DRAG_TYPE));
              if (deal && stage && deal.stage.id !== stage.id) {
                onDrop(deal, stage);
              }
            }}
          >
            <header className="flex-none px-3.5 pt-1.5 pb-2.5">
              <h2
                className={`m-0 flex items-baseline gap-2 text-base font-semibold ${won ? "text-good" : ""}`}
              >
                {group.label}
                <span className="text-sm font-normal text-faint">{group.deals.length}</span>
              </h2>
              <p className="mt-1 mb-2 font-mono text-sm text-muted tabular-nums">
                {group.deals.length > 0
                  ? totalOf(group.deals)
                  : amount(0, group.deals[0]?.currency ?? "USD", { whole: true })}
                {!won && stage && ` · ${stage.probability}%`}
              </p>
              <span
                className="block h-[3px] overflow-hidden rounded-full bg-tint"
                aria-hidden="true"
              >
                <span
                  className={`block h-full rounded-full ${won ? "bg-good" : "bg-ink"}`}
                  style={{ width: `${won ? 100 : (stage?.probability ?? 0)}%` }}
                />
              </span>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto pt-1 pb-28 [scrollbar-width:thin]">
              {group.deals.length === 0 ? (
                <p className="m-0 px-3.5 py-2 text-sm text-faint">
                  {won ? "Nothing won yet this month." : "Drag a deal here."}
                </p>
              ) : (
                group.deals.map((deal) => (
                  <Card
                    key={deal.id}
                    deal={deal}
                    nav={nav}
                    quiet={won}
                    draggable={canDrag(deal) && !won}
                    dragging={dragging === deal.id}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(DRAG_TYPE, deal.id);
                      event.dataTransfer.effectAllowed = "move";
                      setDragging(deal.id);
                    }}
                    onContextMenu={menuFor(deal)}
                  />
                ))
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** One deal on the board: company and value; then what it is or that it is stale, age and owner. */
function Card({
  deal,
  nav,
  quiet,
  draggable,
  dragging,
  onDragStart,
  onContextMenu,
}: {
  deal: Deal;
  nav: ListNav<Deal>;
  quiet: boolean;
  draggable: boolean;
  dragging: boolean;
  onDragStart: (event: DragEvent) => void;
  onContextMenu: (event: React.MouseEvent) => void;
}) {
  const line = dealLine(deal);
  const props = nav.rowProps(deal);
  if (quiet) {
    return (
      <div
        {...props}
        data-deal-id={deal.id}
        onContextMenu={onContextMenu}
        className="mx-1.5 flex h-9 items-center gap-2 rounded-[12px] px-2.5 text-base text-muted data-focus:bg-[var(--color-cursor)] data-focus:text-ink data-focus:shadow-[var(--shadow-cursor)] data-hover:bg-glass-hover data-selected:bg-glass-hover"
      >
        <span className="min-w-0 flex-1 truncate">{deal.company.name}</span>
        <span className="font-mono text-sm tabular-nums">{valueOf(deal)}</span>
      </div>
    );
  }
  return (
    <div
      {...props}
      data-deal-id={deal.id}
      draggable={draggable}
      onDragStart={onDragStart}
      onContextMenu={onContextMenu}
      className={`group mx-1.5 mb-1 flex cursor-default flex-col gap-1.5 rounded-[12px] px-2.5 py-2 select-none data-focus:bg-[var(--color-cursor)] data-focus:shadow-[var(--shadow-cursor)] data-hover:bg-glass-hover data-hover:shadow-[inset_0_0_0_1px_var(--color-glass-rim)] data-selected:bg-glass-hover data-selected:shadow-[inset_0_0_0_1.5px_var(--color-ink)] ${dragging ? "opacity-40" : ""}`}
    >
      <span className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate text-base font-[450] group-data-focus:font-[550]">
          {deal.company.name}
        </span>
        <span className="font-mono text-base font-medium tabular-nums">{valueOf(deal)}</span>
      </span>
      <span className="flex items-center gap-2 text-sm">
        <span
          className={`min-w-0 flex-1 truncate ${line.tone === "bad" ? "text-bad" : "text-muted"}`}
        >
          {line.text}
        </span>
        <span className="text-faint tabular-nums" suppressHydrationWarning>
          {touchAge(deal)}
        </span>
        <Avatar name={deal.owner.name} size="sm" />
      </span>
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex h-full gap-0 overflow-hidden px-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: 5 }, (_one, column) => (
        <div key={column} className="flex w-[272px] flex-none flex-col gap-3 px-3.5 pt-2">
          <span className="h-3.5 w-28 rounded-full bg-tint" />
          <span className="h-3 w-20 rounded-full bg-hover" />
          <span className="mb-2 h-[3px] w-full rounded-full bg-hover" />
          {Array.from({ length: 4 - (column % 3) }, (_two, row) => (
            <span key={row} className="h-12 w-full rounded-[12px] bg-hover" />
          ))}
        </div>
      ))}
    </div>
  );
}

// ---- The list ------------------------------------------------------------------------------------

function DealRow({
  deal,
  nav,
  closed,
  showStage,
  onContextMenu,
  renaming,
  onRenamed,
}: {
  deal: Deal;
  nav: ListNav<Deal>;
  closed: boolean;
  showStage: boolean;
  onContextMenu: (event: React.MouseEvent) => void;
  renaming: boolean;
  onRenamed: (title: string | null) => void;
}) {
  const line = dealLine(deal);
  const due = closed
    ? { label: deal.closedAt ? age(deal.closedAt) : "", tone: "plain" as const }
    : dueDay(deal.expectedCloseOn);
  return (
    <Row
      {...nav.rowProps(deal)}
      data-deal-id={deal.id}
      onContextMenu={onContextMenu}
      lead={<StageGlyph stage={deal.stage} />}
      title={deal.company.name}
      sub={
        renaming ? (
          <RenameField value={deal.title} label="Deal name" onDone={onRenamed} />
        ) : closed ? (
          [deal.title, deal.closedReason].filter(Boolean).join(" · ")
        ) : (
          <span className={line.tone === "bad" ? "text-bad" : undefined}>{line.text}</span>
        )
      }
      meta={
        closed
          ? (deal.project?.name ?? "")
          : showStage
            ? `${deal.stage.name} · ${deal.stage.probability}%`
            : ""
      }
      due={due}
      amount={
        closed ? (
          valueOf(deal)
        ) : (
          <span title={`${amount(weightedOf(deal), deal.currency, { whole: true })} weighted`}>
            {valueOf(deal)}
          </span>
        )
      }
      tail={
        <>
          {!closed && (
            <span
              className="w-12 text-right text-sm whitespace-nowrap text-faint tabular-nums"
              suppressHydrationWarning
            >
              {touchAge(deal)}
            </span>
          )}
          <Avatar name={deal.owner.name} size="sm" />
        </>
      }
    />
  );
}
