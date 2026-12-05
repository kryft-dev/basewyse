import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { toMinor } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import { LeadStatus, LogTouch, Picker, TextField, TouchList, when } from "#/components/leads.tsx";
import type { LeadPage } from "#/components/leads.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/sales/leads/$leadId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.lead.get.queryOptions({ input: { id: params.leadId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.name ?? "Lead"} · Basewyse` }],
  }),
  component: LeadView,
  errorComponent: () => (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">No such lead</p>
      <p className="mt-1.5 mb-0 text-[15px] text-muted">
        It may be someone else&apos;s.{" "}
        <Link to="/sales" search={{ tab: "leads" }} className="text-ink">
          Back to the leads
        </Link>
      </p>
    </div>
  ),
});

function LeadView() {
  const { leadId } = Route.useParams();
  const page = useQuery(orpc.lead.get.queryOptions({ input: { id: leadId } }));
  if (!page.data) {
    return null;
  }
  const lead = page.data;
  return (
    <>
      <Link
        to="/sales"
        search={{ tab: "leads" }}
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Leads
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-muted">
            {[
              lead.source?.name,
              lead.country,
              lead.owner ? `with ${lead.owner.name}` : "nobody's yet",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
            {lead.name}
          </h1>
        </div>
        <div className="ml-1 self-end pb-1.5">
          <LeadStatus lead={lead} />
        </div>
        <LiveBadge />
      </header>

      {lead.deal && (
        <Link
          to="/pipeline/$dealId"
          params={{ dealId: lead.deal.id }}
          className="glass glass-card flex items-center gap-3 px-6 py-4 text-ink no-underline"
        >
          <Icon name="pipeline" />
          <span className="flex-1 text-[15px] font-semibold">
            Became the deal {lead.deal.title}
          </span>
          <Icon name="chevron" size={16} />
        </Link>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="flex flex-col gap-4">
          <Details lead={lead} />
          <Qualification lead={lead} />
        </div>
        <div className="flex flex-col gap-4">
          {lead.briefs.length > 0 && <Briefs lead={lead} />}
          <section aria-label="Outreach" className="glass glass-card flex flex-col gap-4 p-6">
            <h2 className="m-0 text-[19px] font-bold tracking-[-0.02em]">Outreach log</h2>
            {lead.canLog && lead.status !== "converted" && (
              <LogTouch subject={{ leadId: lead.id }} touches={lead.touches} />
            )}
            <TouchList touches={lead.touches} />
          </section>
        </div>
      </div>
    </>
  );
}

function Details({ lead }: { lead: LeadPage }) {
  const rows: Array<[string, string]> = [
    ["Who to write to", lead.contactName],
    ["Website", lead.website],
    ["Public contact", lead.contact],
    ["Company", lead.company?.name ?? ""],
  ];
  return (
    <section aria-label="Details" className="glass glass-card flex flex-col gap-3 p-6">
      <h2 className="m-0 text-[19px] font-bold tracking-[-0.02em]">Details</h2>
      <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2 text-[15px]">
        {rows.flatMap(([label, value]) =>
          value
            ? [
                <div key={label} className="contents">
                  <dt className="text-muted">{label}</dt>
                  <dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
                </div>,
              ]
            : [],
        )}
      </dl>
      {lead.description && (
        <p className="m-0 text-[15px] whitespace-pre-wrap">{lead.description}</p>
      )}
      {lead.disqualifiedReason && lead.status === "disqualified" && (
        <p className="m-0 text-[15px] text-muted">Set aside: {lead.disqualifiedReason}</p>
      )}
      {lead.canAssign && <AssignLead lead={lead} />}
    </section>
  );
}

function AssignLead({ lead }: { lead: LeadPage }) {
  const queryClient = useQueryClient();
  const people = useQuery(orpc.member.list.queryOptions()).data ?? [];
  return (
    <Picker
      label="Rep"
      value={lead.owner?.id ?? "nobody"}
      onChange={(next) => {
        void client.lead
          .assign({ id: lead.id, ownerId: next === "nobody" ? null : next })
          .then(() => queryClient.invalidateQueries());
      }}
      options={[
        { value: "nobody", label: "Nobody yet" },
        ...people.map((one) => ({ value: one.id, label: one.name })),
      ]}
    />
  );
}

function Qualification({ lead }: { lead: LeadPage }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [reason, setReason] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const open = lead.status === "open";
  return (
    <section aria-label="Qualification" className="glass glass-card flex flex-col gap-3 p-6">
      <h2 className="m-0 text-[19px] font-bold tracking-[-0.02em]">Qualification</h2>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {lead.qualificationChecks.map((check) => {
          const passed = lead.checks[check.key] === true;
          return (
            <li key={check.key}>
              <label
                className={`flex items-start gap-3 rounded-[12px] px-3 py-2.5 ${passed ? "bg-[rgb(var(--bw-good-rgb)/0.1)]" : "bg-[rgb(var(--bw-fg-rgb)/0.04)]"} ${lead.canWork && open ? "cursor-pointer" : ""}`}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 flex-none accent-[var(--bw-ink)]"
                  checked={passed}
                  disabled={!lead.canWork || !open}
                  onChange={(event) => {
                    void client.lead
                      .check({ id: lead.id, checks: { [check.key]: event.target.checked } })
                      .then(() => queryClient.invalidateQueries());
                  }}
                />
                <span className="text-[15px]">{check.label}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {lead.canConvert && (
        <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
          <div className="min-w-[160px] flex-1">
            <TextField label="Deal value, USD (optional)" value={value} onChange={setValue} />
          </div>
          <SubmitButton
            className="btn btn-accent"
            onSubmit={async () => {
              setError(null);
              const minor = toMinor(value, "USD");
              if (minor === null) {
                setError("Write the value as a number.");
                return;
              }
              try {
                const made = await client.lead.convert({ id: lead.id, valueMinor: minor });
                await queryClient.invalidateQueries();
                await navigate({ to: "/pipeline/$dealId", params: { dealId: made.deal.id } });
              } catch {
                setError("Could not make it a deal. Try again.");
              }
            }}
          >
            Make it a deal
          </SubmitButton>
        </div>
      )}
      {lead.canWork && open && (
        <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
          <div className="min-w-[160px] flex-1">
            <TextField label="Set it aside, because…" value={reason} onChange={setReason} />
          </div>
          <SubmitButton
            className="btn btn-glass"
            onSubmit={async () => {
              if (!reason.trim()) {
                setError("Say why it is set aside.");
                return;
              }
              await client.lead.disqualify({ id: lead.id, reason: reason.trim() });
              await queryClient.invalidateQueries();
            }}
          >
            Set aside
          </SubmitButton>
        </div>
      )}
      {lead.canWork && lead.status === "disqualified" && (
        <SubmitButton
          className="btn btn-glass self-start"
          onSubmit={async () => {
            await client.lead.reopen({ id: lead.id });
            await queryClient.invalidateQueries();
          }}
        >
          Take it back
        </SubmitButton>
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
    </section>
  );
}

function Briefs({ lead }: { lead: LeadPage }) {
  const queryClient = useQueryClient();
  return (
    <section aria-label="Lead briefs" className="glass glass-card flex flex-col gap-3 p-6">
      <h2 className="m-0 text-[19px] font-bold tracking-[-0.02em]">Briefs</h2>
      {lead.briefs.map((brief) => (
        <article
          key={brief.id}
          className="flex flex-col gap-2 rounded-[16px] bg-[rgb(var(--bw-hi-rgb)/0.6)] px-4 py-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex-1 text-[15px] font-semibold">{brief.summary}</span>
            {brief.doneAt ? (
              <span className="text-xs font-semibold text-good">Done</span>
            ) : (
              <SubmitButton
                className="btn btn-glass btn-small"
                onSubmit={async () => {
                  await client.brief.done({ id: brief.id });
                  await queryClient.invalidateQueries();
                }}
              >
                <Icon name="check" size={14} />
                Done
              </SubmitButton>
            )}
          </div>
          <span className="text-[13px] text-muted" suppressHydrationWarning>
            {brief.byAgent ? `${brief.byAgent}, for ${brief.writtenBy.name}` : brief.writtenBy.name}{" "}
            · {when(brief.createdAt)}
          </span>
          <div className="max-h-[320px] overflow-y-auto text-[14px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {brief.body}
          </div>
        </article>
      ))}
    </section>
  );
}
