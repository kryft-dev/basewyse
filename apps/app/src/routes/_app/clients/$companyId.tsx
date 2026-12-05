import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { StagePill, formatMoney, totalOf } from "#/components/deals.tsx";
import { DocumentStatusPill } from "#/components/documents.tsx";
import { Icon } from "#/components/icons.tsx";
import { StatePill, invoiceLabel } from "#/components/money.tsx";
import { StatusPill } from "#/components/project-status.tsx";
import { orpc } from "#/lib/orpc.ts";
import { can, canAny } from "#/lib/session.ts";

export const Route = createFileRoute("/_app/clients/$companyId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.company.get.queryOptions({ input: { id: params.companyId } }),
    ),
  head: () => ({ meta: [{ title: "Client · Basewyse" }] }),
  component: ClientPage,
});

/** Overdue first, then the rest still owed, then everything else, as the list gave them. */
const rank = (one: { overdue: boolean; dueMinor: number }) =>
  one.overdue ? 0 : one.dueMinor > 0 ? 1 : 2;

const STATUS_ORDER = ["active", "on_hold", "done"] as const;
const STATUS_HEADS = { active: "Active", on_hold: "On hold", done: "Done" } as const;

/**
 * The home for a client: their projects grouped by status, with their money, deals and documents
 * beside them, and every row opening its record. Programmes come when the data model has them.
 */
