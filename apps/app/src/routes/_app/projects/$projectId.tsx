import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { z } from "zod";

import { formatFullDay } from "#/components/money.tsx";
import { ProjectClientRequests } from "#/components/work/client-requests.tsx";
import { useProgrammes } from "#/components/work/programmes.tsx";
import {
  ProjectHealth,
  ProjectOverviewDetails,
  ProjectSettings,
} from "#/components/work/project-overview.tsx";
import { StaffProjectFiles, StaffProjectMilestones } from "#/components/work/project-sharing.tsx";
import {
  leadOf,
  Person,
  Progress,
  ProjectGlyph,
  projectQuery,
  ProjectSkeleton,
  projectStatusWords,
  projectTypeWords,
  refreshProjects,
  RenameField,
  useProjectActions,
} from "#/components/work/projects.tsx";
import type { ProjectActions, ProjectPage } from "#/components/work/projects.tsx";
import { QuickAdd } from "#/components/work/quick-add.tsx";
import type { QuickAddHandle } from "#/components/work/quick-add.tsx";
import {
  byPriorityThenDue,
  ListSkeleton,
  openTask,
  TaskPeek,
  TaskRow,
} from "#/components/work/task-list.tsx";
import type { ListTask } from "#/components/work/task-list.tsx";
import { InvoiceRow, sumInvoices } from "#/components/work/invoice-rows.tsx";
import type { InvoiceSummary } from "#/components/work/invoice-rows.tsx";
import { dueDay, invoiceKey, money, taskKey } from "#/lib/format.ts";
import { ESC, useEscape, useKeys, useListNav } from "#/lib/keys/index.ts";
import { hrefFor } from "#/lib/objects.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { useTaskActions, useTaskKeys } from "#/lib/task-actions.tsx";
import { isClosed, statusWords } from "#/lib/tasks.ts";
import type { TaskStatus } from "#/lib/tasks.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules, FilterChips, useUrlFilters } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { BigFigure, EmptyState } from "#/ui/content.tsx";
import type { Anchor } from "#/ui/floating.tsx";
import { HrefLink } from "#/ui/href-link.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { GroupHeader, List, PropRow, Rail, RailFoot, RailLabel } from "#/ui/list.tsx";
import { openPicker } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { BulkBar, Dock, PageHeader, Sheet } from "#/ui/pane.tsx";
import { AvatarStack } from "#/ui/people.tsx";
import { priorityOptions } from "#/ui/pickers.tsx";
import { Status } from "#/ui/status.tsx";
import { Thread } from "#/ui/thread.tsx";
import type { ThreadStepData } from "#/ui/thread.tsx";
import { toast } from "#/ui/toast.tsx";

const TABS = ["overview", "tasks", "files", "chat", "money", "settings"] as const;
type Tab = (typeof TABS)[number];
const tabWords: Record<Tab, string> = {
  overview: "Overview",
  tasks: "Tasks",
  files: "Files",
  chat: "Chat",
  money: "Money",
  settings: "Settings",
};

