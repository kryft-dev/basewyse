import { ProgrammeField, useProgrammes } from "./programmes.tsx";
// The pieces every project list shares (the Projects list, a client's page): the status glyph and
// picker, optimistic changes with Undo, the row with its right-click menu and inline rename, the
// peek, and the one line that starts a project.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import type { AnyRouter } from "@tanstack/react-router";
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import type { ReactNode } from "react";

import { count, taskKey } from "#/lib/format.ts";
import { useKeys } from "#/lib/keys/index.ts";
import type { KeyScope, ListRowProps } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { isClosed } from "#/lib/tasks.ts";
import { Button } from "#/ui/button.tsx";
import type { Anchor } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Kbd } from "#/ui/kbd.tsx";
import { PropRow, Row } from "#/ui/list.tsx";
import { contextMenu, openPicker } from "#/ui/menu.tsx";
import type { MenuEntry, PickerOption } from "#/ui/menu.tsx";
import { Peek } from "#/ui/pane.tsx";
import { Avatar, AvatarStack } from "#/ui/people.tsx";
import { Priority, Status } from "#/ui/status.tsx";
import type { StatusKind } from "#/ui/status.tsx";
import { toast } from "#/ui/toast.tsx";

export type ProjectSummary = Awaited<ReturnType<typeof client.project.list>>[number];
export type ProjectPage = Awaited<ReturnType<typeof client.project.get>>;
export type ProjectStatus = ProjectSummary["status"];
export type ProjectType = ProjectSummary["type"];
type ClientPage = Awaited<ReturnType<typeof client.company.get>>;

export const projectTypeWords: Record<ProjectType, string> = {
  general: "General",
  website: "Website",
  mobile: "Mobile app",
  video: "Video",
};
export const PROJECT_TYPES = ["general", "website", "mobile", "video"] as const;

export const projectStatusWords: Record<ProjectStatus, string> = {
  active: "Active",
  on_hold: "On hold",
  done: "Done",
};

/** Active work fills half, on hold waits amber, done is solid. */
const GLYPH: Record<ProjectStatus, StatusKind> = {
  active: "doing",
  on_hold: "waiting",
  done: "done",
};

export function ProjectGlyph({ status }: { status: ProjectStatus }) {
  return <Status status={GLYPH[status]} label={projectStatusWords[status]} />;
}

export const PROJECT_STATUSES: ReadonlyArray<ProjectStatus> = ["active", "on_hold", "done"];

const statusOptions: ReadonlyArray<PickerOption<ProjectStatus>> = PROJECT_STATUSES.map(
  (status) => ({
    value: status,
    label: projectStatusWords[status],
    icon: <Status status={GLYPH[status]} label="" />,
  }),
);

export const projectQuery = (id: string) => orpc.project.get.queryOptions({ input: { id } });

/** Where a project opens. */
export function openProject(router: AnyRouter, project: { id: string }) {
  void router.navigate({ to: "/projects/$projectId", params: { projectId: project.id } });
}

// ---- Caches --------------------------------------------------------------------------------------

type Fields = Partial<Pick<ProjectSummary, "name" | "status">>;

/** Changes projects in every cached list and page at once. Returns how to put them back. */
export function patchProjectCaches(queryClient: QueryClient, patches: ReadonlyMap<string, Fields>) {
  const keys = [orpc.project.key(), orpc.company.get.key()];
  const saved = keys.flatMap((queryKey) => queryClient.getQueriesData({ queryKey }));
  const one = <T extends { id: string }>(item: T): T => {
    const patch = patches.get(item.id);
    return patch ? { ...item, ...patch } : item;
  };
  queryClient.setQueriesData<Array<ProjectSummary>>({ queryKey: orpc.project.list.key() }, (data) =>
    data?.map(one),
  );
  queryClient.setQueriesData<ProjectPage>({ queryKey: orpc.project.get.key() }, (data) =>
    data ? one(data) : data,
  );
  queryClient.setQueriesData<ClientPage>({ queryKey: orpc.company.get.key() }, (data) =>
    data ? { ...data, projects: data.projects.map(one) } : data,
  );
  return () => {
    for (const [key, data] of saved) {
      queryClient.setQueryData(key, data);
    }
  };
}

