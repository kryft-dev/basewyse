// The sales dashboard's panels (docs/adr/0017-sales-and-outreach.md): overview and forecast,
// the outreach log across leads, commission, and the setup of stages, sources and checks.
// Charts are plain HTML and SVG, rounded everywhere (ADR 0013), with values written beside marks.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { client, orpc } from "#/lib/orpc.ts";

import { TargetChart } from "./charts.tsx";
import { formatMoney, stageTone, toMinor } from "./deals.tsx";
import { Figure } from "./finance.tsx";
import { Icon } from "./icons.tsx";
import { Picker, TextField, TouchList } from "./leads.tsx";
import { SubmitButton } from "./submit-button.tsx";

type Overview = Awaited<ReturnType<ApiClient["sales"]["overview"]>>;
type Commission = Awaited<ReturnType<ApiClient["commission"]["overview"]>>;

// Monochrome: what is won or written by us is ink; what is pending or came back is a lighter ink.
const WON = "var(--bw-ink)";
const PIPE = "rgb(var(--bw-fg-rgb) / 0.3)";
const OUT = "var(--bw-ink)";
const IN = "rgb(var(--bw-fg-rgb) / 0.3)";

export function Card({
  title,
  children,
  actions,
  className = "",
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`glass glass-card flex min-w-0 flex-col gap-4 p-6 ${className}`}
      aria-label={title}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="m-0 text-[19px] font-bold tracking-[-0.02em]">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 rounded-[16px] bg-[rgb(var(--bw-fg-rgb)/0.04)] px-5 py-6 text-center text-[15px] text-muted">
      {children}
    </p>
  );
}

/** A percentage someone typed, as basis points. */
const bp = (text: string) => Math.round(Number(text) * 100);