export const Route = createFileRoute("/_app/projects/$projectId")({
  staticData: { pane: "bare", dashboard: "work" },
  validateSearch: z.object({ filter: z.string().optional(), tab: z.enum(TABS).optional() }),
  loader: async ({ context, params }) => {
    try {
      const project = await context.queryClient.ensureQueryData(projectQuery(params.projectId));
      return { title: project.name };
    } catch {
      return { title: "Project" };
    }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Project"} · Basewyse` }] }),
  component: ProjectRoute,
});

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const roleWords = { manager: "Manager", contributor: "Contributor", viewer: "Viewer" } as const;

function ProjectRoute() {
  const { projectId } = Route.useParams();
  const router = useRouter();
  const project = useQuery(projectQuery(projectId));
  const back = () => {
    if (window.history.length > 1) {
      router.history.back();
    } else {
      void router.navigate({ to: "/projects" });
    }
  };
  useEscape(back, ESC.back);

  if (project.isPending) {
    return (
      <>
        <PageHeader
          thread={<Thread steps={[{ label: "Projects", href: "/projects" }, { label: "…" }]} />}
        />
        <ProjectSkeleton />
      </>
    );
  }
  if (project.isError || !project.data) {
    return (
      <>
        <PageHeader
          thread={
            <Thread
              steps={[
                { label: "Projects", icon: <Glyph name="project" />, href: "/projects" },
                { label: "Not found", current: true },
              ]}
            />
          }
        />
        <div className="mx-auto max-w-[700px] px-8 py-16">
          <EmptyState next={<Link to="/projects">All projects</Link>}>
            This project is gone, or you are not on it.
          </EmptyState>
        </div>
      </>
    );
  }
  return <ProjectBody key={projectId} project={project.data} />;
}

function ProjectBody({ project }: { project: ProjectPage }) {
  const router = useRouter();
  const navigate = useNavigate({ from: "/projects/$projectId" });
  const { me } = Route.useRouteContext();
  const search = Route.useSearch();
  const actions = useProjectActions();
  const team = useTeam(project);
  const [sheet, setSheet] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const quickAdd = useRef<QuickAddHandle>(null);
  const seeMoney = can(me, "invoice.view.project");
  const manage = actions.mayManage(project);
  const tabs = TABS.filter((value) =>
    value === "money" ? seeMoney : value === "settings" ? manage : true,
  );
  const tab = search.tab && tabs.includes(search.tab) ? search.tab : "overview";

  const siblings = useQuery({
    ...orpc.project.list.queryOptions(),
    enabled: Boolean(project.company),
  });
  const steps: Array<ThreadStepData> = [];
  if (project.company) {
    steps.push({
      label: project.company.name,
      icon: <Glyph name="client" />,
      href: hrefFor(router, "client", { id: project.company.id }),
    });
  } else {
    steps.push({ label: "Projects", icon: <Glyph name="project" />, href: "/projects" });
  }
  steps.push({
    label: project.name,
    icon: <ProjectGlyph status={project.status} />,
    current: true,
    siblings: () =>
      (siblings.data ?? [])
        .filter((one) => one.company?.id === project.company?.id)
        .map((one) => ({
          id: one.id,
          label: one.name,
          href: `/projects/${one.id}`,
          icon: <ProjectGlyph status={one.status} />,
          current: one.id === project.id,
        })),
  });

  const internal = project.channels.find((one) => one.kind === "project");
  const setTab = (next: Tab) =>
    navigate({ search: (prev) => ({ ...prev, tab: next === "overview" ? undefined : next }) });
  const focusQuickAdd = () => requestAnimationFrame(() => quickAdd.current?.focus());
  const newTask = () => {
    if (tab === "overview" || tab === "tasks") {
      focusQuickAdd();
    } else {
      void setTab("tasks").then(focusQuickAdd);
    }
  };

  useKeys([
    {
      id: "project-page.new",
      keys: "c",
      title: "New task",
      group: "Create",
      icon: <Glyph name="plus" size={14} />,
      enabled: project.canWork,
      run: newTask,
    },
    {
      id: "project-page.rename",
      keys: "r",
      title: "Rename project",
      group: "Project",
      scope: "page",
      icon: <Glyph name="compose" size={14} />,
      enabled: manage,
      run: () => setRenaming(true),
    },
    {
      id: "project-page.status",
      title: "Change project status…",
      group: "Project",
      icon: <ProjectGlyph status={project.status} />,
      hint: projectStatusWords[project.status],
      enabled: manage,
      run: () => actions.pickStatus([project], propAnchor("Project status")),
    },
    {
      id: "project-page.done",
      title: project.status === "done" ? "Reopen project" : "Mark project done",
      group: "Project",
      icon: <ProjectGlyph status="done" />,
      enabled: manage,
      run: () => actions.setStatus([project], project.status === "done" ? "active" : "done"),
    },
    {
      id: "project-page.team",
      title: "Add or remove people…",
      group: "Project",
      icon: <Glyph name="people" size={14} />,
      keywords: ["team", "members"],
      enabled: manage,
      run: () => team.pick(propAnchor("Team")),
    },
    ...tabs.map((value, index) => ({
      id: `project-page.tab-${value}`,
      title: `Show project ${tabWords[value].toLowerCase()}`,
      group: "View",
      keys: `alt+${index + 1}`,
      run: () => void setTab(value),
    })),
    ...(internal
      ? [
          {
            id: "project-page.chat",
            title: "Open the project's channel",
            group: "Project",
            icon: <Glyph name="chat" size={14} />,
            run: () =>
              void router.navigate({
                to: "/channels/$channelId",
                params: { channelId: internal.id },
              }),
          },
        ]
      : []),
  ]);

  return (
    <>
      <PageHeader
        thread={<Thread steps={steps} />}
        views={
          <Capsules<Tab>
            label="Project"
            value={tab}
            onChange={(next) => void setTab(next)}
            items={tabs.map((value) => ({ value, label: tabWords[value] }))}
          />
        }
        actions={
          project.canWork && (
            <Button tone="primary" icon="plus" keys="c" onClick={newTask}>
              New task
            </Button>
          )
        }
      />
      <div className="@container flex h-full min-h-0">
        <div className="min-w-0 flex-1">
          <header className="px-[30px] pt-6 pb-3 max-md:px-4 max-md:pt-3">
            <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-muted">
              <span>{projectTypeWords[project.type]}</span>
              <span aria-hidden="true">·</span>
              {project.company ? (
                <HrefLink
                  href={hrefFor(router, "client", { id: project.company.id }) ?? "/clients"}
                  className="text-muted no-underline hover:text-ink"
                >
                  {project.company.name}
                </HrefLink>
              ) : (
                <span>Internal</span>
              )}
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <ProjectGlyph status={project.status} />
                {projectStatusWords[project.status]}
              </span>
              <span aria-hidden="true">·</span>
              <ProjectHealth health={project.updates[0]?.health} />
            </p>
            <h1 className="m-0 mt-1.5 text-xl leading-[1.25] font-semibold tracking-[-0.02em]">
              {renaming ? (
                <RenameField
                  value={project.name}
                  label="Project name"
                  onDone={(name) => {
                    setRenaming(false);
                    if (name !== null) {
                      actions.rename(project, name);
                    }
                  }}
                />
              ) : (
                <span
                  onDoubleClick={manage ? () => setRenaming(true) : undefined}
                  title={manage ? "Double-click or R to rename" : undefined}
                >
                  {project.name}
                </span>
              )}
            </h1>
            <Summary project={project} />
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted @[1000px]:hidden">
              <span>
                Started{" "}
                {project.startedOn
                  ? formatFullDay(project.startedOn)
                  : DATE.format(project.createdAt)}
              </span>
              {project.dueOn && <span>Due {formatFullDay(project.dueOn)}</span>}
            </div>
            <InlineProps
              project={project}
              actions={actions}
              team={team}
              onMore={() => setSheet(true)}
            />
          </header>
          {tab === "overview" && (
            <div className="grid gap-4 px-[30px] pb-5 max-md:px-4">
              <ProjectOverviewDetails
                project={project}
                canManage={manage}
                canViewProduction={can(me, "production.view.project")}
              />
              <StaffProjectMilestones project={project} />
              <ProjectClientRequests
                projectId={project.id}
                companyId={project.company?.id ?? null}
                requests={project.clientRequests}
                canCreate={project.canCreateClientRequest}
              />
            </div>
          )}
          {(tab === "overview" || tab === "tasks") && (
            <ProjectTasks project={project} quickAdd={quickAdd} />
          )}
          {tab === "files" && (
            <div className="px-[30px] pb-8 max-md:px-4">
              <StaffProjectFiles project={project} />
            </div>
          )}
          {tab === "chat" && <ProjectChat project={project} />}
          {tab === "money" && <ProjectMoney projectId={project.id} />}
          {tab === "settings" && <ProjectSettings project={project} />}
        </div>
        <div className="hidden @[1000px]:flex">
          <ProjectRail project={project} actions={actions} team={team} />
        </div>
      </div>
      {sheet && (
        <Sheet label={`Properties of ${project.name}`} onClose={() => setSheet(false)}>
          <div className="max-h-[70vh] overflow-auto px-3 pb-4 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:shadow-none">
            <ProjectRail project={project} actions={actions} team={team} />
          </div>
        </Sheet>
      )}
    </>
  );
}

function ProjectChat({ project }: { project: ProjectPage }) {
  if (project.channels.length === 0) {
    return <EmptyState>No conversations on this project yet.</EmptyState>;
  }
  return (
    <ul
      aria-label="Project conversations"
      className="m-0 flex list-none flex-wrap gap-2 px-[30px] pb-6 max-md:px-4"
    >
      {project.channels.map((channel) => (
        <li key={channel.id}>
          <Link to="/channels/$channelId" params={{ channelId: channel.id }} className="bw-btn">
            <Glyph name="chat" size={14} />
            {channel.kind === "client" ? "Client chat" : "Team chat"}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The rail's (or the inline line's) control for a property, when one is on screen. */
function propAnchor(name: string): Anchor | undefined {
  return (
    [...document.querySelectorAll(`[aria-label="${name}: change"]`)].find(
      (element) => element.getClientRects().length > 0,
    ) ?? undefined
  );
}

/** How far along it is: done of all tasks, and how many are late. */
function Summary({ project }: { project: ProjectPage }) {
  const top = project.tasks.filter((task) => !task.parentId);
  const counted = top.filter((task) => task.status !== "wont_do");
  const done = counted.filter((task) => task.status === "done").length;
  const late = top.filter((task) => task.overdue).length;
  if (counted.length === 0) {
    return null;
  }
  return (
    <p className="m-0 mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted">
      <Progress done={done} total={counted.length} width="w-28" />
      <span className="tabular-nums">
        {done} of {counted.length} tasks done
      </span>
      {late > 0 && (
        <>
          <span aria-hidden="true">·</span>
          <span className="text-bad">{late} late</span>
        </>
      )}
    </p>
  );
}

// ---- People --------------------------------------------------------------------------------------

interface Team {
  /** Opens the picker of team members: picking one puts them on or takes them off. */
  pick: (anchor?: Anchor) => void;
}

function useTeam(project: ProjectPage): Team {
  const queryClient = useQueryClient();
  const actions = useProjectActions();
  const manage = actions.mayManage(project);
  const everyone = useQuery({
    ...orpc.member.list.queryOptions(),
    enabled: manage,
    staleTime: 60_000,
  });
  const key = projectQuery(project.id).queryKey;

  const patch = (members: ProjectPage["members"]) => {
    const before = queryClient.getQueryData(key);
    queryClient.setQueryData(key, (data) => (data ? { ...data, members } : data));
    return () => queryClient.setQueryData(key, before);
  };
  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    refreshProjects(queryClient);
  };
  const add = (person: { id: string; name: string }, role: "manager" | "contributor") => {
    const rollback = patch([
      ...project.members.filter((one) => one.id !== person.id),
      { ...person, role },
    ]);
    client.project.addMember({ projectId: project.id, membershipId: person.id, role }).then(
      () => {
        settle();
        toast(`${person.name} is on ${project.name}`);
      },
      () => {
        rollback();
        toast({ message: `Couldn't put ${person.name} on the project.`, tone: "bad" });
      },
    );
  };
  const remove = (person: ProjectPage["members"][number]) => {
    const rollback = patch(project.members.filter((one) => one.id !== person.id));
    client.project.removeMember({ projectId: project.id, membershipId: person.id }).then(
      () => {
        settle();
        toast({
          message: `${person.name} is off ${project.name}`,
          detail: "Their tasks stay on them",
          undo: async () => {
            await client.project.addMember({
              projectId: project.id,
              membershipId: person.id,
              role: person.role,
            });
            settle();
          },
        });
      },
      () => {
        rollback();
        toast({ message: `Couldn't take ${person.name} off the project.`, tone: "bad" });
      },
    );
  };

  return {
    pick: (anchor) => {
      if (!manage) {
        return;
      }
      const on = new Map(project.members.map((one) => [one.id, one]));
      openPicker({
        anchor: anchor ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 },
        title: "Team",
        multiple: true,
        numbered: false,
        value: project.members.map((one) => one.id),
        // Who is on it first, then everyone else.
        options: [...(everyone.data ?? [])]
          .sort((a, b) => Number(on.has(b.id)) - Number(on.has(a.id)))
          .map((person) => ({
            value: person.id,
            label: person.name,
            hint: on.get(person.id)
              ? roleWords[on.get(person.id)?.role ?? "contributor"]
              : undefined,
          })),
        onSelect: (id) => {
          const member = on.get(id);
          const person = everyone.data?.find((one) => one.id === id);
          if (member) {
            on.delete(id);
            remove(member);
          } else if (person) {
            on.set(id, { ...person, role: "contributor" });
            add(person, "contributor");
          }
        },
      });
    },
  };
}

// ---- Properties ----------------------------------------------------------------------------------

/** Under the name where the rail does not fit: status, lead, team, and All properties. */
function InlineProps({
  project,
  actions,
  team,
  onMore,
}: {
  project: ProjectPage;
  actions: ProjectActions;
  team: Team;
  onMore: () => void;
}) {
  const manage = actions.mayManage(project);
  const lead = leadOf(project);
  const pill =
    "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-glass-hover px-3 font-[inherit] text-sm text-ink shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover disabled:cursor-default";
  return (
    <div className="mt-3 flex flex-wrap gap-1.5 @[1000px]:hidden">
      <button
        type="button"
        className={pill}
        disabled={!manage}
        aria-label="Project status: change"
        onClick={(event) => actions.pickStatus([project], event.currentTarget)}
      >
        <ProjectGlyph status={project.status} /> {projectStatusWords[project.status]}
      </button>
      {lead && (
        <span className={pill}>
          <Person name={lead.name} hint="lead" />
        </span>
      )}
      <button
        type="button"
        className={pill}
        disabled={!manage}
        aria-label="Team: change"
        onClick={(event) => team.pick(event.currentTarget)}
      >
        {project.members.length > 0 ? (
          <AvatarStack names={project.members.map((one) => one.name)} />
        ) : (
          <Glyph name="people" size={13} />
        )}
        {project.members.length === 1 ? "1 person" : `${project.members.length} people`}
      </button>
      <button type="button" className={pill} onClick={onMore}>
        <Glyph name="more" size={13} /> All properties
      </button>
    </div>
  );
}

function ProjectRail({
  project,
  actions,
  team,
}: {
  project: ProjectPage;
  actions: ProjectActions;
  team: Team;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const programmes = useProgrammes(project.company?.id);
  const { me } = Route.useRouteContext();
  const manage = actions.mayManage(project);
  const mayMoveProgramme = manage && can(me, "company.manage.all");
  const lead = leadOf(project);
  const seeMoney = can(me, "invoice.view.project");
  const invoices = useQuery({
    ...orpc.invoice.list.queryOptions({ input: { projectId: project.id, limit: 100 } }),
    enabled: seeMoney,
  });
  const totals = sumInvoices(invoices.data?.invoices ?? []);
  const clientHref = project.company
    ? hrefFor(router, "client", { id: project.company.id })
    : undefined;
  const open = project.tasks.filter((task) => !isClosed(task.status)).length;

  return (
    <Rail>
      <PropRow
        label="Status"
        name="Project status"
        onPick={manage ? (anchor) => actions.pickStatus([project], anchor) : undefined}
      >
        <ProjectGlyph status={project.status} /> {projectStatusWords[project.status]}
      </PropRow>
      <PropRow label="Lead" empty="No lead">
        {lead && <Person name={lead.name} />}
      </PropRow>
      <PropRow label="Health">
        <ProjectHealth health={project.updates[0]?.health} />
      </PropRow>
      <PropRow
        label="Team"
        empty="Nobody yet"
        onPick={manage ? (anchor) => team.pick(anchor) : undefined}
      >
        {project.members.length > 0 && (
          <span className="flex min-w-0 flex-col gap-1 py-0.5">
            {project.members.map((one) => (
              <Person
                key={one.id}
                name={one.name}
                hint={one.role === "contributor" ? undefined : roleWords[one.role].toLowerCase()}
              />
            ))}
          </span>
        )}
      </PropRow>
      <PropRow label="Started">
        {project.startedOn ? formatFullDay(project.startedOn) : DATE.format(project.createdAt)}
      </PropRow>
      <PropRow label="Due" empty="No due date">
        {project.dueOn ? formatFullDay(project.dueOn) : null}
      </PropRow>
      <PropRow label="Open tasks">{open > 0 ? String(open) : "None"}</PropRow>

      <RailLabel>Client</RailLabel>
      <PropRow label="Client" empty="Internal">
        {project.company &&
          (clientHref ? (
            <HrefLink href={clientHref} className="truncate text-ink no-underline hover:underline">
              {project.company.name}
            </HrefLink>
          ) : (
            project.company.name
          ))}
      </PropRow>
      {project.company && (
        <PropRow label="Client sees the team">{project.clientTeamVisible ? "On" : "Off"}</PropRow>
      )}
      {project.company &&
        (project.programme ||
          (mayMoveProgramme && (programmes.data?.programmes.length ?? 0) > 0)) && (
          <PropRow
            label="Programme"
            empty="None"
            onPick={
              mayMoveProgramme
                ? (anchor) =>
                    openPicker({
                      anchor,
                      title: "Programme",
                      value: project.programme?.id ?? "none",
                      options: [
                        { value: "none", label: "No programme" },
                        ...(programmes.data?.programmes ?? []).map((one) => ({
                          value: one.id,
                          label: one.name,
                        })),
                      ],
                      onSelect: (value) => {
                        void client.project
                          .update({ id: project.id, programmeId: value === "none" ? null : value })
                          .then(
                            () => {
                              void queryClient.invalidateQueries();
                              toast("Programme updated");
                            },
                            (error: unknown) =>
                              toast({
                                message: "Could not change the programme.",
                                detail: error instanceof Error ? error.message : undefined,
                                tone: "bad",
                              }),
                          );
                      },
                    })
                : undefined
            }
          >
            {project.programme?.name}
          </PropRow>
        )}

      {seeMoney && (
        <>
          <RailLabel>Money</RailLabel>
          <PropRow label="Invoiced" empty="Nothing yet">
            {totals.invoiced && <span className="font-mono">{totals.invoiced}</span>}
          </PropRow>
          <PropRow label="Paid" empty="Nothing yet">
            {totals.paid && <span className="font-mono">{totals.paid}</span>}
          </PropRow>
          <PropRow label="Owed" empty="Nothing">
            {totals.owed && (
              <span className={`font-mono ${totals.late ? "text-bad" : ""}`}>{totals.owed}</span>
            )}
          </PropRow>
        </>
      )}

      {project.channels.length > 0 && (
        <>
          <RailLabel>Linked</RailLabel>
          {project.channels.map((one) => (
            <PropRow key={one.id} label={one.kind === "client" ? "Client chat" : "Channel"}>
              <Link
                to="/channels/$channelId"
                params={{ channelId: one.id }}
                className="inline-flex items-center gap-1.5 truncate text-ink no-underline hover:underline"
              >
                <Glyph name="chat" size={13} />
                {one.kind === "client" ? "With the client" : "Team only"}
              </Link>
            </PropRow>
          ))}
        </>
      )}

      <RailFoot>
        {project.myRole ? (
          <>
            You are its <b>{roleWords[project.myRole].toLowerCase()}</b>
          </>
        ) : (
          "You see it as someone who sees every project"
        )}
        <br />
        Created · {DATE.format(project.createdAt)}
      </RailFoot>
    </Rail>
  );
}

// ---- Tasks ---------------------------------------------------------------------------------------

const STATUS_ORDER: ReadonlyArray<TaskStatus> = [
  "doing",
  "in_review",
  "to_do",
  "backlog",
  "done",
  "wont_do",
];

function ProjectTasks({
  project,
  quickAdd,
}: {
  project: ProjectPage;
  quickAdd: React.RefObject<QuickAddHandle | null>;
}) {
  const router = useRouter();
  const actions = useTaskActions();
  const { filters, clear } = useUrlFilters();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set(["done", "wont_do"]));
  const [peekId, setPeekId] = useState<string | null>(null);

  const all: Array<ListTask> = project.tasks.filter((task) => !task.parentId);
  const shown = all
    .filter((task) =>
      filters.every((filter) =>
        filter.field === "priority"
          ? task.priority === filter.value
          : filter.field === "assignee"
            ? filter.value === "nobody"
              ? task.assigneeIds.length === 0
              : task.assigneeIds.includes(filter.value)
            : filter.field === "due"
              ? filter.value === "late"
                ? task.overdue
                : filter.value === "none"
                  ? !task.dueOn
                  : dueDay(task.dueOn, { closed: isClosed(task.status) }).tone === filter.value
              : true,
      ),
    )
    .sort(byPriorityThenDue);

  const groups = STATUS_ORDER.flatMap((status) => {
    const tasks = shown.filter((task) => task.status === status);
    return tasks.length > 0 ? [{ status, tasks }] : [];
  });
  const visible = groups.flatMap((one) => (collapsed.has(one.status) ? [] : one.tasks));

  const href = router.state.location.href;
  const trail = () => ({ label: project.name, href, ids: visible.map((task) => task.id) });
  const nav = useListNav({
    items: visible,
    getId: (task) => task.id,
    subjectOf: (task) => ({
      key: taskKey(task.number),
      label: task.title,
      icon: <Status status={task.status} label="" />,
    }),
    noun: ["task", "tasks"],
    onOpen: (task) => openTask(router, task, trail()),
    onPeek: (task) => setPeekId(task?.id ?? null),
    peekId,
  });
  useTaskKeys({ actions, targets: nav.targets, prefix: "project-tasks", enabled: project.canWork });

  const fields: Array<FilterField> = [
    {
      id: "priority",
      label: "Priority",
      values: priorityOptions
        .filter((option) => option.value !== "none")
        .map((option) => ({ value: option.value, label: option.label, icon: option.icon })),
    },
    {
      id: "assignee",
      label: "Assignee",
      values: [
        ...project.members.map((one) => ({ value: one.id, label: one.name })),
        { value: "nobody", label: "nobody" },
      ],
    },
    {
      id: "due",
      label: "Due",
      values: [
        { value: "late", label: "late" },
        { value: "soon", label: "within two days" },
        { value: "none", label: "not set" },
      ],
    },
  ];
  const menuExtra = (task: ListTask): Array<MenuEntry> => [
    {
      id: "open",
      label: "Open",
      icon: <Glyph name="chevronRight" size={14} />,
      keys: "enter",
      onSelect: () => openTask(router, task, trail()),
    },
    {
      id: "peek",
      label: "Peek",
      icon: <Glyph name="search" size={14} />,
      keys: "space",
      onSelect: () => setPeekId(task.id),
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-[22px] pt-1 pb-2">
        <FilterChips fields={fields} />
      </div>
      {project.canWork && (
        <div className="px-3 pb-1">
          <QuickAdd
            ref={quickAdd}
            projectId={project.id}
            placeholder={`Add a task to ${project.name}…`}
          />
        </div>
      )}
      {shown.length === 0 ? (
        filters.length > 0 ? (
          <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
            No task matches {filters.length === 1 ? "this filter" : "these filters"}.
          </EmptyState>
        ) : (
          <EmptyState>
            {project.canWork
              ? "No tasks yet. Add one above: it is open to anyone on the project until someone takes it."
              : "No tasks here yet."}
          </EmptyState>
        )
      ) : (
        <List label={`Tasks in ${project.name}`} {...nav.listProps} className="pb-28">
          {groups.map((one) => (
            <div key={one.status}>
              <GroupHeader
                icon={<Status status={one.status} label="" />}
                label={statusWords[one.status]}
                count={one.tasks.length}
                collapsed={collapsed.has(one.status)}
                onToggle={() =>
                  setCollapsed((current) => {
                    const next = new Set(current);
                    if (!next.delete(one.status)) {
                      next.add(one.status);
                    }
                    return next;
                  })
                }
                onAdd={
                  project.canWork && !isClosed(one.status)
                    ? () => quickAdd.current?.focus()
                    : undefined
                }
                addLabel="New task"
              />
              {!collapsed.has(one.status) &&
                one.tasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    rowProps={nav.rowProps(task)}
                    actions={actions}
                    targets={() => (nav.selection.has(task.id) ? nav.selected : [task])}
                    menuExtra={menuExtra(task)}
                    meta=""
                  />
                ))}
            </div>
          ))}
        </List>
      )}
      {peekId && (
        <TaskPeek
          taskId={peekId}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openTask(router, { id: peekId }, trail())}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["task", "tasks"]}
        onClear={nav.clearSelection}
        actions={[
          { label: "Status", keys: "s", onClick: () => actions.pickStatus(nav.selected) },
          { label: "Assign", keys: "a", onClick: () => actions.pickAssignee(nav.selected) },
          { label: "Due", keys: "d", onClick: () => actions.pickDue(nav.selected) },
          { label: "Done", keys: "e", onClick: () => actions.setStatus(nav.selected, "done") },
          {
            label: "Won't do",
            keys: "shift+e",
            danger: true,
            onClick: () => actions.setStatus(nav.selected, "wont_do"),
          },
        ]}
      />
      <Dock
        items={[
          { keys: ["j", "k"], label: "move", ids: ["list.next", "list.previous"] },
          { keys: "space", label: "peek", ids: ["list.peek"] },
          ...(project.canWork ? [{ keys: "c", label: "new task", ids: ["project-page.new"] }] : []),
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
    </>
  );
}

// ---- Money ---------------------------------------------------------------------------------------

function ProjectMoney({ projectId }: { projectId: string }) {
  const router = useRouter();
  const invoices = useQuery(orpc.invoice.list.queryOptions({ input: { projectId, limit: 100 } }));
  const list = invoices.data?.invoices ?? [];
  const totals = sumInvoices(list);
  const open = (invoice: InvoiceSummary) =>
    void router.navigate({ href: hrefFor(router, "invoice", invoice) ?? "/finance" });
  const nav = useListNav({
    items: list,
    getId: (invoice) => invoice.id,
    subjectOf: (invoice) => ({
      key: invoiceKey(invoice.number),
      label: `${invoice.company.name} · ${money(invoice.totalMinor, invoice.currency)}`,
    }),
    noun: ["invoice", "invoices"],
    onOpen: open,
    selectable: false,
  });

  if (invoices.isPending) {
    return <ListSkeleton />;
  }
  if (invoices.isError) {
    return (
      <EmptyState next={<Button onClick={() => void invoices.refetch()}>Try again</Button>}>
        Couldn’t load the invoices.
      </EmptyState>
    );
  }
  if (list.length === 0) {
    return <EmptyState>No invoices on this project yet.</EmptyState>;
  }
  return (
    <>
      <div className="flex flex-wrap gap-x-12 gap-y-4 px-[30px] pt-2 pb-5 max-md:px-4">
        <BigFigure value={totals.invoiced || "—"} label="Invoiced" size="md" />
        <BigFigure value={totals.paid || "—"} label="Paid" size="md" />
        <BigFigure
          value={totals.owed || "Nothing"}
          label={totals.late ? "Owed, some of it late" : "Owed"}
          size="md"
          tone={totals.late ? "bad" : undefined}
        />
      </div>
      <List label="Invoices" {...nav.listProps} className="pb-28">
        {list.map((invoice) => (
          <InvoiceRow
            key={invoice.id}
            invoice={invoice}
            rowProps={nav.rowProps(invoice)}
            onOpen={() => open(invoice)}
          />
        ))}
      </List>
    </>
  );
}