/** Reads projects and clients again in the background. */
export function refreshProjects(queryClient: QueryClient) {
  for (const queryKey of [orpc.project.key(), orpc.company.key()]) {
    void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}

// ---- Actions -------------------------------------------------------------------------------------

export interface ProjectActions {
  /** Whether the signed-in member may rename it and change its status. */
  mayManage: (project: Pick<ProjectSummary, "myRole">) => boolean;
  setStatus: (projects: ReadonlyArray<ProjectSummary>, status: ProjectStatus) => void;
  rename: (project: ProjectSummary, name: string) => void;
  pickStatus: (projects: ReadonlyArray<ProjectSummary>, anchor?: Anchor) => void;
}

const label = (projects: ReadonlyArray<{ name: string }>) =>
  projects.length === 1 ? (projects[0]?.name ?? "") : count(projects.length, "project");

/** Where a picker opens for these projects: beside the first one's row, or mid-screen. */
function anchorFor(projects: ReadonlyArray<{ id: string }>, anchor?: Anchor): Anchor {
  if (anchor) {
    return anchor;
  }
  const row = projects[0] && document.querySelector(`[data-project-id="${projects[0].id}"]`);
  return row ?? { x: window.innerWidth / 2, y: window.innerHeight / 3 };
}

export function useProjectActions(): ProjectActions {
  const queryClient = useQueryClient();
  const { me } = useRouteContext({ from: "/_app" });
  const mayManage: ProjectActions["mayManage"] = (project) =>
    can(me, "project.manage.all") ||
    (project.myRole === "manager" && can(me, "project.manage.project"));

  const setStatus: ProjectActions["setStatus"] = (projects, status) => {
    const mine = projects.filter((one) => mayManage(one) && one.status !== status);
    if (mine.length === 0) {
      if (projects.some((one) => !mayManage(one))) {
        toast({ message: "Only a project's managers can change its status.", tone: "bad" });
      }
      return;
    }
    const before = new Map(mine.map((one) => [one.id, one.status]));
    const rollback = patchProjectCaches(
      queryClient,
      new Map(mine.map((one) => [one.id, { status }])),
    );
    Promise.all(mine.map((one) => client.project.update({ id: one.id, status }))).then(
      () => {
        refreshProjects(queryClient);
        toast({
          message: `${label(mine)} ${status === "done" ? "done" : `now ${projectStatusWords[status].toLowerCase()}`}`,
          undo: async () => {
            patchProjectCaches(
              queryClient,
              new Map(mine.map((one) => [one.id, { status: before.get(one.id) ?? one.status }])),
            );
            await Promise.all(
              mine.map((one) =>
                client.project.update({ id: one.id, status: before.get(one.id) ?? one.status }),
              ),
            );
            refreshProjects(queryClient);
          },
        });
      },
      () => {
        rollback();
        refreshProjects(queryClient);
        toast({ message: `Couldn't change ${label(mine)}. It's back as it was.`, tone: "bad" });
      },
    );
  };

  const rename: ProjectActions["rename"] = (project, name) => {
    const next = name.trim();
    if (!next || next === project.name || !mayManage(project)) {
      return;
    }
    const rollback = patchProjectCaches(queryClient, new Map([[project.id, { name: next }]]));
    client.project.update({ id: project.id, name: next }).then(
      () => {
        refreshProjects(queryClient);
        toast({
          message: `Renamed to ${next}`,
          undo: async () => {
            patchProjectCaches(queryClient, new Map([[project.id, { name: project.name }]]));
            await client.project.update({ id: project.id, name: project.name });
            refreshProjects(queryClient);
          },
        });
      },
      () => {
        rollback();
        toast({ message: `Couldn't rename ${project.name}.`, tone: "bad" });
      },
    );
  };

  const pickStatus: ProjectActions["pickStatus"] = (projects, anchor) => {
    const first = projects[0];
    if (!first) {
      return;
    }
    openPicker({
      anchor: anchorFor(projects, anchor),
      title: "Project status",
      options: statusOptions,
      value: projects.every((one) => one.status === first.status) ? first.status : null,
      onSelect: (status) => setStatus(projects, status),
    });
  };

  return { mayManage, setStatus, rename, pickStatus };
}

/** The right-click menu for projects, with extra entries (Open, Peek) on top. */
export function projectMenu(
  actions: ProjectActions,
  projects: ReadonlyArray<ProjectSummary>,
  {
    extra = [],
    onRename,
  }: { extra?: ReadonlyArray<MenuEntry>; onRename?: (project: ProjectSummary) => void } = {},
): Array<MenuEntry> {
  const manage = projects.some((one) => actions.mayManage(one));
  const single = projects.length === 1 ? projects[0] : undefined;
  return [
    { kind: "label", id: "label", label: label(projects) },
    ...extra,
    ...(extra.length > 0 ? [{ kind: "separator" as const, id: "sep-0" }] : []),
    {
      id: "status",
      label: "Change status…",
      icon: <ProjectGlyph status={projects[0]?.status ?? "active"} />,
      keys: "s",
      disabled: !manage,
      onSelect: () => actions.pickStatus(projects),
    },
    {
      id: "rename",
      label: "Rename",
      icon: <Glyph name="compose" size={14} />,
      keys: "r",
      disabled: !single || !actions.mayManage(single) || !onRename,
      onSelect: () => single && onRename?.(single),
    },
    { kind: "separator", id: "sep-1" },
    {
      id: "hold",
      label: "Put on hold",
      icon: <ProjectGlyph status="on_hold" />,
      disabled: !manage,
      onSelect: () => actions.setStatus(projects, "on_hold"),
    },
    {
      id: "done",
      label: "Mark done",
      icon: <ProjectGlyph status="done" />,
      keys: "e",
      disabled: !manage,
      onSelect: () => actions.setStatus(projects, "done"),
    },
  ];
}

/** S, E and R for whatever `targets()` gives: the focused row or the selection. */
export function useProjectKeys({
  actions,
  targets,
  onRename,
  scope = "list",
  prefix = "project",
  enabled = true,
}: {
  actions: ProjectActions;
  targets: () => ReadonlyArray<ProjectSummary>;
  onRename?: (project: ProjectSummary) => void;
  scope?: KeyScope;
  prefix?: string;
  enabled?: boolean;
}) {
  const on = enabled && targets().some((one) => actions.mayManage(one));
  useKeys([
    {
      id: `${prefix}.status`,
      keys: "s",
      title: "Change project status…",
      group: "Project",
      scope,
      subject: true,
      icon: <ProjectGlyph status="active" />,
      enabled: on,
      run: () => actions.pickStatus(targets()),
    },
    {
      id: `${prefix}.done`,
      keys: "e",
      title: "Mark project done",
      group: "Project",
      scope,
      subject: true,
      icon: <ProjectGlyph status="done" />,
      enabled: on,
      run: () => actions.setStatus(targets(), "done"),
    },
    {
      id: `${prefix}.hold`,
      title: "Put project on hold",
      group: "Project",
      scope,
      subject: true,
      icon: <ProjectGlyph status="on_hold" />,
      enabled: on,
      run: () => actions.setStatus(targets(), "on_hold"),
    },
    {
      id: `${prefix}.rename`,
      keys: "r",
      title: "Rename project",
      group: "Project",
      scope,
      subject: true,
      icon: <Glyph name="compose" size={14} />,
      enabled: on && Boolean(onRename) && targets().length === 1,
      run: () => {
        const one = targets()[0];
        if (one) {
          onRename?.(one);
        }
      },
    },
  ]);
}

// ---- Rows ----------------------------------------------------------------------------------------

/** A title that is a field while renaming: Enter saves, Esc puts it back. */
export function RenameField({
  value,
  onDone,
  label: aria = "Name",
}: {
  value: string;
  /** The new name, or null when cancelled. */
  onDone: (name: string | null) => void;
  label?: string;
}) {
  const [draft, setDraft] = useState(value);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (!done.current) {
      done.current = true;
      onDone(name);
    }
  };
  return (
    <input
      autoFocus
      value={draft}
      aria-label={aria}
      maxLength={120}
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => finish(draft)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          finish(draft);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(null);
        }
      }}
      className="w-full min-w-[160px] rounded-[8px] border-0 bg-glass-strong px-1.5 py-1 font-[inherit] text-[length:inherit] text-ink shadow-[var(--shadow-lift)] outline-none"
    />
  );
}

