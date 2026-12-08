// The forecast (docs/adr/0017-sales-and-outreach.md): the year's figures in the reporting
// currency. The weighted pipeline as the big figure, then open, won and lost; revenue against
// target with the forecast; and tables for the funnel, sources, outreach per rep, proposals and
// contracts, and why deals were won and lost. A rep sees their own; the Sales lead everyone's.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { z } from "zod";

import { amount, messageOf, TableSkeleton } from "#/components/finance/common.tsx";
import { SalesThread, StageGlyph } from "#/components/sales/deals.tsx";
import { DOCUMENT_STATUS_LABELS, TEMPLATE_KIND_LABELS } from "@basewyse/db/documents";
import type { DocumentStatus } from "@basewyse/db/documents";
import { count } from "#/lib/format.ts";
import { useKeys } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import type { client } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { BigFigure, EmptyState } from "#/ui/content.tsx";
import { PageHeader } from "#/ui/pane.tsx";
import { Avatar } from "#/ui/people.tsx";

type Overview = Awaited<ReturnType<typeof client.sales.overview>>;

const thisYear = () => new Date().getFullYear();

export const Route = createFileRoute("/_app/sales/forecast")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ year: z.number().int().min(2000).max(2200).optional() }),
  loaderDeps: ({ search }) => ({ year: search.year }),
  loader: ({ context, deps }) =>
    context.queryClient.prefetchQuery(
      orpc.sales.overview.queryOptions({ input: { year: deps.year } }),
    ),
  head: () => ({ meta: [{ title: "Forecast · Basewyse" }] }),
  component: ForecastPage,
});

const percent = (share: number | null) => (share === null ? "–" : `${Math.round(share * 100)}%`);

function ForecastPage() {
  const navigate = useNavigate({ from: "/sales/forecast" });
  const search = Route.useSearch();
  const year = search.year ?? thisYear();
  const data = useQuery(orpc.sales.overview.queryOptions({ input: { year: search.year } }));
  const years = [thisYear(), thisYear() - 1, thisYear() - 2];
  const setYear = (next: number) =>
    void navigate({ search: { year: next === thisYear() ? undefined : next } });
  useKeys(
    years.map((value, index) => ({
      id: `forecast.year-${index}`,
      keys: `alt+${index + 1}`,
      title: `Forecast: ${value}`,
      group: "View",
      run: () => setYear(value),
    })),
  );

  return (
    <>
      <PageHeader
        thread={<SalesThread page="forecast" />}
        views={
          <Capsules
            label="Year"
            value={String(year)}
            onChange={(value) => setYear(Number(value))}
            items={years.map((value) => ({ value: String(value), label: String(value) }))}
          />
        }
      />
      <div className="h-full min-h-0 overflow-auto">
        {data.isPending ? (
          <TableSkeleton rows={10} figure />
        ) : data.isError ? (
          <EmptyState next={<Button onClick={() => void data.refetch()}>Try again</Button>}>
            Couldn’t work out the figures. {messageOf(data.error, "")}
          </EmptyState>
        ) : (
          <Figures o={data.data} />
        )}
      </div>
    </>
  );
}

