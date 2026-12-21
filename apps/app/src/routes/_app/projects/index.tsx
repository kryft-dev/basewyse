// Projects (docs/ux/README.md section 9, "Project page" and S1-10): every project the viewer can
// see as one dense list, grouped by client by default, filterable, with the running ones in view
// and done ones a capsule away. C starts one; Space peeks; S, E and R act on the row.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { z } from "zod";

import {
  NewProjectLine,
  openProject,
  ProjectPeek,
  ProjectRow,
  projectStatusWords,
  PROJECT_STATUSES,
  ProjectGlyph,
  useProjectActions,
  useProjectKeys,
} from "#/components/work/projects.tsx";
import type { NewProjectHandle, ProjectSummary } from "#/components/work/projects.tsx";
import { ListSkeleton } from "#/components/work/task-list.tsx";
import { deviceValue } from "#/lib/device.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { hrefFor } from "#/lib/objects.ts";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules, FilterChips, useUrlFilters } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { GroupHeader, List } from "#/ui/list.tsx";
import { openMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { BulkBar, Dock, PageHeader } from "#/ui/pane.tsx";
import { Thread } from "#/ui/thread.tsx";

const VIEWS = ["running", "done", "all"] as const;
type View = (typeof VIEWS)[number];

export const Route = createFileRoute("/_app/projects/")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ filter: z.string().optional(), view: z.enum(VIEWS).optional() }),
  loader: ({ context }) => context.queryClient.prefetchQuery(orpc.project.list.queryOptions()),
  head: () => ({ meta: [{ title: "Projects · Basewyse" }] }),
  component: ProjectsPage,
});

type Grouping = "client" | "status" | "none";
type Order = "name" | "open" | "newest";
const grouping = deviceValue<Grouping>(
  "projects.group",
  z.enum(["client", "status", "none"]),
  "client",
);
const ordering = deviceValue<Order>("projects.order", z.enum(["name", "open", "newest"]), "name");

const GROUP_WORDS: Record<Grouping, string> = { client: "Client", status: "Status", none: "None" };
const ORDER_WORDS: Record<Order, string> = {
  name: "Name",
  open: "Open tasks",
  newest: "Newest",
};

interface Group {
  id: string;
  label: string;
  icon: React.ReactNode;
  href?: string;
  /** Where it sorts when grouped by status. */
  order?: number;
  projects: Array<ProjectSummary>;
}

function ProjectsPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/projects/" });
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const view: View = search.view ?? "running";
  const { filters, clear } = useUrlFilters();
  const group = grouping.use();
  const order = ordering.use();
  const actions = useProjectActions();
  const newLine = useRef<NewProjectHandle>(null);
  const display = useRef<HTMLButtonElement>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [peekId, setPeekId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const mayStart = can(me, "project.create");

  const projects = useQuery(orpc.project.list.queryOptions());
  const all = projects.data ?? [];
  const inView = all.filter((one) =>
    view === "running" ? one.status !== "done" : view === "done" ? one.status === "done" : true,
  );
  const shown = inView
    .filter((one) =>
      filters.every((filter) =>
        filter.field === "status"
          ? one.status === filter.value
          : filter.field === "client"
            ? (one.company?.id ?? "internal") === filter.value
            : filter.field === "mine"
              ? (one.myRole !== null) === (filter.value === "yes")
              : true,
      ),
    )
    .sort((a, b) =>
      order === "open"
        ? b.openTaskCount - a.openTaskCount || a.name.localeCompare(b.name)
        : order === "newest"
          ? b.createdAt.getTime() - a.createdAt.getTime()
          : a.name.localeCompare(b.name),
    );

  const groups: Array<Group> = [];
  const put = (id: string, make: () => Omit<Group, "projects">, project: ProjectSummary) => {
    let found = groups.find((one) => one.id === id);
    if (!found) {
      found = { ...make(), projects: [] };
      groups.push(found);
    }
    found.projects.push(project);
  };
  for (const project of shown) {
    if (group === "client") {
      const company = project.company;
      put(
        company?.id ?? "internal",
        () => ({
          id: company?.id ?? "internal",
          label: company?.name ?? "Internal",
          icon: <Glyph name={company ? "client" : "project"} size={14} />,
          href: company ? hrefFor(router, "client", { id: company.id }) : undefined,
        }),
        project,
      );
    } else if (group === "status") {
      put(
        project.status,
        () => ({
          id: project.status,
          label: projectStatusWords[project.status],
          icon: <ProjectGlyph status={project.status} />,
          order: PROJECT_STATUSES.indexOf(project.status),
        }),
        project,
      );
    } else {
      put("all", () => ({ id: "all", label: "", icon: null }), project);
    }
  }
  if (group === "client") {
    groups.sort((a, b) =>
      a.id === "internal" ? 1 : b.id === "internal" ? -1 : a.label.localeCompare(b.label),
    );
  } else if (group === "status") {
    groups.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }
  const visible = groups.flatMap((one) => (collapsed.has(one.id) ? [] : one.projects));

  const nav = useListNav({
    items: visible,
    getId: (project) => project.id,
    subjectOf: (project) => ({
      key: project.company?.name ?? "Internal",
      label: project.name,
      icon: <ProjectGlyph status={project.status} />,
    }),
    noun: ["project", "projects"],
    onOpen: (project) => openProject(router, project),
    onPeek: (project) => setPeekId(project?.id ?? null),
    peekId,
  });
  useProjectKeys({ actions, targets: nav.targets, onRename: (one) => setRenamingId(one.id) });

  const setView = (next: View) => {
    setPeekId(null);
    nav.clearSelection();
    void navigate({ search: (prev) => ({ ...prev, view: next === "running" ? undefined : next }) });
  };
  const newProject = () => {
    if (view === "done") {
      setView("running");
    }
    requestAnimationFrame(() => newLine.current?.focus());
  };
  const displayEntries = (): Array<MenuEntry> => [
    { kind: "label", id: "group", label: "Group by" },
    ...(["client", "status", "none"] as const).map((value) => ({
      id: `group-${value}`,
      label: GROUP_WORDS[value],
      checked: group === value,
      onSelect: () => grouping.set(value),
    })),
    { kind: "separator", id: "sep" },
    { kind: "label", id: "order", label: "Order by" },
    ...(["name", "open", "newest"] as const).map((value) => ({
      id: `order-${value}`,
      label: ORDER_WORDS[value],
      checked: order === value,
      onSelect: () => ordering.set(value),
    })),
  ];
  const openDisplay = () =>
    display.current &&
    void openMenu({ anchor: display.current, entries: displayEntries(), label: "Display" });

  useKeys([
    {
      id: "projects.new",
      keys: "c",
      title: "New project",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: mayStart,
      run: newProject,
    },
    {
      id: "projects.display",
      keys: "shift+v",
      title: "Display options",
      group: "View",
      icon: <Glyph name="filter" size={14} />,
      run: openDisplay,
    },
    ...VIEWS.map((value, index) => ({
      id: `projects.view-${value}`,
      title: `Show ${value === "running" ? "running projects" : value === "done" ? "done projects" : "all projects"}`,
      group: "View",
      keys: `alt+${index + 1}`,
      run: () => setView(value),
    })),
  ]);

  const fields: Array<FilterField> = [
    {
      id: "status",
      label: "Status",
      values: PROJECT_STATUSES.map((status) => ({
        value: status,
        label: projectStatusWords[status].toLowerCase(),
        icon: <ProjectGlyph status={status} />,
      })),
    },
    {
      id: "client",
      label: "Client",
      values: [
        ...new Map(
          all.map((one) => [one.company?.id ?? "internal", one.company?.name ?? "Internal"]),
        ),
      ]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([value, label]) => ({ value, label, icon: <Glyph name="client" size={14} /> })),
    },
    {
      id: "mine",
      label: "Team",
      verb: "includes",
      values: [{ value: "yes", label: "me", icon: <Glyph name="myWork" size={14} /> }],
    },
  ];

  const menuExtra = (project: ProjectSummary): Array<MenuEntry> => [
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: "enter",
      onSelect: () => openProject(router, project),
    },
    {
      id: "peek",
      label: "Peek",
      icon: <Glyph name="search" size={14} />,
      keys: "space",
      onSelect: () => setPeekId(project.id),
    },
    ...(project.company && hrefFor(router, "client", { id: project.company.id })
      ? [
          {
            id: "client",
            label: `Open ${project.company.name}`,
            icon: <Glyph name="client" size={14} />,
            onSelect: () =>
              void router.navigate({
                href: hrefFor(router, "client", { id: project.company?.id ?? "" }) ?? "/clients",
              }),
          },
        ]
      : []),
  ];

  const running = all.filter((one) => one.status !== "done").length;
  const doneCount = all.length - running;

  return (
    <>
      <PageHeader
        thread={
          <Thread steps={[{ label: "Projects", icon: <Glyph name="project" />, current: true }]} />
        }
        views={
          <Capsules
            label="Projects"
            value={view}
            onChange={setView}
            items={[
              { value: "running", label: "Running", count: projects.data ? running : undefined },
              { value: "done", label: "Done", count: projects.data ? doneCount : undefined },
              { value: "all", label: "All" },
            ]}
          />
        }
        actions={
          mayStart && (
            <Button tone="primary" icon="plus" keys="c" onClick={newProject}>
              New project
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

      <div className="flex flex-wrap items-center gap-2 px-[22px] pt-1 pb-2">
        <FilterChips fields={fields} />
      </div>

      {mayStart && view !== "done" && (
        <div className="px-3 pb-1">
          <NewProjectLine ref={newLine} />
        </div>
      )}

      {projects.isPending ? (
        <ListSkeleton />
      ) : projects.isError ? (
        <EmptyState next={<Button onClick={() => void projects.refetch()}>Try again</Button>}>
          Couldn’t load the projects.
        </EmptyState>
      ) : shown.length === 0 ? (
        filters.length > 0 ? (
          <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
            No project matches {filters.length === 1 ? "this filter" : "these filters"}.
          </EmptyState>
        ) : view === "done" ? (
          <EmptyState>No project is done yet.</EmptyState>
        ) : all.length === 0 ? (
          <EmptyState>
            {mayStart
              ? "No projects yet. Start one above, for a client or for your own team."
              : "No projects yet. Projects you are put on show up here."}
          </EmptyState>
        ) : (
          <EmptyState next={<Button onClick={() => setView("done")}>Show done</Button>}>
            Every project is done.
          </EmptyState>
        )
      ) : (
        <List label="Projects" {...nav.listProps} className="pb-28">
          {groups.map((one) => (
            <div key={one.id}>
              {group !== "none" && (
                <GroupHeader
                  icon={one.icon}
                  label={
                    one.href ? (
                      <button
                        type="button"
                        className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-inherit hover:underline"
                        onClick={() => one.href && void router.navigate({ href: one.href })}
                      >
                        {one.label}
                      </button>
                    ) : (
                      one.label
                    )
                  }
                  count={one.projects.length}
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
              {!collapsed.has(one.id) &&
                one.projects.map((project) => (
                  <ProjectRow
                    key={project.id}
                    project={project}
                    rowProps={nav.rowProps(project)}
                    actions={actions}
                    targets={() => (nav.selection.has(project.id) ? nav.selected : [project])}
                    menuExtra={menuExtra(project)}
                    showClient={group !== "client"}
                    renaming={renamingId === project.id}
                    onRename={(target) => setRenamingId(target.id)}
                    onRenamed={() => setRenamingId(null)}
                  />
                ))}
            </div>
          ))}
        </List>
      )}

      {peekId && (
        <ProjectPeek
          projectId={peekId}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openProject(router, { id: peekId })}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["project", "projects"]}
        onClear={nav.clearSelection}
        actions={[
          { label: "Status", keys: "s", onClick: () => actions.pickStatus(nav.selected) },
          { label: "On hold", onClick: () => actions.setStatus(nav.selected, "on_hold") },
          { label: "Done", keys: "e", onClick: () => actions.setStatus(nav.selected, "done") },
        ]}
      />
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "space", label: "peek", ids: ["list.peek"] },
          ...(mayStart ? [{ keys: "c", label: "new project", ids: ["projects.new"] }] : []),
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}