/** One project row: status, name, client, open tasks, people. */
export function ProjectRow({
  project,
  rowProps,
  actions,
  targets,
  menuExtra,
  showClient = true,
  details,
  renaming,
  onRename,
  onRenamed,
}: {
  project: ProjectSummary;
  rowProps: ListRowProps;
  actions: ProjectActions;
  targets: () => ReadonlyArray<ProjectSummary>;
  menuExtra: ReadonlyArray<MenuEntry>;
  showClient?: boolean;
  details?: Pick<React.ComponentProps<typeof Row>, "sub" | "meta" | "due" | "tail">;
  renaming?: boolean;
  onRename: (project: ProjectSummary) => void;
  onRenamed: () => void;
}) {
  return (
    <Row
      {...rowProps}
      data-project-id={project.id}
      onContextMenu={contextMenu(() =>
        projectMenu(actions, targets(), { extra: menuExtra, onRename }),
      )}
      lead={<ProjectGlyph status={project.status} />}
      title={
        renaming ? (
          <RenameField
            value={project.name}
            label="Project name"
            onDone={(name) => {
              onRenamed();
              if (name !== null) {
                actions.rename(project, name);
              }
            }}
          />
        ) : (
          project.name
        )
      }
      onRename={actions.mayManage(project) ? () => onRename(project) : undefined}
      sub={
        project.status === "on_hold"
          ? `On hold · ${projectTypeWords[project.type]}`
          : projectTypeWords[project.type]
      }
      meta={showClient ? (project.company?.name ?? "Internal") : undefined}
      due={{
        label: project.openTaskCount > 0 ? `${project.openTaskCount} open` : "",
        tone: "plain",
      }}
      dim={project.status === "done"}
      tail={
        <span
          className="inline-flex w-[52px] items-center justify-end gap-1 text-sm text-muted tabular-nums"
          title={`${count(project.memberCount, "person", "people")} on it`}
        >
          {project.memberCount}
          <Glyph name="people" size={13} />
        </span>
      }
      {...details}
    />
  );
}