function Figures({ o }: { o: Overview }) {
  const c = o.currency;
  const money = (minor: number) => amount(minor, c, { whole: true });
  return (
    <div className="@container pb-28">
      <section className="px-[22px] pt-5 pb-4" aria-label="Pipeline">
        <BigFigure
          value={money(o.open.weightedMinor)}
          label={`weighted pipeline${o.all ? "" : ", yours"} · ${count(o.open.count, "open deal")}`}
        />
        <dl className="m-0 mt-5 flex flex-wrap gap-x-10 gap-y-3">
          <Fig
            label="Open"
            value={money(o.open.valueMinor)}
            note={o.open.overdue > 0 ? `${o.open.overdue} past their close date` : undefined}
            bad={o.open.overdue > 0}
          />
          <Fig
            label={`Won in ${o.year}`}
            value={money(o.closed.wonValueMinor)}
            note={count(o.closed.won, "deal")}
          />
          <Fig label={`Lost in ${o.year}`} value={String(o.closed.lost)} note="deals" />
          <Fig label="Win rate" value={percent(o.closed.winRate)} />
        </dl>
        {o.missingRates.length > 0 && (
          <p className="m-0 mt-3 text-sm text-bad">
            Deals in {o.missingRates.join(", ")} count as nothing: set their exchange rates in the
            ledger.
          </p>
        )}
      </section>

      {o.target && <Target target={o.target} money={money} />}

      <Table
        label="Funnel"
        cols="[--cols:minmax(0,1fr)_minmax(64px,auto)_minmax(110px,auto)_minmax(72px,auto)_minmax(88px,auto)] @max-[640px]:[--cols:minmax(0,1fr)_auto_auto]"
        head={["Stage", "Now", "Value", "Reached", "Went on"]}
        narrowHidden={[3, 4]}
        rows={o.funnel.map((one) => ({
          key: one.stage.id,
          cells: [
            <span key="s" className="inline-flex min-w-0 items-center gap-2.5">
              <StageGlyph stage={one.stage} label="" />
              <span className="truncate">{one.stage.name}</span>
              {one.stage.kind === "open" && (
                <span className="text-sm text-faint">{one.stage.probability}%</span>
              )}
            </span>,
            one.count,
            money(one.valueMinor),
            one.reached,
            percent(one.conversion),
          ],
        }))}
      />

      <Table
        label="Sources"
        cols="[--cols:minmax(0,1fr)_minmax(64px,auto)_minmax(64px,auto)_minmax(64px,auto)_minmax(110px,auto)] @max-[640px]:[--cols:minmax(0,1fr)_auto_auto]"
        head={["Source", "Leads", "Deals", "Won", "Won value"]}
        narrowHidden={[1, 2]}
        empty="No sources yet."
        rows={o.sources.map((one) => ({
          key: one.source?.id ?? "none",
          cells: [
            <span key="s" className="truncate">
              {one.source?.name ?? "Not said"}
            </span>,
            one.leads,
            one.deals,
            one.won,
            money(one.wonValueMinor),
          ],
        }))}
      />

      <Table
        label="Outreach, last 30 days"
        cols="[--cols:minmax(0,1fr)_minmax(72px,auto)_minmax(72px,auto)_minmax(88px,auto)]"
        head={["Who", "Wrote", "Heard back", "Reply rate"]}
        empty="No touches in the last 30 days."
        rows={o.outreach.map((one) => ({
          key: one.member.id,
          cells: [
            <span key="w" className="inline-flex min-w-0 items-center gap-2.5">
              <Avatar name={one.member.name} size="sm" title={false} />
              <span className="truncate">{one.member.name}</span>
            </span>,
            one.out,
            one.in,
            one.out > 0 ? percent(one.in / one.out) : "–",
          ],
        }))}
        foot={<OutreachDays days={o.outreachDays} />}
      />

      <Table
        label="Proposals and contracts"
        cols="[--cols:minmax(0,1fr)_minmax(0,1fr)_minmax(64px,auto)]"
        head={["Kind", "Status", "Documents"]}
        empty="No proposals or contracts yet."
        rows={o.documents.map((one) => ({
          key: `${one.kind}-${one.status}`,
          cells: [
            <span key="k" className="truncate">
              {TEMPLATE_KIND_LABELS[one.kind]}
            </span>,
            <span key="s" className="truncate text-muted">
              {statusLabel(one.status)}
            </span>,
            one.count,
          ],
        }))}
      />

      <div className="grid gap-x-6 @[820px]:grid-cols-2">
        <Table
          label={`Why deals were won, ${o.year}`}
          cols="[--cols:minmax(0,1fr)_minmax(64px,auto)]"
          head={["Reason", "Deals"]}
          empty="Nothing won yet."
          rows={o.wonReasons.map((one) => ({ key: one.name, cells: [one.name, one.count] }))}
        />
        <Table
          label={`Why deals were lost, ${o.year}`}
          cols="[--cols:minmax(0,1fr)_minmax(64px,auto)]"
          head={["Reason", "Deals"]}
          empty="Nothing lost yet."
          rows={o.lostReasons.map((one) => ({ key: one.name, cells: [one.name, one.count] }))}
        />
      </div>
    </div>
  );
}

const isDocumentStatus = (status: string): status is DocumentStatus =>
  status in DOCUMENT_STATUS_LABELS;
const statusLabel = (status: string) =>
  isDocumentStatus(status) ? DOCUMENT_STATUS_LABELS[status] : status;

function Fig({
  label,
  value,
  note,
  bad = false,
}: {
  label: string;
  value: string;
  note?: string;
  bad?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="m-0 font-mono text-[19px] font-medium tracking-[-0.01em] tabular-nums">
        {value}
        {note && (
          <span className={`ml-2 font-sans text-sm ${bad ? "text-bad" : "text-muted"}`}>
            {note}
          </span>
        )}
      </dd>
    </div>
  );
}