const percent = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`);
const money = (minor: number, currency: string) => formatMoney(minor, currency, true);

/** A horizontal bar of `value` out of `max`, rounded, with its label and value beside it. */
function Bar({
  label,
  value,
  max,
  color,
  text,
}: {
  label: ReactNode;
  value: number;
  max: number;
  color: string;
  text: string;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(96px,160px)_minmax(0,1fr)_auto]">
      <span className="truncate text-[14px] font-semibold">{label}</span>
      <span className="col-span-2 row-start-2 h-3.5 overflow-hidden rounded-full bg-[rgb(var(--bw-fg-rgb)/0.06)] sm:col-span-1 sm:row-start-auto">
        <span
          className="block h-full rounded-full"
          style={{
            width: `${max === 0 ? 0 : Math.max(2, (value / max) * 100)}%`,
            background: color,
          }}
        />
      </span>
      <span
        className="col-start-2 row-start-1 text-right text-[13px] font-semibold text-muted tabular-nums sm:col-start-auto sm:row-start-auto"
        suppressHydrationWarning
      >
        {text}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Overview

export function SalesOverviewPanel({ canSeeCommission }: { canSeeCommission: boolean }) {
  const overview = useQuery(orpc.sales.overview.queryOptions());
  if (overview.isError) {
    return <Empty>We could not load the figures. They will retry on their own.</Empty>;
  }
  if (!overview.data) {
    return <p className="m-0 px-2 text-[15px] text-muted">Loading…</p>;
  }
  const data = overview.data;
  const c = data.currency;
  return (
    <div className="flex flex-col gap-4">
      {data.missingRates.length > 0 && (
        <p className="m-0 rounded-[14px] bg-[rgb(var(--bw-bad-rgb)/0.1)] px-4 py-3 text-[14px] text-bad">
          No exchange rate yet for {data.missingRates.join(", ")}: deals in it count as nothing
          here. Set one under Finance.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Figure
          label={data.all ? "Open pipeline" : "Your open pipeline"}
          value={money(data.open.valueMinor, c)}
          note={`${data.open.count} open${data.open.overdue > 0 ? ` · ${data.open.overdue} overdue` : ""}`}
          tone={data.open.overdue > 0 ? "warn" : undefined}
        />
        <Figure
          label="Weighted by stage"
          value={money(data.open.weightedMinor, c)}
          note="Each deal's value times its stage's chance"
        />
        <Figure
          label={`Won in ${data.year}`}
          value={money(data.closed.wonValueMinor, c)}
          note={`${data.closed.won} won · ${data.closed.lost} lost`}
          tone="good"
        />
        <Figure
          label="Win rate"
          value={percent(data.closed.winRate)}
          note="Won out of won and lost this year"
        />
      </div>

      {data.target && <ForecastCard overview={data} />}

      <div className="grid gap-4 xl:grid-cols-2">
        <FunnelCard overview={data} />
        <SourcesCard overview={data} />
        <OutreachCard overview={data} />
        <ReasonsCard overview={data} />
        <DocumentsCard overview={data} />
        {canSeeCommission && <CommissionPreview />}
      </div>
    </div>
  );
}

function ForecastCard({ overview }: { overview: Overview }) {
  const target = overview.target;
  if (!target) {
    return null;
  }
  const c = target.currency;
  const max = Math.max(1, target.targetMinor ?? 0, target.forecastMinor);
  const pipeline = target.forecastMinor - target.actualMinor;
  const nowMonth = Math.min(11, 12 - target.monthsLeft);
  return (
    <Card
      title={`Forecast against the ${target.year} target`}
      actions={
        <Link to="/finance" search={{ tab: "targets" }} className="text-[14px] text-ink">
          Targets
        </Link>
      }
    >
      <div className="flex flex-wrap gap-x-8 gap-y-2 text-[15px]">
        <span>
          <span className="text-muted">Received </span>
          <strong className="tabular-nums" suppressHydrationWarning>
            {money(target.actualMinor, c)}
          </strong>
        </span>
        <span>
          <span className="text-muted">Forecast </span>
          <strong className="tabular-nums" suppressHydrationWarning>
            {money(target.forecastMinor, c)}
          </strong>
        </span>
        <span>
          <span className="text-muted">Target </span>
          <strong className="tabular-nums" suppressHydrationWarning>
            {target.targetMinor === null ? "Not set" : money(target.targetMinor, c)}
          </strong>
        </span>
        {target.targetMinor !== null && (
          <span>
            <span className="text-muted">Forecast gap </span>
            <strong
              className={`tabular-nums ${target.forecastMinor >= target.targetMinor ? "text-good" : "text-bad"}`}
              suppressHydrationWarning
            >
              {money(Math.max(0, target.targetMinor - target.forecastMinor), c)}
            </strong>
          </span>
        )}
      </div>
      <div
        role="img"
        aria-label={`Received ${money(target.actualMinor, c)}, weighted pipeline ${money(pipeline, c)}${target.targetMinor === null ? "" : `, target ${money(target.targetMinor, c)}`}.`}
        className="relative h-7 w-full overflow-hidden rounded-full bg-[rgb(var(--bw-fg-rgb)/0.06)]"
      >
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${(target.forecastMinor / max) * 100}%`, background: PIPE }}
        />
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${(target.actualMinor / max) * 100}%`, background: WON }}
        />
        {target.targetMinor !== null && (
          <span
            className="absolute inset-y-1 w-1 -translate-x-1/2 rounded-full bg-ink"
            style={{ left: `${(target.targetMinor / max) * 100}%` }}
          />
        )}
      </div>
      <div className="flex flex-wrap gap-4 text-[13px] text-muted">
        <Key color={WON} label="Received, gross" />
        <Key color={PIPE} label="Open deals closing this year, weighted" />
        {target.targetMinor !== null && <Key color="var(--bw-ink)" label="Target" />}
      </div>
      <TargetChart
        months={target.months}
        targetMinor={target.targetMinor}
        currency={c}
        upTo={nowMonth}
      />
    </Card>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className="inline-block size-2.5 rounded-full"
        style={{ background: color }}
      />
      {label}
    </span>
  );
}

function FunnelCard({ overview }: { overview: Overview }) {
  const max = Math.max(1, ...overview.funnel.map((one) => one.reached));
  return (
    <Card title="Funnel and conversion">
      {overview.funnel.every((one) => one.reached === 0) ? (
        <Empty>No deals yet.</Empty>
      ) : (
        <div className="flex flex-col gap-2.5">
          {overview.funnel.map((one) => (
            <div key={one.stage.id} className="flex flex-col gap-1">
              <Bar
                label={one.stage.name}
                value={one.reached}
                max={max}
                color={toneColor(one.stage)}
                text={`${one.reached} reached · ${one.count} now`}
              />
              {one.conversion !== null && (
                <span className="text-[12px] text-muted sm:pl-[172px]">
                  ↓ {percent(one.conversion)} went on
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

const toneColor = (stage: { kind: string; probability: number }) =>
  stage.kind === "won"
    ? "rgb(var(--bw-good-rgb))"
    : stage.probability >= 50
      ? "var(--bw-ink)"
      : stage.probability >= 15
        ? "rgb(var(--bw-fg-rgb) / 0.45)"
        : "rgb(var(--bw-fg-rgb) / 0.22)";

function SourcesCard({ overview }: { overview: Overview }) {
  const c = overview.currency;
  return (
    <Card title="Sources">
      {overview.sources.length === 0 ? (
        <Empty>Say where leads and deals come from, and they show here.</Empty>
      ) : (
        <table className="w-full border-collapse text-[14px]">
          <thead>
            <tr className="text-left text-[13px] text-muted">
              <th className="pb-2 font-semibold">Source</th>
              <th className="pb-2 text-right font-semibold">Leads</th>
              <th className="pb-2 text-right font-semibold">Deals</th>
              <th className="pb-2 text-right font-semibold">Won</th>
              <th className="pb-2 text-right font-semibold">Won value</th>
            </tr>
          </thead>
          <tbody>
            {overview.sources.map((one) => (
              <tr key={one.source?.id ?? "none"} className="border-t border-line">
                <td className="py-2 font-semibold">{one.source?.name ?? "Not said"}</td>
                <td className="py-2 text-right tabular-nums">{one.leads}</td>
                <td className="py-2 text-right tabular-nums">{one.deals}</td>
                <td className="py-2 text-right tabular-nums">{one.won}</td>
                <td className="py-2 text-right tabular-nums" suppressHydrationWarning>
                  {money(one.wonValueMinor, c)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function OutreachCard({ overview }: { overview: Overview }) {
  const max = Math.max(1, ...overview.outreach.map((one) => one.out + one.in));
  const peak = Math.max(1, ...overview.outreachDays.map((one) => one.count));
  return (
    <Card title="Outreach, last 30 days">
      {overview.outreach.length === 0 ? (
        <Empty>No touches logged in the last 30 days.</Empty>
      ) : (
        <>
          <div
            role="img"
            aria-label={`Touches per day over the last 30 days, at most ${peak} in a day.`}
            className="flex h-16 items-end gap-[3px]"
          >
            {overview.outreachDays.map((one) => (
              <span
                key={one.day}
                title={`${one.day}: ${one.count}`}
                className="flex-1 rounded-full bg-[rgb(var(--bw-fg-rgb)/0.7)]"
                style={{
                  height: `${Math.max(6, (one.count / peak) * 100)}%`,
                  opacity: one.count === 0 ? 0.18 : 1,
                }}
              />
            ))}
          </div>
          <div className="flex flex-col gap-2">
            {overview.outreach.map((one) => (
              <div
                key={one.member.id}
                className="grid grid-cols-[minmax(96px,160px)_minmax(0,1fr)_auto] items-center gap-3"
              >
                <span className="truncate text-[14px] font-semibold">{one.member.name}</span>
                <span className="flex h-3.5 overflow-hidden rounded-full bg-[rgb(var(--bw-fg-rgb)/0.06)]">
                  <span
                    style={{ width: `${(one.out / max) * 100}%`, background: OUT }}
                    className="h-full rounded-l-full"
                  />
                  <span
                    style={{ width: `${(one.in / max) * 100}%`, background: IN }}
                    className="h-full rounded-r-full"
                  />
                </span>
                <span className="text-[13px] font-semibold text-muted tabular-nums">
                  {one.out} out · {one.in} in
                </span>
              </div>
            ))}
          </div>
          <div className="flex gap-4 text-[13px] text-muted">
            <Key color={OUT} label="Written by us" />
            <Key color={IN} label="Replies" />
          </div>
        </>
      )}
    </Card>
  );
}

function ReasonsCard({ overview }: { overview: Overview }) {
  const max = Math.max(
    1,
    ...overview.lostReasons.map((one) => one.count),
    ...overview.wonReasons.map((one) => one.count),
  );
  return (
    <Card title="Why we win and lose">
      {overview.lostReasons.length + overview.wonReasons.length === 0 ? (
        <Empty>Nothing won or lost this year yet.</Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {overview.wonReasons.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-[14px] font-semibold text-muted">Won</h3>
              {overview.wonReasons.map((one) => (
                <Bar
                  key={one.name}
                  label={one.name}
                  value={one.count}
                  max={max}
                  color={WON}
                  text={String(one.count)}
                />
              ))}
            </div>
          )}
          {overview.lostReasons.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-[14px] font-semibold text-muted">Lost</h3>
              {overview.lostReasons.map((one) => (
                <Bar
                  key={one.name}
                  label={one.name}
                  value={one.count}
                  max={max}
                  color="rgb(var(--bw-fg-rgb) / 0.35)"
                  text={String(one.count)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

const KIND_WORDS = new Map([
  ["proposal", "Proposals"],
  ["contract", "Contracts"],
  ["sow", "Statements of work"],
]);
const STATUS_WORDS = new Map([
  ["draft", "Draft"],
  ["in_review", "In review"],
  ["sent", "Sent"],
  ["partly_signed", "Partly signed"],
  ["executed", "Signed"],
  ["superseded", "Superseded"],
  ["void", "Void"],
  ["expired", "Expired"],
]);

function DocumentsCard({ overview }: { overview: Overview }) {
  const kinds = ["proposal", "sow", "contract"].filter((kind) =>
    overview.documents.some((one) => one.kind === kind),
  );
  return (
    <Card
      title="Proposals and contracts"
      actions={
        <Link to="/documents" className="text-[14px] text-ink">
          Documents
        </Link>
      }
    >
      {kinds.length === 0 ? (
        <Empty>No proposals or contracts on deals yet.</Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {kinds.map((kind) => (
            <div key={kind} className="flex flex-col gap-1.5">
              <h3 className="m-0 text-[14px] font-semibold">{KIND_WORDS.get(kind)}</h3>
              <div className="flex flex-wrap gap-1.5">
                {overview.documents
                  .filter((one) => one.kind === kind)
                  .map((one) => (
                    <span
                      key={one.status}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold ${one.status === "executed" ? "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good" : "bg-[rgb(var(--bw-fg-rgb)/0.06)] text-ink"}`}
                    >
                      {STATUS_WORDS.get(one.status) ?? one.status}
                      <span className="tabular-nums">{one.count}</span>
                    </span>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function CommissionPreview() {
  const commission = useQuery(orpc.commission.overview.queryOptions());
  const data = commission.data;
  return (
    <Card
      title={data?.all ? "Commission" : "Your commission"}
      actions={
        <Link to="/sales" search={{ tab: "commission" }} className="text-[14px] text-ink">
          Statements
        </Link>
      }
    >
      {!data ? (
        <p className="m-0 text-[15px] text-muted">Loading…</p>
      ) : data.members.length === 0 ? (
        <Empty>No commission yet. It starts once a pay rule is set and deals are paid.</Empty>
      ) : (
        <CommissionTable data={data} />
      )}
    </Card>
  );
}

