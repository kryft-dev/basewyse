import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { formatDay, formatMoney } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import type { IconName } from "#/components/icons.tsx";
import { invoiceLabel, StatePill } from "#/components/money.tsx";
import { stageWords } from "#/components/production.tsx";
import { StatusPill } from "#/components/project-status.tsx";
import { orpc } from "#/lib/orpc.ts";
import type { client } from "#/lib/orpc.ts";
import { groupByProgramme } from "#/lib/programmes.ts";
import type { Programme } from "#/lib/programmes.ts";

export type PortalHomeData = Awaited<ReturnType<typeof client.portal.home>>;
type PortalInvoice = PortalHomeData["invoices"][number];
type PortalReview = Awaited<ReturnType<typeof client.portal.approvals.list>>[number];

export function usePortalReviews(enabled: boolean) {
  return useQuery({ ...orpc.portal.approvals.list.queryOptions(), enabled, retry: false });
}

export function PortalHeading({ children }: { children: ReactNode }) {
  return (
    <h1 className="m-0 text-3xl leading-tight font-bold tracking-tight sm:text-4xl">{children}</h1>
  );
}

export function PortalNote({ children, alert }: { children: ReactNode; alert?: boolean }) {
  return (
    <p
      role={alert ? "alert" : undefined}
      className="glass glass-card m-0 px-5 py-8 text-center text-sm text-muted"
    >
      {children}
    </p>
  );
}

export function ProgrammeGroups<T extends { programme?: Programme | null }>({
  items,
  direct,
  children,
}: {
  items: ReadonlyArray<T>;
  direct: string;
  children: (group: ReadonlyArray<T>) => ReactNode;
}) {
  const groups = groupByProgramme(items);
  return groups.map(({ programme, items: group }) => (
    <div key={programme?.id ?? "direct"} className="flex flex-col gap-2">
      {(programme || groups.length > 1) && (
        <p className="m-0 text-sm font-semibold text-muted">{programme?.name ?? direct}</p>
      )}
      {children(group)}
    </div>
  ));
}

export function PortalAction({
  icon,
  title,
  detail,
  children,
}: {
  icon: IconName;
  title: string;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
      <span className="grid size-9 flex-none place-items-center rounded-xl bg-hover text-ink">
        <Icon name={icon} />
      </span>
      <span className="flex min-w-[9rem] flex-1 flex-col gap-0.5">
        <span className="font-semibold [overflow-wrap:anywhere]">{title}</span>
        {detail && (
          <span className="text-sm text-muted" suppressHydrationWarning>
            {detail}
          </span>
        )}
      </span>
      {children}
    </li>
  );
}

export const actionButton = "btn btn-glass btn-small shrink-0 no-underline";
export const portalRows = "glass glass-card m-0 list-none divide-y divide-line p-0";
export const portalSubheading = "m-0 text-[21px] font-bold tracking-tight";

export function PortalReviewRow({ review }: { review: PortalReview }) {
  const pending = review.status === "pending";
  const status = {
    approved: "Approved",
    rejected: "Changes requested",
    withdrawn: "Withdrawn",
    pending: "Waiting",
  }[review.status];
  return (
    <PortalAction
      title={review.title}
      detail={[review.project?.name, pending ? null : status].filter(Boolean).join(" · ")}
      icon={review.kind === "preview" ? "film" : "check"}
    >
      <Link
        to="/portal/approvals/$approvalId"
        params={{ approvalId: review.id }}
        aria-label={`${pending ? "Review" : "Read review of"} ${review.title}`}
        className={actionButton}
      >
        {pending ? "Review" : "Open review"}
      </Link>
    </PortalAction>
  );
}

