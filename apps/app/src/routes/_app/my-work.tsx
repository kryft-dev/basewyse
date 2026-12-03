import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { LiveBadge } from "#/components/app-shell.tsx";
import { Icon } from "#/components/icons.tsx";
import { AddTask, TaskList } from "#/components/tasks.tsx";
import { orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/my-work")({
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.myWork.list.queryOptions()),
  head: () => ({ meta: [{ title: "My work · Basewyse" }] }),
  component: MyWorkPage,
});

/** My work (CONTEXT.md): every open task on me, grouped by project. */
function MyWorkPage() {
  const work = useQuery(orpc.myWork.list.queryOptions());
  const groups = work.data?.groups ?? [];
  const total = groups.reduce((sum, group) => sum + group.tasks.length, 0);

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">My work</h1>
        <span className="glass ml-2 inline-flex h-10 items-center rounded-[20px] px-4 text-sm font-semibold">
          {total} open
        </span>
        <LiveBadge />
      </header>

      <AddTask placeholder="Add a task for yourself" />

      {work.isError ? (
        <TaskList label="My work" tasks={[]} error empty={{ title: "", text: "" }} />
      ) : groups.length === 0 ? (
        <TaskList
          label="My work"
          tasks={[]}
          empty={{
            title: "You are all caught up",
            text: "Tasks on you, from every project, gather here.",
          }}
        />
      ) : (
        groups.map((group) => (
          <section key={group.project?.id ?? "none"} className="flex flex-col gap-2.5">
            <div className="flex items-baseline gap-2 px-2">
              {group.project ? (
                <Link
                  to="/projects/$projectId"
                  params={{ projectId: group.project.id }}
                  className="inline-flex items-center gap-1 rounded-full text-[17px] font-semibold text-ink no-underline hover:underline"
                >
                  {group.project.name}
                  <Icon name="chevron" size={15} />
                </Link>
              ) : (
                <h2 className="m-0 text-[17px] font-semibold">Not on a project</h2>
              )}
              {group.project?.company && (
                <span className="text-sm text-muted">{group.project.company.name}</span>
              )}
              <span className="ml-auto text-sm text-muted tabular-nums">{group.tasks.length}</span>
            </div>
            <TaskList
              label={group.project?.name ?? "Not on a project"}
              tasks={group.tasks}
              showProject={false}
              empty={{ title: "", text: "" }}
            />
          </section>
        ))
      )}
    </>
  );
}