function CommissionTable({ data }: { data: Commission }) {
  return (
    <table className="w-full border-collapse text-[14px]">
      <thead>
        <tr className="text-left text-[13px] text-muted">
          <th className="pb-2 font-semibold">Who</th>
          <th className="pb-2 text-right font-semibold">Earned {data.year}</th>
          <th className="pb-2 text-right font-semibold">Expected</th>
        </tr>
      </thead>
      <tbody>
        {data.members.map((one) => (
          <tr key={one.member.id} className="border-t border-line">
            <td className="py-2 font-semibold">
              {one.member.name}
              {one.unattributedCount > 0 && (
                <span className="ml-2 text-[12px] font-normal text-muted">
                  {one.unattributedCount} outside the window
                </span>
              )}
            </td>
            <td className="py-2 text-right text-good tabular-nums" suppressHydrationWarning>
              {money(one.earnedMinor, data.currency)}
            </td>
            <td className="py-2 text-right tabular-nums" suppressHydrationWarning>
              {money(one.expectedMinor, data.currency)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------------------------
// Outreach across leads

export function OutreachPanel() {
  const touches = useQuery(orpc.outreach.list.queryOptions({ input: { limit: 200 } }));
  return (
    <Card title="Outreach log">
      <p className="m-0 text-[14px] text-muted">
        Every touch the team logged, newest first. Log a touch from its lead or deal. Nothing here
        sends anything.
      </p>
      {touches.data ? (
        <TouchList touches={touches.data} />
      ) : (
        <p className="m-0 text-muted">Loading…</p>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Commission

export function CommissionPanel() {
  const commission = useQuery(orpc.commission.overview.queryOptions());
  const rules = useQuery(orpc.commission.rules.queryOptions());
  const data = commission.data;
  if (!data) {
    return <p className="m-0 px-2 text-[15px] text-muted">Loading…</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Card
          title={data.all ? `Everyone's commission, ${data.year}` : `Your commission, ${data.year}`}
        >
          {data.members.length === 0 ? (
            <Empty>No commission yet. It starts once a pay rule is set and deals are paid.</Empty>
          ) : (
            <CommissionTable data={data} />
          )}
          <p className="m-0 text-[13px] text-muted">
            Earned is a share of what landed after fees and conversion. Expected weighs open deals
            by their stage, and counts what is left to be paid on won ones.
          </p>
        </Card>
        <Card title="Pay rules">
          {(rules.data?.rules ?? []).length === 0 ? (
            <Empty>No pay rules yet.</Empty>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {(rules.data?.rules ?? []).map((rule) => (
                <li
                  key={rule.id}
                  className="rounded-[14px] bg-[rgb(var(--bw-hi-rgb)/0.6)] px-4 py-3 text-[14px]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{rule.member.name}</strong>
                    <span className="text-muted">
                      from {rule.startsOn}
                      {rule.endsOn ? ` to ${rule.endsOn}` : ", current"}
                    </span>
                  </div>
                  <div className="text-muted">
                    {rule.tiers
                      .map(
                        (tier) =>
                          `${tier.basisPoints / 100}% ${tier.upToMinor === null ? "above" : `up to ${money(tier.upToMinor, rule.currency)}`}`,
                      )
                      .join(" · ")}
                    {rule.attributionDays ? ` · own touch within ${rule.attributionDays} days` : ""}
                    {rule.referrerBasisPoints > 0
                      ? ` · referrer ${rule.referrerBasisPoints / 100}%`
                      : ""}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {rules.data?.canManage && <NewRule currency={data.currency} />}
        </Card>
      </div>
      <Card title="Statements by payment">
        {data.lines.length === 0 ? (
          <Empty>No payments on commissioned deals this year.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-[14px]">
              <thead>
                <tr className="text-left text-[13px] text-muted">
                  <th className="pb-2 font-semibold">Received</th>
                  <th className="pb-2 font-semibold">Deal</th>
                  <th className="pb-2 font-semibold">Who</th>
                  <th className="pb-2 text-right font-semibold">Net landed</th>
                  <th className="pb-2 text-right font-semibold">Rate</th>
                  <th className="pb-2 text-right font-semibold">Commission</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line) => (
                  <tr
                    key={`${line.paymentId}-${line.member.id}-${line.kind}`}
                    className="border-t border-line align-top"
                  >
                    <td className="py-2 tabular-nums">{line.receivedOn}</td>
                    <td className="py-2">
                      <Link
                        to="/pipeline/$dealId"
                        params={{ dealId: line.deal.id }}
                        className="font-semibold text-ink"
                      >
                        {line.deal.title}
                      </Link>
                      {line.invoice.number !== null && (
                        <span className="text-muted">
                          {" "}
                          · INV-{String(line.invoice.number).padStart(4, "0")}
                        </span>
                      )}
                      {line.note && <div className="text-[12px] text-muted">{line.note}</div>}
                    </td>
                    <td className="py-2">
                      {line.member.name}
                      {line.kind === "referrer" && <span className="text-muted"> (referrer)</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums" suppressHydrationWarning>
                      {formatMoney(line.netBaseMinor, data.currency)}
                    </td>
                    <td className="py-2 text-right tabular-nums">{line.basisPoints / 100}%</td>
                    <td
                      className={`py-2 text-right font-semibold tabular-nums ${line.attributed ? "text-good" : "text-muted"}`}
                      suppressHydrationWarning
                    >
                      {formatMoney(line.amountMinor, data.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {data.expected.length > 0 && (
        <Card title="Expected, by deal">
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {data.expected.map((one) => (
              <li
                key={`${one.deal.id}-${one.member.id}-${one.kind}`}
                className="flex flex-wrap items-center gap-2 text-[14px]"
              >
                <Link
                  to="/pipeline/$dealId"
                  params={{ dealId: one.deal.id }}
                  className="font-semibold text-ink"
                >
                  {one.deal.title}
                </Link>
                <span className="text-muted">
                  {one.member.name}
                  {one.kind === "referrer" ? " (referrer)" : ""} · {one.basisPoints / 100}% of{" "}
                  {money(one.basisMinor, data.currency)}
                </span>
                <span className="ml-auto font-semibold tabular-nums" suppressHydrationWarning>
                  {money(one.expectedMinor, data.currency)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function NewRule({ currency }: { currency: string }) {
  const queryClient = useQueryClient();
  const people = useQuery(orpc.member.list.queryOptions()).data ?? [];
  const [memberId, setMemberId] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [ceiling, setCeiling] = useState("");
  const [low, setLow] = useState("5");
  const [high, setHigh] = useState("10");
  const [days, setDays] = useState("90");
  const [referrer, setReferrer] = useState("0");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3 border-t border-line pt-4"
      onSubmit={(event) => event.preventDefault()}
    >
      <h3 className="m-0 text-[15px] font-semibold">Set a pay rule</h3>
      <div className="grid gap-3 md:grid-cols-2">
        <Picker
          label="Member"
          value={memberId}
          onChange={setMemberId}
          options={people.map((one) => ({ value: one.id, label: one.name }))}
        />
        <TextField
          label="From (blank for today)"
          type="date"
          value={startsOn}
          onChange={setStartsOn}
        />
        <TextField
          label={`Lower tier: deals up to (${currency}, optional)`}
          value={ceiling}
          onChange={setCeiling}
        />
        <TextField label="Lower tier %" value={low} onChange={setLow} />
        <TextField label="Above it %" value={high} onChange={setHigh} />
        <TextField
          label="Own touch within (days, blank for none)"
          value={days}
          onChange={setDays}
        />
        <TextField label="Referrer share %" value={referrer} onChange={setReferrer} />
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <SubmitButton
        className="btn btn-ink self-end"
        onSubmit={async () => {
          setError(null);
          const upTo = ceiling.trim() ? toMinor(ceiling, currency) : null;
          if (!memberId || [low, high, referrer].some((one) => !Number.isFinite(Number(one)))) {
            setError("Choose a member and give each percentage as a number.");
            return;
          }
          try {
            await client.commission.setRule({
              memberId,
              startsOn: startsOn || new Date().toISOString().slice(0, 10),
              tiers:
                upTo === null
                  ? [{ upToMinor: null, basisPoints: bp(high) }]
                  : [
                      { upToMinor: upTo, basisPoints: bp(low) },
                      { upToMinor: null, basisPoints: bp(high) },
                    ],
              attributionDays: days.trim() ? Number(days) : null,
              referrerBasisPoints: bp(referrer),
            });
            await queryClient.invalidateQueries();
          } catch {
            setError("Could not set it. A new rule starts after their current one.");
          }
        }}
      >
        Set rule
      </SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------
// Setup: stages, lost reasons, sources, qualification checks and the brief cap

export function SetupPanel() {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <StagesCard />
      <SourcesSetup />
      <ReasonsSetup />
      <ChecksSetup />
    </div>
  );
}

function StagesCard() {
  const queryClient = useQueryClient();
  const pipeline = useQuery(orpc.pipeline.get.queryOptions()).data;
  const [draft, setDraft] = useState<Array<{
    id?: string;
    name: string;
    probability: string;
  }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!pipeline) {
    return null;
  }
  const open = pipeline.stages.filter((one) => one.kind === "open");
  const rows =
    draft ??
    open.map((one) => ({ id: one.id, name: one.name, probability: String(one.probability) }));
  const set = (index: number, change: Partial<(typeof rows)[number]>) =>
    setDraft(rows.map((one, at) => (at === index ? { ...one, ...change } : one)));
  const move = (index: number, by: number) => {
    const next = [...rows];
    const [one] = next.splice(index, 1);
    next.splice(index + by, 0, one);
    setDraft(next);
  };
  return (
    <Card title="Stages">
      <p className="m-0 text-[14px] text-muted">
        The board&apos;s open stages, in order, with how likely a deal in each is to be won. Won and
        lost stay at the end. Removing a stage moves its deals to the first one.
      </p>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((row, index) => (
          <li
            key={row.id ?? `new-${index}`}
            className="grid grid-cols-[minmax(0,1fr)_88px_auto] items-center gap-2"
          >
            <input
              aria-label="Stage name"
              className="control"
              value={row.name}
              onChange={(event) => set(index, { name: event.target.value })}
            />
            <input
              aria-label="Chance of winning, percent"
              className="control tabular-nums"
              inputMode="numeric"
              value={row.probability}
              onChange={(event) => set(index, { probability: event.target.value })}
            />
            <span className="flex gap-1">
              <button
                type="button"
                className="btn btn-glass btn-small btn-round !size-9"
                aria-label="Move up"
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <Icon name="chevron" size={14} />
              </button>
              <button
                type="button"
                className="btn btn-glass btn-small btn-round !size-9"
                aria-label={`Remove ${row.name}`}
                disabled={rows.length === 1}
                onClick={() => setDraft(rows.filter((_one, at) => at !== index))}
              >
                <Icon name="close" size={14} />
              </button>
            </span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2 text-[14px] text-muted">
        {pipeline.stages
          .filter((one) => one.kind !== "open")
          .map((one) => (
            <span
              key={one.id}
              className={`inline-flex h-7 items-center rounded-full px-3 font-semibold ${stageTone(one).pill}`}
            >
              {one.name} · {one.probability}%
            </span>
          ))}
      </div>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      {pipeline.canConfigure && (
        <div className="flex justify-between gap-2">
          <button
            type="button"
            className="btn btn-glass"
            onClick={() => setDraft([...rows, { name: "New stage", probability: "25" }])}
          >
            <Icon name="plus" size={16} />
            Add stage
          </button>
          <SubmitButton
            className="btn btn-accent"
            onSubmit={async () => {
              setError(null);
              const keptIds = new Set(rows.flatMap((one) => (one.id ? [one.id] : [])));
              const firstKept = rows.find((one) => one.id)?.id;
              const moveDealsTo = Object.fromEntries(
                open
                  .filter((one) => !keptIds.has(one.id))
                  .flatMap((one) => (firstKept ? [[one.id, firstKept]] : [])),
              );
              try {
                await client.pipeline.saveStages({
                  open: rows.map((one) => ({
                    id: one.id,
                    name: one.name.trim(),
                    probability: Math.min(
                      100,
                      Math.max(0, Math.round(Number(one.probability) || 0)),
                    ),
                  })),
                  moveDealsTo,
                });
                setDraft(null);
                await queryClient.invalidateQueries();
              } catch {
                setError(
                  "Could not save. Give each stage its own name, and keep one stage that is not new.",
                );
              }
            }}
          >
            Save stages
          </SubmitButton>
        </div>
      )}
    </Card>
  );
}

/** An editable list of names, saved together. */
function NameList({
  title,
  intro,
  items,
  canEdit,
  onSave,
  extra,
}: {
  title: string;
  intro: string;
  items: ReadonlyArray<{ id: string; name: string; note?: string }>;
  canEdit: boolean;
  onSave: (rows: Array<{ id?: string; name: string }>) => Promise<object>;
  extra?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Array<{ id?: string; name: string; note?: string }> | null>(
    null,
  );
  const rows = draft ?? items.map((one) => ({ ...one }));
  return (
    <Card title={title}>
      <p className="m-0 text-[14px] text-muted">{intro}</p>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((row, index) => (
          <li key={row.id ?? `new-${index}`} className="flex items-center gap-2">
            <input
              aria-label={`${title}: name`}
              className="control flex-1"
              disabled={!canEdit}
              value={row.name}
              onChange={(event) =>
                setDraft(
                  rows.map((one, at) =>
                    at === index ? { ...one, name: event.target.value } : one,
                  ),
                )
              }
            />
            {row.note && <span className="text-[13px] text-muted">{row.note}</span>}
            {canEdit && (
              <button
                type="button"
                className="btn btn-glass btn-small btn-round !size-9"
                aria-label={`Remove ${row.name}`}
                onClick={() => setDraft(rows.filter((_one, at) => at !== index))}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {extra}
      {canEdit && (
        <div className="flex justify-between gap-2">
          <button
            type="button"
            className="btn btn-glass"
            onClick={() => setDraft([...rows, { name: "" }])}
          >
            <Icon name="plus" size={16} />
            Add
          </button>
          <SubmitButton
            className="btn btn-accent"
            onSubmit={async () => {
              await onSave(
                rows
                  .filter((one) => one.name.trim())
                  .map((one) => ({ id: one.id, name: one.name.trim() })),
              );
              setDraft(null);
              await queryClient.invalidateQueries();
            }}
          >
            Save
          </SubmitButton>
        </div>
      )}
    </Card>
  );
}

function ReasonsSetup() {
  const pipeline = useQuery(orpc.pipeline.get.queryOptions()).data;
  if (!pipeline) {
    return null;
  }
  return (
    <NameList
      title="Lost reasons"
      intro="Why deals are lost, as a list, so the reasons can be counted."
      items={pipeline.lostReasons}
      canEdit={pipeline.canConfigure}
      onSave={(reasons) => client.pipeline.saveLostReasons({ reasons })}
    />
  );
}

const SOURCE_KIND_WORDS = new Map([
  ["platform", "Platform"],
  ["outreach", "Outreach"],
  ["warm", "Warm network"],
  ["referral", "Referral"],
  ["partner", "Agency partner"],
  ["other", "Other"],
]);

function SourcesSetup() {
  const queryClient = useQueryClient();
  const data = useQuery(orpc.source.list.queryOptions()).data;
  const companies = useQuery(orpc.company.list.queryOptions()).data ?? [];
  const [partner, setPartner] = useState("");
  if (!data) {
    return null;
  }
  const keep = data.sources.map((one) => ({
    id: one.id,
    name: one.name,
    kind: one.kind,
    companyId: one.company?.id ?? null,
  }));
  return (
    <NameList
      title="Sources"
      intro="Where leads and deals come from. An agency partner names its agency: each job it sends is a deal under it."
      items={data.sources.map((one) => ({
        id: one.id,
        name: one.name,
        note: SOURCE_KIND_WORDS.get(one.kind),
      }))}
      canEdit={data.canConfigure}
      onSave={(rows) =>
        client.source.save({
          sources: rows.map((row) => {
            const found = keep.find((one) => one.id === row.id);
            return found
              ? { ...found, name: row.name }
              : { name: row.name, kind: "platform" as const };
          }),
        })
      }
      extra={
        data.canConfigure && (
          <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
            <div className="min-w-[200px] flex-1">
              <Picker
                label="Add an agency partner"
                value={partner}
                onChange={setPartner}
                options={companies.map((one) => ({ value: one.id, label: one.name }))}
                empty="Choose the agency's company"
              />
            </div>
            <SubmitButton
              className="btn btn-glass"
              onSubmit={async () => {
                const company = companies.find((one) => one.id === partner);
                if (!company) {
                  return;
                }
                await client.source.save({
                  sources: [
                    ...keep,
                    { name: company.name, kind: "partner", companyId: company.id },
                  ],
                });
                setPartner("");
                await queryClient.invalidateQueries();
              }}
            >
              Add partner
            </SubmitButton>
          </div>
        )
      }
    />
  );
}

function ChecksSetup() {
  const queryClient = useQueryClient();
  const settings = useQuery(orpc.sales.settings.queryOptions()).data;
  const [cap, setCap] = useState<string | null>(null);
  if (!settings) {
    return null;
  }
  return (
    <NameList
      title="Qualification checks"
      intro="What a lead must pass before it becomes a deal."
      items={settings.qualificationChecks.map((one) => ({ id: one.key, name: one.label }))}
      canEdit={settings.canConfigure}
      onSave={(rows) =>
        client.sales.updateSettings({
          qualificationChecks: rows.map((row, index) => ({
            key: row.id ?? `check_${Date.now().toString(36)}_${index}`,
            label: row.name,
          })),
        })
      }
      extra={
        <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <div className="min-w-[200px] flex-1">
            <TextField
              label="AI lead briefs a day, for the whole workspace"
              value={cap ?? String(settings.briefDailyCap)}
              onChange={setCap}
            />
          </div>
          {settings.canConfigure && (
            <SubmitButton
              className="btn btn-glass"
              onSubmit={async () => {
                await client.sales.updateSettings({
                  briefDailyCap: Math.max(
                    0,
                    Math.round(Number(cap ?? settings.briefDailyCap) || 0),
                  ),
                });
                setCap(null);
                await queryClient.invalidateQueries();
              }}
            >
              Save cap
            </SubmitButton>
          )}
        </div>
      }
    />
  );
}