export function PortalProjects({ projects }: { projects: PortalHomeData["projects"] }) {
  if (projects.length === 0) {
    return <PortalNote>Projects shared with you will appear here.</PortalNote>;
  }
  return (
    <ProgrammeGroups items={projects} direct="Direct projects">
      {(items) => (
        <ul className="m-0 grid list-none gap-3 p-0 lg:grid-cols-2">
          {items.map((project) => (
            <li key={project.id} className="min-w-0">
              <Link
                to="/portal/projects/$projectId"
                params={{ projectId: project.id }}
                className="glass glass-card flex h-full flex-col gap-3 p-4 text-ink no-underline hover:bg-glass-hover sm:p-5"
              >
                <div className="flex items-start gap-3">
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                    <span className="text-[17px] font-semibold [overflow-wrap:anywhere]">
                      {project.name}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusPill status={project.status} />
                      {project.productionStage && (
                        <span className="text-sm text-muted">
                          {stageWords[project.productionStage]}
                        </span>
                      )}
                    </span>
                  </span>
                  <Icon name="chevron" size={16} color="var(--bw-muted)" />
                </div>
                {project.progress && <PortalProgress progress={project.progress} />}
                {project.next && (
                  <span className="text-sm text-muted" suppressHydrationWarning>
                    Next · {project.next.title} · {formatDay(project.next.dueOn)}
                  </span>
                )}
                {project.waitingCount > 0 && (
                  <span className="text-sm font-medium text-wait-ink">
                    {project.waitingCount}{" "}
                    {project.waitingCount === 1 ? "request needs" : "requests need"} you
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </ProgrammeGroups>
  );
}

export function PortalProgress({
  progress,
}: {
  progress: NonNullable<PortalHomeData["projects"][number]["progress"]>;
}) {
  const { completed, total, kind } = progress;
  const label = `${completed} of ${total} ${total === 1 ? (kind === "tasks" ? "task" : "milestone") : kind} complete`;
  if (total === 0) {
    return null;
  }
  const steps = Math.min(total, 12);
  const complete = Math.floor((completed * steps) / total);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted">{label}</span>
      <span className="flex h-1.5 gap-1" aria-hidden="true">
        {Array.from({ length: steps }, (_, index) => (
          <span
            key={index}
            className={`flex-1 rounded-full ${index < complete ? "bg-good" : index === complete ? "bg-ink" : "bg-line"}`}
          />
        ))}
      </span>
    </div>
  );
}

export function invoiceIsDue(invoice: PortalInvoice) {
  return invoice.dueMinor > 0 && (invoice.state === "sent" || invoice.state === "partly_paid");
}

export function PortalInvoiceRows({ invoices }: { invoices: PortalHomeData["invoices"] }) {
  if (invoices.length === 0) {
    return <PortalNote>Invoices the team sends you will appear here.</PortalNote>;
  }
  return (
    <ProgrammeGroups items={invoices} direct="Direct invoices">
      {(items) => (
        <ul className={portalRows}>
          {items.map((invoice) => (
            <li key={invoice.id}>
              <Link
                to="/portal/invoices/$invoiceId"
                params={{ invoiceId: invoice.id }}
                preload={false}
                className="flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3.5 text-ink no-underline hover:bg-glass-hover sm:px-5"
              >
                <span className="flex min-w-[10rem] flex-1 flex-col gap-0.5">
                  <span className="font-semibold [overflow-wrap:anywhere]">
                    {invoiceLabel(invoice)}
                  </span>
                  <span className="text-sm text-muted" suppressHydrationWarning>
                    {[invoice.project?.name, invoice.dueOn && `Due ${formatDay(invoice.dueOn)}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span
                  className="flex flex-col text-right text-sm tabular-nums"
                  suppressHydrationWarning
                >
                  {formatMoney(invoice.totalMinor, invoice.currency)}
                  {invoiceIsDue(invoice) && (
                    <span className="text-xs text-muted">
                      {formatMoney(invoice.dueMinor, invoice.currency)} owed
                    </span>
                  )}
                </span>
                <StatePill invoice={invoice} />
                <Icon name="chevron" size={16} color="var(--bw-muted)" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </ProgrammeGroups>
  );
}
