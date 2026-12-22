import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { LiveBadge } from "#/components/app-shell.tsx";
import { ChannelView, ClientMark } from "#/components/chat.tsx";
import { formatDay, formatMoney } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import { invoiceLabel, StatePill } from "#/components/money.tsx";
import { PortalProgress } from "#/components/portal-overview.tsx";
import { StatusPill } from "#/components/project-status.tsx";
import { formatWords, Pill, StageTrack } from "#/components/production.tsx";
import { PortalProjectClientRequests } from "#/components/work/client-requests.tsx";
import { PortalProjectSharing } from "#/components/work/project-sharing.tsx";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";
import { isClosed, statusWords } from "#/lib/tasks.ts";

export const Route = createFileRoute("/portal/projects/$projectId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.portal.project.queryOptions({ input: { id: params.projectId } }),
    ),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.name ?? "Project" }] }),
  component: PortalProject,
  errorComponent: () => (
    <section className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This project is not here</p>
      <p className="mt-1.5 mb-0 text-[15px] text-muted">
        <Link to="/portal/projects" className="font-semibold text-ink">
          Back to your projects
        </Link>
      </p>
    </section>
  ),
});

/** One project in the portal: its status, the conversation with the team, and its invoices. */
function PortalProject() {
  const { projectId } = Route.useParams();
  const { me, membershipId } = Route.useRouteContext();
  const page = useQuery({
    ...orpc.portal.project.queryOptions({ input: { id: projectId } }),
    retry: false,
  });
  if (page.isError) {
    return (
      <Link to="/portal/projects" className="btn btn-glass btn-small w-fit">
        Back to projects
      </Link>
    );
  }
  if (!page.data) {
    return null;
  }
  const project = page.data;

  return (
    <>
      <Link
        to="/portal/projects"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Projects
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            {[project.company.name, project.programme?.name].filter(Boolean).join(" · ")}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em]">
            {project.name}
          </h1>
        </div>
        <div className="self-end pb-1.5">
          <StatusPill status={project.status} />
        </div>
        <LiveBadge />
      </header>

      {(project.next || project.progress) && (
        <section
          className="glass glass-card flex flex-col gap-3 p-5"
          aria-labelledby="project-progress"
        >
          <h2 id="project-progress" className="m-0 text-[17px] font-bold">
            Progress
          </h2>
          {project.progress && <PortalProgress progress={project.progress} />}
          {project.next && (
            <p className="m-0 text-sm text-muted">
              Next · {project.next.title} · {formatDay(project.next.dueOn)}
            </p>
          )}
        </section>
      )}

      {project.clientTeam.length > 0 && (
        <section aria-labelledby="project-team" className="glass glass-card p-5">
          <h2 id="project-team" className="m-0 text-[17px] font-bold">
            Project team
          </h2>
          <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">
            {project.clientTeam.map((name, index) => (
              <li key={`${name}-${index}`}>
                <Pill>{name}</Pill>
              </li>
            ))}
          </ul>
        </section>
      )}

      {project.production && (
        <section aria-label="Where it is" className="glass glass-card flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 mr-auto text-[17px] font-bold">
              {formatWords[project.production.format]} in production
            </h2>
            {project.production.dueOn && <Pill>Due {formatDay(project.production.dueOn)}</Pill>}
          </div>
          <StageTrack stage={project.production.stage} />
        </section>
      )}

      <PortalProjectSharing project={project} />
      <PortalProjectClientRequests requests={project.clientRequests} />

      {project.tasks.length > 0 && (
        <section
          aria-label="What the team is doing"
          className="glass glass-card flex flex-col gap-2 p-5"
        >
          <h2 className="m-0 text-[17px] font-bold">What the team is doing</h2>
          <ul className="m-0 flex list-none flex-col p-0">
            {project.tasks.map((task, index) => (
              <li
                key={task.id}
                className={`flex flex-wrap items-center gap-3 py-2.5 ${index === 0 ? "" : "border-t border-line"}`}
              >
                <span className="text-[13px] text-muted tabular-nums">#{task.number}</span>
                <span
                  className={`flex-1 text-[15px] ${task.status === "done" ? "text-muted line-through" : "font-semibold"}`}
                >
                  {task.title}
                </span>
                {task.dueOn && task.status !== "done" && (
                  <span className="text-[13px] text-muted">due {formatDay(task.dueOn)}</span>
                )}
                <Pill
                  tone={
                    task.status === "done"
                      ? "good"
                      : task.status === "to_do" ||
                          isClosed(task.status) ||
                          task.status === "backlog"
                        ? "plain"
                        : "wait"
                  }
                >
                  {statusWords[task.status]}
                </Pill>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        {project.channelId ? (
          <ChannelView
            key={project.channelId}
            channelId={project.channelId}
            portal={{ me: membershipId }}
            className="h-[min(640px,calc(100dvh-16rem))] min-h-[420px]"
            header={
              <>
                <h2 className="m-0 text-[18px] font-bold tracking-[-0.02em]">Conversation</h2>
                <ClientMark company={project.company} />
              </>
            }
          />
        ) : can(me, "portal.channel") ? (
          <p className="glass glass-card m-0 px-6 py-10 text-center text-[15px] text-muted">
            This project has no conversation yet.
          </p>
        ) : null}

        {can(me, "portal.invoices.view") && (
          <section aria-labelledby="project-invoices" className="glass glass-card self-start p-5">
            <h2 id="project-invoices" className="m-0 mb-3 text-[17px] font-bold">
              Invoices
            </h2>
            {project.invoices.length === 0 ? (
              <p className="m-0 text-[14px] text-muted">None for this project yet.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {project.invoices.map((invoice) => (
                  <li key={invoice.id}>
                    <Link
                      to="/portal/invoices/$invoiceId"
                      params={{ invoiceId: invoice.id }}
                      preload={false}
                      className="-mx-2 flex items-center gap-3 rounded-[16px] px-2 py-2 text-ink no-underline hover:bg-[rgb(255_255_255/0.55)]"
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[14px] font-semibold">{invoiceLabel(invoice)}</span>
                        <span className="text-[13px] text-muted" suppressHydrationWarning>
                          {formatMoney(invoice.totalMinor, invoice.currency)}
                          {invoice.dueOn ? ` · due ${formatDay(invoice.dueOn)}` : ""}
                        </span>
                      </span>
                      <StatePill invoice={invoice} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </>
  );
}
