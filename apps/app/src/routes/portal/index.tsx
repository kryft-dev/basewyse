import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { formatDay, formatMoney } from "#/components/deals.tsx";
import { formatAmounts, invoiceLabel } from "#/components/money.tsx";
import {
  actionButton,
  invoiceIsDue,
  PortalAction,
  PortalHeading,
  PortalNote,
  PortalProjects,
  PortalReviewRow,
  portalRows,
  portalSubheading,
  usePortalReviews,
} from "#/components/portal-overview.tsx";
import type { PortalHomeData } from "#/components/portal-overview.tsx";
import { PortalClientRequestList } from "#/components/work/client-requests.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/portal/")({
  component: PortalHome,
});

function PortalHome() {
  const { me } = Route.useRouteContext();
  const home = useQuery({ ...orpc.portal.home.queryOptions(), retry: false });
  const mayReview = can(me, "portal.approvals");
  const reviews = usePortalReviews(mayReview);
  if (home.isError) {
    return <PortalNote alert>Couldn’t load your portal.</PortalNote>;
  }
  if (!home.data) {
    return null;
  }
  const { company, projects, invoices, owed, clientRequests, signatures, accountLead, reply } =
    home.data;
  if (!company) {
    return <PortalNote>Ask the team who invited you to link your portal to a company.</PortalNote>;
  }

  const waiting =
    mayReview && reviews.isSuccess ? reviews.data.filter((one) => one.status === "pending") : [];
  const due = can(me, "portal.invoices.pay") ? invoices.filter(invoiceIsDue) : [];
  const count = clientRequests.length + waiting.length + due.length + signatures.length;
  const name = me.user.name.trim().split(/\s+/)[0];
  const showProjects = can(me, "portal.projects");
  const showInvoices = can(me, "portal.invoices.view");
  const waitingForReviews = mayReview && reviews.isPending;
  return (
    <>
      <header className="px-1 pt-2">
        <PortalHeading>{name ? `Hi, ${name}` : "Welcome"}</PortalHeading>
        {!waitingForReviews && !reviews.isError && (
          <p className="mt-2 mb-0 text-muted">
            {count === 0
              ? "You’re all caught up."
              : `${count} ${count === 1 ? "item needs" : "items need"} your attention.`}
          </p>
        )}
      </header>
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <section className="flex min-w-0 flex-col gap-3" aria-labelledby="portal-actions">
            <h2 id="portal-actions" className={portalSubheading}>
              Needs you
            </h2>
            {count === 0 && !waitingForReviews && !reviews.isError && (
              <PortalNote>
                New requests, reviews, invoices and signatures will appear here.
              </PortalNote>
            )}
            {mayReview && reviews.isError && (
              <PortalNote alert>Couldn’t load your reviews.</PortalNote>
            )}
            {clientRequests.length > 0 && (
              <div className="glass glass-card px-4 py-1 sm:px-5">
                <PortalClientRequestList requests={clientRequests} showProject />
              </div>
            )}
            {count > clientRequests.length && (
              <ul className={portalRows}>
                {waiting.map((one) => (
                  <PortalReviewRow key={one.id} review={one} />
                ))}
                {due.map((invoice) => (
                  <PortalAction
                    key={invoice.id}
                    title={invoiceLabel(invoice)}
                    detail={[
                      invoice.project?.name,
                      invoice.dueOn && `Due ${formatDay(invoice.dueOn)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    icon="receipt"
                  >
                    <Link
                      to="/portal/invoices/$invoiceId"
                      params={{ invoiceId: invoice.id }}
                      preload={false}
                      className={actionButton}
                    >
                      Pay {formatMoney(invoice.dueMinor, invoice.currency)}
                    </Link>
                  </PortalAction>
                ))}
                {signatures.map((one) => (
                  <PortalAction
                    key={one.id}
                    icon="document"
                    title={one.title}
                    detail={[
                      one.project?.name ?? one.programme?.name,
                      one.expiresOn && `Sign by ${formatDay(one.expiresOn)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    <Link
                      to="/portal/documents/$documentId"
                      params={{ documentId: one.id }}
                      aria-label={`Read and sign ${one.title}`}
                      className={actionButton}
                    >
                      Read and sign
                    </Link>
                  </PortalAction>
                ))}
              </ul>
            )}
          </section>
          {showProjects && (
            <section className="flex min-w-0 flex-col gap-3" aria-labelledby="portal-projects">
              <h2 id="portal-projects" className={portalSubheading}>
                Where things are
              </h2>
              <PortalProjects projects={projects} />
            </section>
          )}
        </div>
        {(showInvoices || accountLead || reply) && (
          <aside aria-label="Account" className="flex min-w-0 flex-col gap-4">
            {showInvoices && <PortalBalance owed={owed} invoices={invoices} />}
            {(accountLead || reply) && <PortalTeam accountLead={accountLead} reply={reply} />}
          </aside>
        )}
      </div>
    </>
  );
}

function PortalBalance({ owed, invoices }: Pick<PortalHomeData, "owed" | "invoices">) {
  const dueDate = invoices
    .filter(invoiceIsDue)
    .flatMap((one) => (one.dueOn ? [one.dueOn] : []))
    .sort()[0];
  const openCount = invoices.filter(invoiceIsDue).length;
  const paidCount = invoices.filter((one) => one.state === "paid").length;
  return (
    <section className="glass glass-card flex flex-col gap-2 p-5" aria-labelledby="portal-balance">
      <h2 id="portal-balance" className="m-0 text-sm font-semibold text-muted">
        What you owe
      </h2>
      <p className="m-0 text-2xl font-bold tracking-tight tabular-nums" suppressHydrationWarning>
        {owed.length > 0 ? formatAmounts(owed, false) : "Nothing to pay"}
      </p>
      {dueDate && (
        <p className="m-0 text-sm text-muted" suppressHydrationWarning>
          Next due {formatDay(dueDate)}
        </p>
      )}
      <Link
        to="/portal/invoices"
        className="mt-1 w-fit rounded-lg text-sm font-medium text-ink underline-offset-4 hover:underline"
      >
        Invoices · {openCount} open · {paidCount} paid
      </Link>
    </section>
  );
}

function PortalTeam({ accountLead, reply }: Pick<PortalHomeData, "accountLead" | "reply">) {
  return (
    <section className="glass glass-card flex flex-col gap-3 p-5" aria-labelledby="portal-team">
      <h2 id="portal-team" className="m-0 text-[17px] font-bold">
        Your team
      </h2>
      {accountLead && (
        <p className="m-0 flex flex-col text-sm">
          <span className="font-semibold">{accountLead}</span>
          <span className="text-xs text-muted">Account lead</span>
        </p>
      )}
      {reply && <PortalReply key={reply.channelId} reply={reply} />}
    </section>
  );
}

function PortalReply({ reply }: { reply: NonNullable<PortalHomeData["reply"]> }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const send = useMutation({
    mutationFn: (message: string) =>
      client.message.send({ channelId: reply.channelId, body: message }),
    onSuccess: async () => {
      setBody("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.portal.home.key() }),
        queryClient.invalidateQueries({
          queryKey: orpc.message.list.key({ input: { channelId: reply.channelId } }),
        }),
      ]);
    },
  });
  return (
    <>
      {reply.latest && (
        <p className="m-0 line-clamp-3 rounded-xl bg-hover px-3 py-2 text-sm text-muted [overflow-wrap:anywhere]">
          {reply.latest.body}
        </p>
      )}
      <Link
        to="/portal/channels/$channelId"
        params={{ channelId: reply.channelId }}
        className="w-fit text-sm font-medium text-ink underline-offset-4 hover:underline"
      >
        View conversation
      </Link>
      <form
        className="flex flex-col items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const message = body.trim();
          if (message && !send.isPending) {
            send.mutate(message);
          }
        }}
      >
        <label htmlFor="portal-reply" className="self-start text-sm font-medium">
          Reply to the team
        </label>
        <textarea
          id="portal-reply"
          className="control !h-auto w-full resize-y rounded-xl py-2"
          rows={3}
          value={body}
          disabled={send.isPending}
          maxLength={4000}
          onChange={(event) => setBody(event.target.value)}
        />
        {send.isError && (
          <p role="alert" className="m-0 self-start text-sm text-bad">
            Couldn’t send your reply. Try again.
          </p>
        )}
        {send.isSuccess && (
          <p role="status" className="m-0 self-start text-sm text-muted">
            Reply sent
          </p>
        )}
        <button type="submit" className={actionButton} disabled={!body.trim() || send.isPending}>
          {send.isPending ? "Sending…" : "Send reply"}
        </button>
      </form>
    </>
  );
}