/** Rows of faint bars while a project page's body loads for the first time. */
export function ProjectSkeleton() {
  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-4 px-8 py-10" aria-busy="true">
      <div className="h-3 w-40 rounded-full bg-hover" />
      <div className="h-7 w-2/3 rounded-[10px] bg-tint" />
      <div className="h-4 w-full rounded-[8px] bg-hover" />
      <div className="h-4 w-4/5 rounded-[8px] bg-hover" />
    </div>
  );
}

/** Space on a project row: the project in a solid glass sheet over the list. */
export function ProjectPeek({
  projectId,
  onClose,
  onExpand,
  actions,
}: {
  projectId: string;
  onClose: () => void;
  onExpand: () => void;
  actions: ProjectActions;
}) {
  const project = useQuery(projectQuery(projectId)).data;
  const open = (project?.tasks ?? []).filter((task) => !isClosed(task.status));
  const done = (project?.tasks ?? []).filter((task) => task.status === "done").length;
  const total = (project?.tasks ?? []).filter((task) => task.status !== "wont_do").length;
  const manage = project ? actions.mayManage(project) : false;
  return (
    <Peek
      title="Project"
      onClose={onClose}
      onExpand={onExpand}
      actions={
        project &&
        manage && (
          <>
            <Button
              keys="s"
              onClick={(event) => actions.pickStatus([project], event.currentTarget)}
            >
              <ProjectGlyph status={project.status} /> {projectStatusWords[project.status]}
            </Button>
            {project.status !== "done" && (
              <Button icon="check" keys="e" onClick={() => actions.setStatus([project], "done")}>
                Mark done
              </Button>
            )}
          </>
        )
      }
    >
      {project ? (
        <>
          <p className="m-0 text-sm text-muted">{project.company?.name ?? "Internal project"}</p>
          <h3 className="mt-1 mb-3 text-lg leading-[1.3] font-semibold tracking-[-0.015em]">
            {project.name}
          </h3>
          {total > 0 && (
            <p className="mt-0 mb-4 flex items-center gap-2.5 text-sm text-muted">
              <Progress done={done} total={total} />
              {done} of {total} tasks done
            </p>
          )}
          <div className="mb-4">
            <PropRow label="Status">
              <ProjectGlyph status={project.status} /> {projectStatusWords[project.status]}
            </PropRow>
            <PropRow label="Lead" empty="No lead">
              {leadOf(project) && <Person name={leadOf(project)?.name ?? ""} />}
            </PropRow>
            <PropRow label="Team" empty="Nobody yet">
              {project.members.length > 0 && (
                <AvatarStack names={project.members.map((one) => one.name)} max={5} />
              )}
            </PropRow>
          </div>
          <h4 className="m-0 mb-1 text-sm font-semibold">
            Open tasks <span className="font-normal text-faint">{open.length}</span>
          </h4>
          {open.length === 0 ? (
            <p className="m-0 text-sm text-muted">Nothing open.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {open.slice(0, 8).map((task) => (
                <li key={task.id} className="flex h-8 items-center gap-2 text-sm">
                  <Priority priority={task.priority} label="" />
                  <span className="w-11 font-mono text-xs text-faint">{taskKey(task.number)}</span>
                  <Status status={task.status} label="" />
                  <span className="truncate">{task.title}</span>
                </li>
              ))}
              {open.length > 8 && (
                <li className="pt-1 text-sm text-faint">and {open.length - 8} more</li>
              )}
            </ul>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-3 pt-2" aria-busy="true">
          <span className="h-5 w-3/4 rounded-[8px] bg-tint" />
          <span className="h-3 w-full rounded-full bg-hover" />
        </div>
      )}
    </Peek>
  );
}

export const leadOf = (project: Pick<ProjectPage, "leadId" | "members">) =>
  project.members.find((one) => one.id === project.leadId);

export function Person({ name, hint }: { name: string; hint?: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar name={name} size="sm" title={false} />
      <span className="truncate">{name}</span>
      {hint && <span className="text-sm text-faint">{hint}</span>}
    </span>
  );
}

/** A thin bar: how much of the work is done. */
export function Progress({
  done,
  total,
  width = "w-16",
}: {
  done: number;
  total: number;
  width?: string;
}) {
  return (
    <span
      className={`inline-block h-1 ${width} flex-none overflow-hidden rounded-full bg-tint`}
      role="progressbar"
      aria-valuenow={done}
      aria-valuemax={total}
      aria-label="Tasks done"
    >
      <span
        className="block h-full rounded-full bg-ink transition-[width]"
        style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
      />
    </span>
  );
}

// ---- Starting a project --------------------------------------------------------------------------

export interface NewProjectHandle {
  focus: () => void;
}

const INTERNAL = "internal";

/**
 * One line that starts a project: its name, and who it is for (a client, or internal). Enter
 * starts it and keeps the line open; Esc leaves it. `C` (the page's key) focuses it.
 */
export const NewProjectLine = forwardRef<
  NewProjectHandle,
  {
    /** Fixes the client: a client page starts projects for its client only. */
    companyId?: string;
    placeholder?: string;
    className?: string;
  }
>(function NewProjectLine({ companyId, placeholder = "Start a project…", className }, ref) {
  const queryClient = useQueryClient();
  const { me } = useRouteContext({ from: "/_app" });
  const input = useRef<HTMLInputElement>(null);
  const forButton = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(0);
  const [chosen, setChosen] = useState<string>(companyId ?? INTERNAL);
  const [programmeId, setProgrammeId] = useState<string | null>(null);
  const [type, setType] = useState<ProjectType>("general");
  const programmes = useProgrammes(chosen === INTERNAL ? null : chosen);
  const companies = useQuery({
    ...orpc.company.list.queryOptions(),
    enabled: !companyId && can(me, "company.view.all"),
  });
  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }), []);

  const company = companies.data?.find((one) => one.id === chosen);
  const pickFor = () => {
    if (!forButton.current) {
      return;
    }
    openPicker({
      anchor: forButton.current,
      title: "For",
      numbered: false,
      value: chosen,
      options: [
        { value: INTERNAL, label: "Internal", icon: <Glyph name="project" size={14} /> },
        ...(companies.data ?? []).map((one) => ({
          value: one.id,
          label: one.name,
          icon: <Glyph name="client" size={14} />,
          group: "Clients",
        })),
      ],
      onSelect: (value) => {
        setChosen(value);
        setProgrammeId(null);
        requestAnimationFrame(() => input.current?.focus());
      },
    });
  };

  const add = () => {
    const name = text.trim();
    if (!name) {
      return;
    }
    setText("");
    setPending((n) => n + 1);
    client.project
      .create({ name, companyId: chosen === INTERNAL ? null : chosen, programmeId, type })
      .then(
        () => {
          refreshProjects(queryClient);
          toast(`Started ${name}`);
        },
        () => {
          setText((current) => current || name);
          toast({ message: `Couldn't start “${name}”. It's back in the box.`, tone: "bad" });
        },
      )
      .finally(() => setPending((n) => n - 1));
  };

  return (
    <div
      className={`group flex h-10 items-center gap-2.5 rounded-[12px] px-3 text-base text-muted transition-colors focus-within:bg-glass-strong focus-within:shadow-[var(--shadow-lift)] hover:bg-glass-hover ${className ?? ""}`}
    >
      <Glyph name="plus" size={14} className={pending > 0 ? "animate-pulse" : undefined} />
      <input
        ref={input}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            add();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setText("");
            input.current?.blur();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={120}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-ink outline-none placeholder:text-faint"
      />
      {!companyId && (
        <button
          ref={forButton}
          type="button"
          onClick={pickFor}
          className="inline-flex h-7 max-w-[45%] cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2.5 font-[inherit] text-sm text-muted shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover hover:text-ink"
          aria-label={`For: ${company?.name ?? "Internal"}. Change`}
        >
          <Glyph name={company ? "client" : "project"} size={13} />
          <span className="truncate">{company?.name ?? "Internal"}</span>
        </button>
      )}
      <ProgrammeField
        programmes={programmes.data?.programmes ?? []}
        value={programmeId}
        onChange={setProgrammeId}
        className="flex min-w-0 max-w-[40%] items-center gap-2 text-xs text-muted [&_select]:h-7 [&_select]:w-auto [&_select]:min-w-0 [&_select]:px-2"
      />
      <select
        aria-label="Project type"
        value={type}
        onChange={(event) => {
          const value = PROJECT_TYPES.find((one) => one === event.currentTarget.value);
          if (value) {
            setType(value);
          }
        }}
        className="bw-input h-7 w-auto min-w-0 px-2 text-sm"
      >
        {PROJECT_TYPES.map((value) => (
          <option key={value} value={value}>
            {projectTypeWords[value]}
          </option>
        ))}
      </select>
      {text.trim() && (
        <span className="flex flex-none items-center gap-1 text-xs text-faint max-md:hidden">
          <Kbd>↵</Kbd> start
        </span>
      )}
    </div>
  );
});
