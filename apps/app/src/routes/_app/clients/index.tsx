// Clients (docs/ux/README.md section 9, "Clients and the client page"; G C): every client as one
// dense row: name, running work, last activity and what they owe, red when some of it is late.
// Space peeks, Enter opens the client's page, C adds a client, R renames.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { z } from "zod";

import {
  ClientListRow,
  ClientPeek,
  NewClientLine,
  openClient,
  owedWeight,
  useClientActions,
  useOwedByClient,
} from "#/components/work/clients.tsx";
import type { ClientRow, NewClientHandle } from "#/components/work/clients.tsx";
import { ListSkeleton } from "#/components/work/task-list.tsx";
import { deviceValue } from "#/lib/device.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules, FilterChips, useUrlFilters } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { List } from "#/ui/list.tsx";
import { openMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";
import { Thread } from "#/ui/thread.tsx";

const VIEWS = ["all", "active", "owes"] as const;
type View = (typeof VIEWS)[number];

export const Route = createFileRoute("/_app/clients/")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ filter: z.string().optional(), view: z.enum(VIEWS).optional() }),
  loader: ({ context }) => context.queryClient.prefetchQuery(orpc.company.list.queryOptions()),
  head: () => ({ meta: [{ title: "Clients · Basewyse" }] }),
  component: ClientsPage,
});

type Order = "name" | "activity" | "owes";
const ordering = deviceValue<Order>("clients.order", z.enum(["name", "activity", "owes"]), "name");
const ORDER_WORDS: Record<Order, string> = {
  name: "Name",
  activity: "Last activity",
  owes: "Owes",
};

const FIELDS: ReadonlyArray<FilterField> = [
  {
    id: "work",
    label: "Work",
    values: [
      { value: "running", label: "running" },
      { value: "quiet", label: "nothing running" },
    ],
  },
  {
    id: "money",
    label: "Money",
    values: [
      { value: "owes", label: "owed" },
      { value: "late", label: "late" },
    ],
  },
];

const running = (one: ClientRow) => one.activeProjectCount > 0;

function ClientsPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/clients/" });
  const search = Route.useSearch();
  const view: View = search.view ?? "all";
  const { filters, clear } = useUrlFilters();
  const order = ordering.use();
  const actions = useClientActions();
  const { owedBy, pending: owedPending } = useOwedByClient();
  const newLine = useRef<NewClientHandle>(null);
  const display = useRef<HTMLButtonElement>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const clients = useQuery(orpc.company.list.queryOptions());
  const all = clients.data ?? [];
  const inView = all.filter((one) =>
    view === "active" ? running(one) : view === "owes" ? owedBy.has(one.id) : true,
  );
  const shown = inView
    .filter((one) =>
      filters.every((filter) =>
        filter.field === "work"
          ? running(one) === (filter.value === "running")
          : filter.field === "money"
            ? filter.value === "late"
              ? (owedBy.get(one.id)?.lateCount ?? 0) > 0
              : owedBy.has(one.id)
            : true,
      ),
    )
    .sort((a, b) =>
      order === "activity"
        ? b.lastActivityAt.getTime() - a.lastActivityAt.getTime()
        : order === "owes"
          ? owedWeight(owedBy.get(b.id)) - owedWeight(owedBy.get(a.id)) ||
            a.name.localeCompare(b.name)
          : a.name.localeCompare(b.name),
    );

  const nav = useListNav({
    items: shown,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: "Client", label: one.name, icon: <Glyph name="client" /> }),
    noun: ["client", "clients"],
    onOpen: (one) => openClient(router, one),
    onPeek: (one) => setPeekId(one?.id ?? null),
    peekId,
    selectable: false,
  });

  const setView = (next: View) => {
    setPeekId(null);
    void navigate({ search: (prev) => ({ ...prev, view: next === "all" ? undefined : next }) });
  };
  const newClient = () => {
    if (view !== "all") {
      setView("all");
    }
    requestAnimationFrame(() => newLine.current?.focus());
  };
  const openDisplay = () =>
    display.current &&
    void openMenu({
      anchor: display.current,
      label: "Display",
      entries: [
        { kind: "label", id: "order", label: "Order by" },
        ...(["name", "activity", "owes"] as const).map((value) => ({
          id: value,
          label: ORDER_WORDS[value],
          checked: order === value,
          onSelect: () => ordering.set(value),
        })),
      ],
    });
  const menu = (one: ClientRow): Array<MenuEntry> => [
    { kind: "label", id: "label", label: one.name },
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: "enter",
      onSelect: () => openClient(router, one),
    },
    {
      id: "peek",
      label: "Peek",
      icon: <Glyph name="search" size={14} />,
      keys: "space",
      onSelect: () => setPeekId(one.id),
    },
    { kind: "separator", id: "sep" },
    {
      id: "rename",
      label: "Rename",
      icon: <Glyph name="compose" size={14} />,
      keys: "r",
      disabled: !actions.mayManage,
      onSelect: () => setRenamingId(one.id),
    },
    {
      id: "projects",
      label: "Their projects",
      icon: <Glyph name="project" size={14} />,
      onSelect: () =>
        void router.navigate({ to: "/projects", search: { filter: `client:${one.id}` } }),
    },
  ];

  useKeys([
    {
      id: "clients.new",
      keys: "c",
      title: "New client",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: actions.mayManage,
      run: newClient,
    },
    {
      id: "clients.rename",
      keys: "r",
      title: "Rename client",
      group: "Client",
      scope: "list",
      subject: true,
      icon: <Glyph name="compose" size={14} />,
      enabled: actions.mayManage && Boolean(nav.focused),
      run: () => nav.focused && setRenamingId(nav.focused.id),
    },
    {
      id: "clients.projects",
      title: "Show the client's projects",
      group: "Client",
      scope: "list",
      subject: true,
      icon: <Glyph name="project" size={14} />,
      enabled: Boolean(nav.focused),
      run: () =>
        nav.focused &&
        void router.navigate({ to: "/projects", search: { filter: `client:${nav.focused.id}` } }),
    },
    {
      id: "clients.display",
      keys: "shift+v",
      title: "Display options",
      group: "View",
      icon: <Glyph name="filter" size={14} />,
      run: openDisplay,
    },
    ...VIEWS.map((value, index) => ({
      id: `clients.view-${value}`,
      title: `Show ${value === "all" ? "every client" : value === "active" ? "clients with running work" : "clients who owe"}`,
      group: "View",
      keys: `alt+${index + 1}`,
      run: () => setView(value),
    })),
  ]);

  const owing = all.filter((one) => owedBy.has(one.id)).length;
  return (
    <>
      <PageHeader
        thread={
          <Thread steps={[{ label: "Clients", icon: <Glyph name="client" />, current: true }]} />
        }
        views={
          <Capsules
            label="Clients"
            value={view}
            onChange={setView}
            items={[
              { value: "all", label: "All", count: clients.data ? all.length : undefined },
              {
                value: "active",
                label: "Running",
                count: clients.data ? all.filter(running).length : undefined,
              },
              { value: "owes", label: "Owe you", count: owing || undefined },
            ]}
          />
        }
        actions={
          actions.mayManage && (
            <Button tone="primary" icon="plus" keys="c" onClick={newClient}>
              New client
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
          Order: {ORDER_WORDS[order].toLowerCase()} <Keys combo="shift+v" />
        </button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2 px-[22px] pt-1 pb-2">
        <FilterChips fields={FIELDS} />
      </div>
      {actions.mayManage && view === "all" && (
        <div className="px-3 pb-1">
          <NewClientLine ref={newLine} />
        </div>
      )}

      {clients.isPending ||
      (owedPending && (view === "owes" || filters.some((one) => one.field === "money"))) ? (
        <ListSkeleton />
      ) : clients.isError ? (
        <EmptyState next={<Button onClick={() => void clients.refetch()}>Try again</Button>}>
          Couldn’t load the clients.
        </EmptyState>
      ) : shown.length === 0 ? (
        filters.length > 0 ? (
          <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
            No client matches {filters.length === 1 ? "this filter" : "these filters"}.
          </EmptyState>
        ) : view === "owes" ? (
          <EmptyState>Nobody owes you anything right now.</EmptyState>
        ) : view === "active" ? (
          <EmptyState>No client has running work.</EmptyState>
        ) : (
          <EmptyState>
            {actions.mayManage
              ? "No clients yet. Add the first above, then start a project for them."
              : "No clients yet."}
          </EmptyState>
        )
      ) : (
        <List label="Clients" {...nav.listProps} className="pb-28">
          {shown.map((one) => (
            <ClientListRow
              key={one.id}
              company={one}
              owed={owedBy.get(one.id)}
              rowProps={nav.rowProps(one)}
              actions={actions}
              menu={() => menu(one)}
              renaming={renamingId === one.id}
              onRename={() => setRenamingId(one.id)}
              onRenamed={() => setRenamingId(null)}
            />
          ))}
        </List>
      )}

      {peekId && (
        <ClientPeek
          companyId={peekId}
          owed={owedBy.get(peekId)}
          owedPending={owedPending}
          onClose={() => setPeekId(null)}
          onExpand={() => openClient(router, { id: peekId })}
        />
      )}
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "enter", label: "open", ids: ["list.open"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}