function Target({
  target,
  money,
}: {
  target: NonNullable<Overview["target"]>;
  money: (minor: number) => string;
}) {
  const goal = target.targetMinor;
  const share = goal ? Math.min(target.actualMinor / goal, 1) : 0;
  const forecastShare = goal ? Math.min(target.forecastMinor / goal, 1) : 0;
  return (
    <section className="mt-4 px-[22px]" aria-label={`Revenue against target, ${target.year}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="m-0 text-sm font-semibold">Revenue in {target.year}</h2>
        <span className="font-mono text-sm tabular-nums">
          {money(target.actualMinor)}
          {goal !== null && <span className="text-muted"> of {money(goal)}</span>}
        </span>
        <span className="text-sm text-muted">
          · forecast <span className="font-mono text-ink">{money(target.forecastMinor)}</span>
        </span>
      </div>
      {goal !== null ? (
        <>
          <div
            className="relative mt-3 h-2 overflow-hidden rounded-full bg-tint"
            role="img"
            aria-label={`${Math.round(share * 100)}% reached, ${Math.round(forecastShare * 100)}% forecast`}
          >
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-good opacity-35"
              style={{ width: `${forecastShare * 100}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-good"
              style={{ width: `${share * 100}%` }}
            />
          </div>
          <p className="m-0 mt-2 text-sm text-muted">
            {Math.round(share * 100)}% reached · {Math.round(forecastShare * 100)}% with the
            weighted deals expected to close this year
            {target.neededPerMonthMinor
              ? ` · ${money(target.neededPerMonthMinor)} a month needed for the ${target.monthsLeft} months left`
              : ""}
          </p>
        </>
      ) : (
        <p className="m-0 mt-2 text-sm text-muted">
          No revenue target for {target.year}. It is set in Finance, on the overview.
        </p>
      )}
      {target.missingRate && (
        <p className="m-0 mt-2 text-sm text-bad">
          Some payments couldn’t be converted into {target.currency}: set its exchange rate in the
          ledger.
        </p>
      )}
    </section>
  );
}

/** The last 30 days of touches as a row of thin bars, oldest on the left. */
function OutreachDays({ days }: { days: Overview["outreachDays"] }) {
  const most = Math.max(1, ...days.map((one) => one.count));
  if (days.every((one) => one.count === 0)) {
    return null;
  }
  return (
    <div
      className="flex h-10 items-end gap-[3px] px-[22px] pt-2"
      role="img"
      aria-label="Touches each day"
    >
      {days.map((one) => (
        <span
          key={one.day}
          title={`${one.day}: ${count(one.count, "touch", "touches")}`}
          className="min-w-0 flex-1 rounded-full bg-muted opacity-50"
          style={{ height: `${Math.max(6, (one.count / most) * 100)}%` }}
        />
      ))}
    </div>
  );
}

function Table({
  label,
  cols,
  head,
  rows,
  empty,
  narrowHidden = [],
  foot,
}: {
  label: string;
  cols: string;
  head: ReadonlyArray<string>;
  rows: ReadonlyArray<{ key: string; cells: ReadonlyArray<ReactNode> }>;
  empty?: string;
  /** Columns left out on a narrow pane, by index. */
  narrowHidden?: ReadonlyArray<number>;
  foot?: ReactNode;
}) {
  const hide = (index: number) => (narrowHidden.includes(index) ? "@max-[640px]:hidden" : "");
  return (
    <section className="mt-8" aria-label={label}>
      <h2 className="m-0 mb-1 px-[22px] text-sm font-semibold">{label}</h2>
      {rows.length === 0 ? (
        <p className="m-0 px-[22px] text-sm text-muted">{empty}</p>
      ) : (
        <div className={`bw-table ${cols}`}>
          <div className="tr th">
            {head.map((one, index) => (
              <span key={one} className={`${index > 0 ? "num" : ""} ${hide(index)}`}>
                {one}
              </span>
            ))}
          </div>
          {rows.map((row) => (
            <div key={row.key} className="tr">
              {row.cells.map((cell, index) => (
                <span key={index} className={`${index > 0 ? "num" : "c"} ${hide(index)}`}>
                  {cell}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
      {foot}
    </section>
  );
}