function ClientPage() {
  const { me } = Route.useRouteContext();
  const { companyId } = Route.useParams();
  const page = useQuery(orpc.company.get.queryOptions({ input: { id: companyId } }));
  const seeInvoices = can(me, "invoice.view.project");
  const seeDocuments = canAny(me, ["document.view.own", "proposal.create"]);
  const invoices = useQuery({
    ...orpc.invoice.list.queryOptions({ input: { companyId, limit: 20 } }),
    enabled: seeInvoices,
  });
  const documents = useQuery({
    ...orpc.document.list.queryOptions({ input: { companyId } }),
    enabled: seeDocuments,
  });

  if (page.isError) {
    return (
      <p className="glass glass-card m-0 px-6 py-10 text-center text-[15px] text-muted">
        We could not load this client. It may have been removed, or it will retry on its own.
      </p>
    );
  }
  if (!page.data) {
    return null;
  }
  const client = page.data;
  const clientInvoices = [...(invoices.data?.invoices ?? [])].sort((a, b) => rank(a) - rank(b));
  const owed = clientInvoices.filter((one) => one.dueMinor > 0);
  const openDeals = client.deals.filter((one) => one.outcome === "open");

  return (
    <>
      <header className="flex flex-wrap items-center gap-4">
        <Link
          to="/clients"
          className="btn btn-glass btn-small btn-round !size-9"
          aria-label="All clients"
        >
          <Icon name="back" size={16} />
        </Link>
        <span
          aria-hidden="true"
          className="grid size-14 flex-none place-items-center rounded-[18px] bg-accent text-[20px] font-bold text-on-accent"
        >
          {client.name.trim().charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <h1 className="m-0 truncate text-[28px] font-bold tracking-[-0.025em]">{client.name}</h1>
          <p className="m-0 mt-1 text-[13px] text-muted">
            Client since{" "}
            {client.createdAt.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
            {" · "}
            {client.projects.length} {client.projects.length === 1 ? "project" : "projects"}
          </p>
        </div>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card title="Projects" count={client.projects.length}>
          {client.projects.length === 0 ? (
            <Empty>No projects for this client yet.</Empty>
          ) : (
            STATUS_ORDER.map((status) => {
              const group = client.projects.filter((one) => one.status === status);
              if (group.length === 0) {
                return null;
              }
              return (
                <div key={status} className="mt-1 first:mt-0">
                  <h3 className="m-0 px-1 pt-2 pb-1 text-[11px] font-semibold tracking-[0.04em] text-muted uppercase">
                    {STATUS_HEADS[status]} · {group.length}
                  </h3>
                  <ul className="m-0 list-none p-0">
                    {group.map((project) => (
                      <Row
                        key={project.id}
                        link={
                          <Link
                            to="/projects/$projectId"
                            params={{ projectId: project.id }}
                            className="row-link"
                          >
                            {project.name}
                          </Link>
                        }
                        meta={`${project.openTaskCount} open · ${project.memberCount} ${project.memberCount === 1 ? "person" : "people"}`}
                        end={<StatusPill status={project.status} />}
                      />
                    ))}
                  </ul>
                </div>
              );
            })
          )}
        </Card>

        <div className="flex flex-col gap-4">
          {seeInvoices && (
            <Card
              title="Money"
              count={owed.length > 0 ? `${owed.length} owed` : undefined}
              more={
                <Link to="/finance" search={{ tab: "invoices" }} className="text-muted">
                  All invoices
                </Link>
              }
            >
              {clientInvoices.length === 0 ? (
                <Empty>No invoices yet.</Empty>
              ) : (
                <ul className="m-0 list-none p-0">
                  {clientInvoices.slice(0, 6).map((invoice) => (
                    <Row
                      key={invoice.id}
                      link={
                        <Link
                          to="/money/$invoiceId"
                          params={{ invoiceId: invoice.id }}
                          className="row-link"
                        >
                          {invoiceLabel(invoice)}
                        </Link>
                      }
                      meta={
                        invoice.dueMinor > 0
                          ? `${formatMoney(invoice.dueMinor, invoice.currency)} owed`
                          : formatMoney(invoice.totalMinor, invoice.currency)
                      }
                      end={<StatePill invoice={invoice} />}
                    />
                  ))}
                </ul>
              )}
            </Card>
          )}

          {client.deals.length > 0 && (
            <Card
              title="Deals"
              count={
                openDeals.length > 0
                  ? `${openDeals.length} open · ${totalOf(openDeals)}`
                  : undefined
              }
            >
              <ul className="m-0 list-none p-0">
                {client.deals.slice(0, 6).map((deal) => (
                  <Row
                    key={deal.id}
                    link={
                      <Link
                        to="/pipeline/$dealId"
                        params={{ dealId: deal.id }}
                        className="row-link"
                      >
                        {deal.title}
                      </Link>
                    }
                    meta={formatMoney(deal.valueMinor, deal.currency, true)}
                    end={<StagePill stage={deal.stage} />}
                  />
                ))}
              </ul>
            </Card>
          )}

          {seeDocuments && (
            <Card title="Documents" count={documents.data?.length}>
              {(documents.data ?? []).length === 0 ? (
                <Empty>No documents yet.</Empty>
              ) : (
                <ul className="m-0 list-none p-0">
                  {(documents.data ?? []).slice(0, 6).map((one) => (
                    <Row
                      key={one.id}
                      link={
                        <Link
                          to="/documents/$documentId"
                          params={{ documentId: one.id }}
                          className="row-link"
                        >
                          {one.title}
                        </Link>
                      }
                      meta={
                        one.signers.total > 0 && !one.signers.onPaper
                          ? `${one.signers.signed} of ${one.signers.total} signed`
                          : undefined
                      }
                      end={<DocumentStatusPill status={one.status} />}
                    />
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function Card({
  title,
  count,
  more,
  children,
}: {
  title: string;
  count?: number | string;
  more?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="glass glass-card px-5 py-4">
      <h2 className="m-0 mb-2 flex items-center gap-2 text-[14px] font-semibold">
        {title}
        {count !== undefined && <span className="font-medium text-muted">{count}</span>}
        {more && <span className="ml-auto text-[13px] font-medium">{more}</span>}
      </h2>
      {children}
    </section>
  );
}

/**
 * A row whose whole area opens its record: the link's own box stretches over the row, so it
 * reads as one link to screen readers and still opens in a new tab.
 */
function Row({ link, meta, end }: { link: ReactNode; meta?: string; end?: ReactNode }) {
  return (
    <li className="relative flex min-h-11 items-center gap-3 border-t border-line py-2 first:border-t-0 hover:[&_.row-link]:underline">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium">{link}</div>
        {meta && <div className="truncate text-[12.5px] text-muted">{meta}</div>}
      </div>
      {end}
    </li>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="m-0 py-3 text-[14px] text-muted">{children}</p>;
}
