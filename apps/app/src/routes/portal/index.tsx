import { groupByProgramme } from "#/lib/programmes.ts";
import type { Programme } from "#/lib/programmes.ts";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { LiveBadge } from "#/components/app-shell.tsx";
import { formatDay, formatMoney } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import { formatAmounts, invoiceLabel, StatePill } from "#/components/money.tsx";
import { StatusPill } from "#/components/project-status.tsx";
import { DocumentStatusPill, kindLabel } from "#/components/documents.tsx";
import { PortalClientRequestList } from "#/components/work/client-requests.tsx";
import { orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/portal/")({
  component: PortalHome,
});

/** The portal's front page: the company's projects, what it owes, and its invoices. */
function PortalHome() {
  const { me } = Route.useRouteContext();
  const home = useQuery({ ...orpc.portal.home.queryOptions(), retry: false });
  const maySeeApprovals = can(me, "portal.approvals");
  const approvals = useQuery({
    ...orpc.portal.approvals.list.queryOptions(),
    enabled: maySeeApprovals,
    retry: false,
  });
  const waiting =
    maySeeApprovals && approvals.isSuccess
      ? approvals.data.filter((one) => one.status === "pending")
      : [];
  if (home.isError || !home.data) {
    return null;
  }
  const { company, projects, invoices, owed, channels, clientRequests } = home.data;

  if (!company) {
    return (
      <section className="glass glass-card px-6 py-14 text-center">
        <p className="m-0 text-[17px] font-semibold">Nothing here yet</p>
        <p className="mt-1.5 mb-0 text-[15px] text-muted">
          Your portal is not linked to a company. Ask the team who invited you.
        </p>
      </section>
    );
  }

  return (
    <>
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">{company.name}</span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em]">
            Your projects
          </h1>
        </div>
        <LiveBadge />
      </header>

      {(waiting.length > 0 || clientRequests.length > 0) && (
        <section aria-label="Waiting on you" className="glass glass-card flex flex-col gap-2 p-5">
          <h2 className="m-0 text-[17px] font-bold">Waiting on you</h2>
          {clientRequests.length > 0 && (
            <PortalClientRequestList requests={clientRequests} showProject />
          )}
          {waiting.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {waiting.map((one) => (
                <li key={one.id}>
                  <Link
                    to="/portal/approvals/$approvalId"
                    params={{ approvalId: one.id }}
                    className="-mx-2 flex items-center gap-3 rounded-[18px] px-3 py-2.5 text-ink no-underline hover:bg-[rgb(255_255_255/0.55)]"
                  >
                    <span className="grid size-10 flex-none place-items-center rounded-full bg-accent text-[var(--bw-on-accent)]">
                      <Icon name="check" size={18} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[15px] font-semibold">{one.title}</span>
                      <span className="text-[13px] text-muted">
                        {[one.project?.name, `asked by ${one.requestedBy.name}`]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <Icon name="chevron" size={16} color="var(--bw-muted)" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-label="Projects" className="flex flex-col gap-4">
        {projects.length === 0 ? (
          <div className="glass glass-card px-6 py-10 text-center sm:col-span-2">
            <p className="m-0 text-[17px] font-semibold">No projects yet</p>
            <p className="mt-1.5 mb-0 text-[15px] text-muted">
              Projects for {company.name} show up here once they start.
            </p>
          </div>
        ) : (
          <ProgrammeGroups items={projects} direct="Direct projects">
            {(items) => (
              <div className="grid gap-3 sm:grid-cols-2">
                {items.map((project) => (
                  <Link
                    key={project.id}
                    to="/portal/projects/$projectId"
                    params={{ projectId: project.id }}
                    className="glass glass-card flex flex-col gap-4 p-5 text-ink no-underline transition-transform hover:-translate-y-0.5"
                  >
                    <div className="flex items-start gap-3">
                      <span
                        aria-hidden="true"
                        className="grid size-11 flex-none place-items-center rounded-[16px] bg-white/85 text-base font-semibold shadow-[0_2px_8px_rgb(20_20_22/0.08)]"
                      >
                        {project.name.trim().charAt(0).toUpperCase()}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                        <span className="truncate text-[17px] font-semibold">{project.name}</span>
                        <StatusPill status={project.status} />
                      </span>
                      <Icon name="chevron" size={16} color="var(--bw-muted)" />
                    </div>
                    <div className="flex items-center gap-2 border-t border-line pt-3 text-[14px] text-muted">
                      <Icon name="channels" size={15} />
                      <span className="flex-1">Conversation with the team</span>
                      {project.unreadCount > 0 && (
                        <span
                          className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-accent px-2 text-xs font-bold text-[var(--bw-on-accent)] tabular-nums"
                          aria-label={`${project.unreadCount} unread`}
                        >
                          {project.unreadCount}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </ProgrammeGroups>
        )}
      </section>

      {channels.length > 0 && (
        <section aria-label="Programme chats" className="flex flex-col gap-3">
          <h2 className="m-0 text-[22px] font-bold tracking-[-0.02em]">Programme chats</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {channels.map((channel) => (
              <Link
                key={channel.id}
                to="/portal/channels/$channelId"
                params={{ channelId: channel.id }}
                className="glass glass-card flex items-center gap-3 px-5 py-4 text-ink no-underline"
              >
                <Icon name="channels" size={16} />
                <span className="flex-1 font-semibold">
                  {channel.programme?.name ?? channel.name}
                </span>
                <Icon name="chevron" size={16} color="var(--bw-muted)" />
              </Link>
            ))}
          </div>
        </section>
      )}

      <PortalDocuments />

      <section aria-labelledby="invoices-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 id="invoices-heading" className="m-0 text-[22px] font-bold tracking-[-0.02em]">
            Invoices
          </h2>
          <span className="text-[15px] text-muted" suppressHydrationWarning>
            {owed.length > 0 ? `${formatAmounts(owed, false)} to pay` : "Nothing to pay"}
          </span>
        </div>
        {invoices.length === 0 ? (
          <p className="glass glass-card m-0 px-6 py-10 text-center text-[15px] text-muted">
            Invoices the team sends you show up here.
          </p>
        ) : (
          <ProgrammeGroups items={invoices} direct="Direct invoices">
            {(items) => (
              <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
                {items.map((invoice, index) => (
                  <li key={invoice.id} className={index > 0 ? "border-t border-line" : ""}>
                    <Link
                      to="/portal/invoices/$invoiceId"
                      params={{ invoiceId: invoice.id }}
                      preload={false}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(255_255_255/0.45)] sm:grid-cols-[minmax(0,1fr)_120px_130px_auto]"
                    >
                      <span className="flex min-w-0 flex-col gap-[3px]">
                        <span className="text-[15px] font-semibold">{invoiceLabel(invoice)}</span>
                        <span className="truncate text-[13px] text-muted" suppressHydrationWarning>
                          {invoice.project?.name ?? company.name}
                          {invoice.dueOn ? ` · due ${formatDay(invoice.dueOn)}` : ""}
                        </span>
                      </span>
                      <span
                        className="hidden text-right text-[15px] tabular-nums sm:block"
                        suppressHydrationWarning
                      >
                        {formatMoney(invoice.totalMinor, invoice.currency)}
                      </span>
                      <span
                        className="hidden text-right text-[14px] text-muted tabular-nums sm:block"
                        suppressHydrationWarning
                      >
                        {invoice.dueMinor > 0 && invoice.state !== "void"
                          ? `${formatMoney(invoice.dueMinor, invoice.currency)} owed`
                          : ""}
                      </span>
                      <span className="flex items-center justify-end gap-3">
                        <StatePill invoice={invoice} />
                        <Icon name="chevron" size={16} color="var(--bw-muted)" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </ProgrammeGroups>
        )}
      </section>
    </>
  );
}

/** The company's documents: those waiting on a signature first. */
function PortalDocuments() {
  const list = useQuery({ ...orpc.portal.documents.list.queryOptions(), retry: false });
  const documents = list.data ?? [];
  if (list.isError || documents.length === 0) {
    return null;
  }
  const waiting = documents.filter(
    (one) => one.status === "sent" || one.status === "partly_signed",
  );
  return (
    <section aria-labelledby="documents-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 id="documents-heading" className="m-0 text-[22px] font-bold tracking-[-0.02em]">
          Documents
        </h2>
        <span className="text-[15px] text-muted">
          {waiting.length > 0 ? `${waiting.length} to sign` : "Nothing to sign"}
        </span>
      </div>
      <ProgrammeGroups
        items={[...waiting, ...documents.filter((one) => !waiting.includes(one))]}
        direct="Direct documents"
      >
        {(items) => (
          <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
            {items.map((one, index) => (
              <li key={one.id} className={index > 0 ? "border-t border-line" : ""}>
                <Link
                  to="/portal/documents/$documentId"
                  params={{ documentId: one.id }}
                  className="flex items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(255_255_255/0.45)]"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                    <span className="truncate text-[15px] font-semibold">{one.title}</span>
                    <span className="text-[13px] text-muted">
                      {kindLabel(one.kind)} ·{" "}
                      {one.signers.onPaper
                        ? "Signed on paper"
                        : `${one.signers.signed} of ${one.signers.total} signed`}
                    </span>
                  </span>
                  <DocumentStatusPill status={one.status} />
                  <Icon name="chevron" size={16} color="var(--bw-muted)" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </ProgrammeGroups>
    </section>
  );
}

function ProgrammeGroups<T extends { programme?: Programme | null }>({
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
        <h3 className="m-0 text-sm font-semibold text-muted">{programme?.name ?? direct}</h3>
      )}
      {children(group)}
    </div>
  ));
}
