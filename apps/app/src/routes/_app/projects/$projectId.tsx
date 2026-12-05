import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { LiveBadge } from "#/components/app-shell.tsx";
import { ChannelView, ClientMark } from "#/components/chat.tsx";
import { Icon } from "#/components/icons.tsx";
import { StatusPill, statusWords } from "#/components/project-status.tsx";
import { AddTask, TaskList } from "#/components/tasks.tsx";
import { ClientLink } from "#/components/client-link.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { isClosed } from "#/lib/tasks.ts";

export const Route = createFileRoute("/_app/projects/$projectId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.project.get.queryOptions({ input: { id: params.projectId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.name ?? "Project"} · Basewyse` }],
  }),
  component: ProjectPage,
  errorComponent: ProjectMissing,
});

const roleWords = { manager: "Manager", contributor: "Contributor", viewer: "Viewer" } as const;

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : (parts[0]?.[1] ?? ""))
  ).toUpperCase();
}

function ProjectPage() {
  const { projectId } = Route.useParams();
  const queryClient = useQueryClient();
  const page = useQuery(orpc.project.get.queryOptions({ input: { id: projectId } }));
  const setStatus = useMutation({
    mutationFn: (status: keyof typeof statusWords) =>
      client.project.update({ id: projectId, status }),
    onSettled: () => queryClient.invalidateQueries(),
  });

  if (!page.data) {
    return null;
  }
  const project = page.data;
  const open = project.tasks.filter((task) => !isClosed(task.status));
  const done = project.tasks.filter((task) => isClosed(task.status));

  return (
    <>
      <Link
        to="/projects"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Projects
      </Link>

      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            {project.company ? <ClientLink company={project.company} /> : "Internal project"}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
            {project.name}
          </h1>
        </div>
        <div className="ml-1 self-end pb-1.5">
          {project.canManage ? (
            <Menu>
              <MenuTrigger
                className="cursor-pointer rounded-full border-0 bg-transparent p-0"
                aria-label={`Status: ${statusWords[project.status]}. Change it`}
              >
                <StatusPill status={project.status} />
              </MenuTrigger>
              <MenuContent
                side="bottom"
                align="start"
                sideOffset={8}
                className="glass glass-card z-20 min-w-[180px] !bg-[var(--bw-glass-solid)] p-1.5"
              >
                <MenuRadioGroup
                  value={project.status}
                  onValueChange={(value) => setStatus.mutate(value)}
                >
                  {(["active", "on_hold", "done"] as const).map((status) => (
                    <MenuRadioItem closeOnSelect key={status} value={status} className="menu-item">
                      {statusWords[status]}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          ) : (
            <StatusPill status={project.status} />
          )}
        </div>
        <LiveBadge />
      </header>

      <People
        projectId={projectId}
        members={project.members}
        canManage={project.canManage}
        myRole={project.myRole}
      />

      <ProjectChannels
        projectName={project.name}
        company={project.company}
        channels={project.channels}
      />

      {project.canWork && (
        <AddTask
          placeholder={`Add a task to ${project.name}`}
          input={{ projectId, assigneeIds: [] }}
          hint={<span className="hidden text-[13px] text-muted sm:inline">Open to anyone</span>}
        />
      )}

      <TaskList
        label="Open tasks"
        tasks={open}
        showProject={false}
        canWork={project.canWork}
        people={project.members}
        empty={{
          title: "No open tasks",
          text: project.canWork
            ? "Add one above. It is open to anyone on the project until someone claims it."
            : "Nothing is waiting here.",
        }}
      />

      {done.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h2 className="m-0 px-2 text-[17px] font-semibold">Closed · {done.length}</h2>
          <TaskList
            label="Closed tasks"
            tasks={done}
            showProject={false}
            canWork={false}
            empty={{ title: "", text: "" }}
          />
        </section>
      )}
    </>
  );
}

/** Who is on the project, as rounded chips, and for its managers a way to add people. */
function People({
  projectId,
  members,
  canManage,
  myRole,
}: {
  projectId: string;
  members: ReadonlyArray<{ id: string; name: string; role: keyof typeof roleWords }>;
  canManage: boolean;
  myRole: keyof typeof roleWords | null;
}) {
  const queryClient = useQueryClient();
  const everyone = useQuery({ ...orpc.member.list.queryOptions(), enabled: canManage });
  const add = useMutation({
    mutationFn: (membershipId: string) =>
      client.project.addMember({ projectId, membershipId, role: "contributor" }),
    onSettled: () => queryClient.invalidateQueries(),
  });
  const onIt = new Set(members.map((one) => one.id));
  const others = (everyone.data ?? []).filter((one) => !onIt.has(one.id));

  return (
    <section aria-label="People on this project" className="flex flex-wrap items-center gap-2">
      {members.map((member) => (
        <span
          key={member.id}
          className="glass inline-flex h-10 items-center gap-2 rounded-full py-1 pr-3.5 pl-1"
        >
          <span className="grid size-8 place-items-center rounded-full bg-ink text-[11px] font-semibold text-on-ink">
            {initials(member.name)}
          </span>
          <span className="text-sm font-semibold">{member.name}</span>
          <span className="text-[13px] text-muted">{roleWords[member.role]}</span>
        </span>
      ))}
      {canManage && others.length > 0 && (
        <Menu>
          <MenuTrigger className="btn btn-glass btn-small">
            <Icon name="plus" size={15} />
            Add people
          </MenuTrigger>
          <MenuContent
            side="bottom"
            align="start"
            sideOffset={8}
            collisionPadding={16}
            className="glass glass-card z-20 max-h-[320px] min-w-[220px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
          >
            <MenuGroup>
              <MenuGroupLabel className="px-3 pt-2 pb-1.5 text-[13px] font-semibold text-muted">
                Add as contributor
              </MenuGroupLabel>
              {others.map((person) => (
                <MenuItem
                  key={person.id}
                  value={person.id}
                  className="menu-item"
                  onSelect={() => add.mutate(person.id)}
                >
                  <Icon name="person" size={16} />
                  {person.name}
                </MenuItem>
              ))}
            </MenuGroup>
          </MenuContent>
        </Menu>
      )}
      {!canManage && myRole === "viewer" && (
        <span className="text-[13px] text-muted">You can look, but not change tasks here.</span>
      )}
    </section>
  );
}

/**
 * The project's conversation: its client channel right on the page, marked so nobody forgets who
 * will read it, and a way into the internal channel. An internal project has only the internal one.
 */
function ProjectChannels({
  projectName,
  company,
  channels,
}: {
  projectName: string;
  company: { id: string; name: string } | null;
  channels: ReadonlyArray<{ id: string; kind: "project" | "client" }>;
}) {
  const internal = channels.find((one) => one.kind === "project");
  const withClient = channels.find((one) => one.kind === "client");
  const internalLink = internal && (
    <Link
      to="/channels/$channelId"
      params={{ channelId: internal.id }}
      className="btn btn-glass btn-small ml-auto text-ink no-underline"
    >
      <Icon name="channels" size={15} />
      Internal channel
    </Link>
  );
  if (!withClient) {
    return internal ? <div className="flex">{internalLink}</div> : null;
  }
  return (
    <ChannelView
      channelId={withClient.id}
      className="h-[460px]"
      header={
        <>
          <h2 className="m-0 truncate text-[17px] font-semibold">Client channel</h2>
          <ClientMark company={company} />
          <span className="sr-only">for {projectName}</span>
          {internalLink}
        </>
      }
    />
  );
}

function ProjectMissing() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This project is not here</p>
      <p className="mt-1.5 mb-4 text-[15px] text-muted">
        It may be in another workspace, or you are not on it.
      </p>
      <Link to="/projects" className="btn btn-glass btn-small text-ink no-underline">
        All projects
      </Link>
    </div>
  );
}
