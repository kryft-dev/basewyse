// The finance dashboard's tabs (CONTEXT.md: Ledger, Statement, Aging, Payment route, Expense,
// Target). Every figure is read from the ledger by the API, in the base currency.
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { client, orpc } from "#/lib/orpc.ts";

import { AGING_COLORS, MonthBars, SplitBar, TargetChart } from "./charts.tsx";
import { formatDay, formatMoney, toMajorText, toMinor } from "./deals.tsx";
import { Icon } from "./icons.tsx";
import { Choice, CURRENCIES, legWords } from "./money.tsx";
import { SubmitButton } from "./submit-button.tsx";

type Overview = Awaited<ReturnType<ApiClient["report"]["overview"]>>;
type Statement = Awaited<ReturnType<ApiClient["report"]["statement"]>>;
type StatementKind = Statement["kind"];

const has = (permissions: ReadonlyArray<string>, ...wanted: Array<string>) =>
  wanted.some((one) => permissions.includes(one));

/** The message an API refusal carries, for showing people. */
const messageOf = (caught: unknown, fallback: string) =>
  caught instanceof Error && caught.message ? caught.message : fallback;

const today = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------
// Pieces

export function Figure({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  tone?: "good" | "warn";
}) {
  return (
    <div
      className={`glass glass-card flex min-h-[124px] flex-col gap-1.5 px-6 py-5 ${tone === "warn" ? "shadow-[var(--bw-glass-shadow),inset_0_0_0_1.5px_rgb(var(--bw-bad-rgb)/0.45)]" : ""}`}
    >
      <span className="text-sm font-semibold text-muted">{label}</span>
      <span
        className={`text-[28px] leading-tight font-bold tracking-[-0.03em] tabular-nums [overflow-wrap:anywhere] ${tone === "good" ? "text-good" : ""}`}
        suppressHydrationWarning
      >
        {value}
      </span>
      {note && <span className="mt-auto text-[13px] text-muted">{note}</span>}
    </div>
  );
}

function Card({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="glass glass-card flex flex-col gap-4 p-6" aria-label={title}>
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

function Loading() {
  return <p className="m-0 px-2 text-[15px] text-muted">Loading…</p>;
}

function Problem({ text }: { text: string }) {
  return (
    <p role="alert" className="field-error m-0">
      {text}
    </p>
  );
}

/** Money in the base currency, with its decimals. */
const money = (minor: number, currency: string) => formatMoney(minor, currency);

// ---------------------------------------------------------------------------------------------
// Overview

export function OverviewPanel({ permissions }: { permissions: ReadonlyArray<string> }) {
  const data = useQuery(orpc.report.overview.queryOptions());
  const settings = useQuery(orpc.finance.settings.queryOptions());
  if (!has(permissions, "reports.financial.view")) {
    return <Empty>The figures are for people who read the financial reports.</Empty>;
  }
  if (data.isError) {
    return <Problem text={messageOf(data.error, "Could not load the figures.")} />;
  }
  if (!data.data) {
    return <Loading />;
  }
  const o: Overview = data.data;
  const c = o.baseCurrency;
  const thisMonth = o.months.at(-1);
  return (
    <div className="flex flex-col gap-4">
      {settings.data && !settings.data.baseFixed && has(permissions, "ledger.accounts.manage") && (
        <SetUp />
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Figure
          label="Cash"
          value={money(o.cashTotalMinor, c)}
          note={o.cash.length === 0 ? "No bank or cash accounts yet" : `${o.cash.length} accounts`}
        />
        <Figure
          label="Owed to you"
          value={money(o.owedToUsMinor, c)}
          note={o.overdueMinor > 0 ? `${money(o.overdueMinor, c)} overdue` : "Nothing overdue"}
          tone={o.overdueMinor > 0 ? "warn" : undefined}
        />
        <Figure
          label="Owed by you"
          value={money(o.owedByUsMinor, c)}
          note="Vendors and commission"
        />
        <Figure
          label="Owed to members"
          value={money(o.owedToMembersMinor, c)}
          note="Paid themselves, to reimburse"
        />
        <Figure
          label="Tax to deposit"
          value={money(o.taxPayableMinor, c)}
          note="Withheld, not yet deposited"
        />
        <Figure
          label="Profit this month"
          value={money(thisMonth?.profitMinor ?? 0, c)}
          tone={(thisMonth?.profitMinor ?? 0) > 0 ? "good" : undefined}
          note={`${money(thisMonth?.incomeMinor ?? 0, c)} in, ${money(thisMonth?.expensesMinor ?? 0, c)} out`}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title="Income and expenses, last 12 months">
          <MonthBars months={o.months} currency={c} />
        </Card>
        <Card title="Cash per account">
          {o.cash.length === 0 ? (
            <Empty>Set up the ledger to see cash per account.</Empty>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-0 p-0">
              {o.cash.map((one, index) => (
                <li
                  key={one.id}
                  className={`flex items-baseline justify-between gap-3 py-2.5 ${index > 0 ? "border-t border-line" : ""}`}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[15px] font-semibold">{one.name}</span>
                    <span className="truncate text-xs text-muted">{one.path}</span>
                  </span>
                  <span className="flex flex-col items-end">
                    <span
                      className="text-[15px] font-semibold tabular-nums"
                      suppressHydrationWarning
                    >
                      {money(one.baseMinor, c)}
                    </span>
                    {one.amounts
                      .filter((a) => a.currency !== c)
                      .map((a) => (
                        <span
                          key={a.currency}
                          className="text-xs text-muted tabular-nums"
                          suppressHydrationWarning
                        >
                          {formatMoney(a.minor, a.currency)}
                        </span>
                      ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <TargetCard target={o.target} />
    </div>
  );
}

function TargetCard({ target }: { target: Overview["target"] }) {
  return (
    <Card title={`Revenue against target, ${target.year}`}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Figure
          label="Gross revenue so far"
          value={formatMoney(target.actualMinor, target.currency)}
        />
        <Figure
          label="Target"
          value={
            target.targetMinor === null
              ? "Not set"
              : formatMoney(target.targetMinor, target.currency)
          }
          note={
            target.targetMinor
              ? `${Math.round((target.actualMinor / target.targetMinor) * 100)}% reached`
              : "Set it on Targets"
          }
        />
        <Figure
          label="Needed each month"
          value={
            target.neededPerMonthMinor === null
              ? "—"
              : formatMoney(target.neededPerMonthMinor, target.currency)
          }
          note={`${target.monthsLeft} months left`}
          tone={target.neededPerMonthMinor ? "warn" : undefined}
        />
      </div>
      <TargetChart
        months={target.months}
        targetMinor={target.targetMinor}
        currency={target.currency}
        upTo={12 - target.monthsLeft}
      />
      {target.missingRate && (
        <p className="m-0 text-[13px] text-bad">
          Some payments could not be converted into {target.currency}: set its exchange rate on
          Ledger → Rates.
        </p>
      )}
    </Card>
  );
}

/** First run: the base and reporting currencies, the tax pack and a chart to start from. */
function SetUp() {
  const queryClient = useQueryClient();
  const [base, setBase] = useState("USD");
  const [reporting, setReporting] = useState("USD");
  const [country, setCountry] = useState("none");
  const [error, setError] = useState<string | null>(null);
  return (
    <Card title="Set up the ledger">
      <p className="m-0 text-[15px] text-muted">
        The base currency is what the ledger is kept in, and it is fixed once anything is posted.
        Targets are set in the reporting currency.
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        <Choice
          label="Base currency"
          id="setup-base"
          value={base}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setBase}
        />
        <Choice
          label="Reporting currency"
          id="setup-reporting"
          value={reporting}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setReporting}
        />
        <Choice
          label="Tax pack (not tax advice)"
          id="setup-tax"
          value={country}
          options={[
            { value: "none", label: "None" },
            { value: "PK", label: "Pakistan" },
          ]}
          onChange={setCountry}
        />
      </div>
      {error && <Problem text={error} />}
      <SubmitButton
        className="btn btn-ink self-start"
        onSubmit={async () => {
          setError(null);
          try {
            await client.finance.setup({
              baseCurrency: base,
              reportingCurrency: reporting,
              taxCountry: country === "none" ? null : country,
            });
            await client.ledger.accounts.seed({
              template: country === "PK" ? "agency_pk" : "agency",
            });
            await queryClient.invalidateQueries();
          } catch (error_) {
            setError(messageOf(error_, "Could not set up the ledger."));
          }
        }}
      >
        Set up
      </SubmitButton>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Statements

const KINDS: ReadonlyArray<{ value: StatementKind; label: string }> = [
  { value: "pl", label: "Profit and loss" },
  { value: "balance", label: "Balance sheet" },
  { value: "cashflow", label: "Cash flow" },
  { value: "trial", label: "Trial balance" },
];

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

function presets() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  return [
    { label: "This month", from: isoDay(new Date(Date.UTC(y, m, 1))), to: today() },
    {
      label: "Last month",
      from: isoDay(new Date(Date.UTC(y, m - 1, 1))),
      to: isoDay(new Date(Date.UTC(y, m, 0))),
    },
    { label: "This year", from: `${y}-01-01`, to: today() },
    { label: "Last year", from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  ];
}

export function StatementsPanel({ permissions }: { permissions: ReadonlyArray<string> }) {
  const [kind, setKind] = useState<StatementKind>("pl");
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today());
  const data = useQuery(orpc.report.statement.queryOptions({ input: { kind, from, to } }));
  const exports = has(permissions, "reports.export");
  const query = new URLSearchParams({ from, to }).toString();
  return (
    <div className="flex flex-col gap-4">
      <div className="glass glass-card flex flex-col gap-4 p-5">
        <div
          className="glass flex max-w-full self-start overflow-x-auto rounded-[16px] p-1 [scrollbar-width:none]"
          role="tablist"
          aria-label="Statement"
        >
          {KINDS.map((one) => (
            <button
              key={one.value}
              type="button"
              role="tab"
              aria-selected={kind === one.value}
              onClick={() => setKind(one.value)}
              className={`inline-flex h-8 flex-none cursor-pointer items-center rounded-[12px] border-0 px-3.5 font-[inherit] text-sm font-semibold text-ink ${kind === one.value ? "bg-surface shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.1)]" : "bg-transparent text-muted hover:text-ink"}`}
            >
              {one.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {kind !== "balance" && kind !== "trial" && (
            <Field className="w-[170px]">
              <FieldLabel className="label">From</FieldLabel>
              <Input
                type="date"
                value={from}
                onValueChange={(next) => setFrom(next)}
                className="control"
              />
            </Field>
          )}
          <Field className="w-[170px]">
            <FieldLabel className="label">
              {kind === "balance" || kind === "trial" ? "As of" : "To"}
            </FieldLabel>
            <Input
              type="date"
              value={to}
              onValueChange={(next) => setTo(next)}
              className="control"
            />
          </Field>
          <div className="flex flex-wrap gap-2 pb-1">
            {presets().map((one) => (
              <button
                key={one.label}
                type="button"
                className="btn btn-glass btn-small"
                onClick={() => {
                  setFrom(one.from);
                  setTo(one.to);
                }}
              >
                {one.label}
              </button>
            ))}
          </div>
          {exports && (
            <div className="ml-auto flex flex-wrap gap-2 pb-1">
              {(["csv", "xlsx", "pdf"] as const).map((format) => (
                <a
                  key={format}
                  className="btn btn-glass btn-small text-ink no-underline"
                  href={`/api/v1/exports/statements/${kind}?${query}&format=${format}`}
                >
                  <Icon name="download" size={15} />
                  {format === "xlsx" ? "Excel" : format.toUpperCase()}
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
      {data.isError ? (
        <Problem text={messageOf(data.error, "Could not read the statement.")} />
      ) : data.data ? (
        <StatementTable statement={data.data} />
      ) : (
        <Loading />
      )}
    </div>
  );
}

export function StatementTable({ statement }: { statement: Statement }) {
  const c = statement.currency;
  const title = KINDS.find((one) => one.value === statement.kind)?.label ?? "Statement";
  return (
    <section className="glass glass-card flex flex-col gap-1 p-6" aria-label={title}>
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-[22px] font-bold tracking-[-0.02em]">{title}</h2>
        <span className="text-sm text-muted" suppressHydrationWarning>
          {statement.from
            ? `${formatDay(statement.from)} to ${formatDay(statement.to)}`
            : `As of ${formatDay(statement.to)}`}{" "}
          · {c}
        </span>
      </header>
      {statement.hidden && (
        <p className="m-0 mb-2 rounded-[12px] bg-[rgb(var(--bw-fg-rgb)/0.06)] px-4 py-2.5 text-[13px] text-ink">
          Partner capital and draws are left out: you do not read them.
        </p>
      )}
      <table className="w-full border-collapse text-[15px]">
        {statement.sections.map((section) => (
          <tbody key={section.title}>
            <tr>
              <th
                colSpan={2}
                className="pt-4 pb-1 text-left text-[13px] font-semibold tracking-wide text-muted uppercase"
              >
                {section.title}
              </th>
            </tr>
            {section.rows.length === 0 && (
              <tr>
                <td colSpan={2} className="py-1.5 text-muted">
                  Nothing
                </td>
              </tr>
            )}
            {section.rows.map((row) => (
              <tr key={`${row.path}-${row.accountId}`} className="border-t border-line">
                <td className="py-1.5 pr-3">
                  {row.path.split(":").slice(1).join(" · ") || row.path}
                </td>
                <td className="py-1.5 text-right tabular-nums" suppressHydrationWarning>
                  {money(row.minor, c)}
                </td>
              </tr>
            ))}
            <tr className="border-t-2 border-[rgb(var(--bw-fg-rgb)/0.18)]">
              <td className="py-2 font-semibold">Total {section.title.toLowerCase()}</td>
              <td className="py-2 text-right font-semibold tabular-nums" suppressHydrationWarning>
                {money(section.totalMinor, c)}
              </td>
            </tr>
          </tbody>
        ))}
        <tfoot>
          {statement.totals.map((one) => (
            <tr key={one.label}>
              <td className="pt-3 text-[17px] font-bold">{one.label}</td>
              <td
                className={`pt-3 text-right text-[17px] font-bold tabular-nums ${one.label === "Difference" && one.minor !== 0 ? "text-bad" : ""}`}
                suppressHydrationWarning
              >
                {money(one.minor, c)}
              </td>
            </tr>
          ))}
        </tfoot>
      </table>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Receivables

export function ReceivablesPanel({ permissions }: { permissions: ReadonlyArray<string> }) {
  const data = useQuery(orpc.report.aging.queryOptions());
  const queryClient = useQueryClient();
  if (data.isError) {
    return <Problem text={messageOf(data.error, "Could not read what is owed.")} />;
  }
  if (!data.data) {
    return <Loading />;
  }
  const a = data.data;
  const c = a.currency;
  const short = a.invoices.filter((one) => one.short);
  return (
    <div className="flex flex-col gap-4">
      <Card title="What clients owe, by how late">
        <SplitBar
          label="Receivables aging"
          currency={c}
          parts={a.buckets.map((one, index) => ({
            label: one.bucket === "current" ? "Not yet due" : `${one.bucket} days`,
            minor: one.minor,
            color: AGING_COLORS[index],
          }))}
        />
      </Card>
      <Card title="By company">
        {a.companies.length === 0 ? (
          <Empty>Nobody owes you anything.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-sm">
              <thead>
                <tr className="text-left text-[13px] text-muted">
                  <th className="py-1.5 pr-3 font-semibold">Company</th>
                  {a.buckets.map((one) => (
                    <th key={one.bucket} className="py-1.5 text-right font-semibold">
                      {one.bucket === "current" ? "Not due" : one.bucket}
                    </th>
                  ))}
                  <th className="py-1.5 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody>
                {a.companies.map((one) => (
                  <tr key={one.company.id} className="border-t border-line">
                    <td className="py-2 pr-3 font-semibold">{one.company.name}</td>
                    {a.buckets.map((bucket) => (
                      <td
                        key={bucket.bucket}
                        className="py-2 text-right tabular-nums"
                        suppressHydrationWarning
                      >
                        {one.buckets[bucket.bucket] ? money(one.buckets[bucket.bucket], c) : "—"}
                      </td>
                    ))}
                    <td
                      className="py-2 text-right font-semibold tabular-nums"
                      suppressHydrationWarning
                    >
                      {money(one.totalMinor, c)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Short payments">
        {short.length === 0 ? (
          <Empty>No invoice was paid short.</Empty>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {short.map((one, index) => (
              <li
                key={one.id}
                className={`flex flex-wrap items-center gap-3 py-3 ${index > 0 ? "border-t border-line" : ""}`}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <a href={`/money/${one.id}`} className="font-semibold text-ink">
                    INV-{String(one.number ?? 0).padStart(4, "0")} · {one.company}
                  </a>
                  <span className="text-[13px] text-muted" suppressHydrationWarning>
                    Paid {formatMoney(one.paidMinor, one.currency)} of{" "}
                    {formatMoney(one.totalMinor, one.currency)} ·{" "}
                    {formatMoney(one.dueMinor, one.currency)} short
                  </span>
                </span>
                {has(permissions, "receivable.writeoff") && (
                  <SubmitButton
                    className="btn btn-glass btn-small"
                    onSubmit={async () => {
                      await client.invoice.writeOff({
                        id: one.id,
                        reason: "Short payment written off",
                      });
                      await queryClient.invalidateQueries();
                    }}
                  >
                    Write off
                  </SubmitButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Spending: expenses, bills, subscriptions

const expenseWords = {
  submitted: "Waiting",
  approved: "Approved, to reimburse",
  reimbursed: "Reimbursed",
  paid: "Paid",
  rejected: "Rejected",
} as const;

export function SpendingPanel({
  permissions,
  me,
}: {
  permissions: ReadonlyArray<string>;
  me: string;
}) {
  const queryClient = useQueryClient();
  const expenses = useQuery(orpc.expense.list.queryOptions());
  const seesBills = has(permissions, "vendor_bill.manage", "expense.view.all", "ledger.view");
  const bills = useQuery({ ...orpc.bill.list.queryOptions(), enabled: seesBills });
  const subscriptions = useQuery({ ...orpc.subscription.list.queryOptions(), enabled: seesBills });
  const [claiming, setClaiming] = useState(false);
  const approves = has(permissions, "expense.approve");
  const pays = has(permissions, "expense.pay");
  return (
    <div className="flex flex-col gap-4">
      <Card
        title="Expenses"
        actions={
          has(permissions, "expense.submit.own") && !claiming ? (
            <button
              type="button"
              className="btn btn-accent btn-small"
              onClick={() => setClaiming(true)}
            >
              <Icon name="plus" size={16} />
              Claim an expense
            </button>
          ) : null
        }
      >
        {claiming && <ClaimForm onDone={() => setClaiming(false)} />}
        {!expenses.data ? (
          <Loading />
        ) : expenses.data.length === 0 ? (
          <Empty>No expenses claimed yet.</Empty>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {expenses.data.map((one, index) => (
              <li
                key={one.id}
                className={`flex flex-wrap items-center gap-3 py-3 ${index > 0 ? "border-t border-line" : ""}`}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[15px] font-semibold">
                    {one.vendor}
                    {one.description ? (
                      <span className="font-normal text-muted"> · {one.description}</span>
                    ) : null}
                  </span>
                  <span className="text-[13px] text-muted" suppressHydrationWarning>
                    {formatDay(one.spentOn)} · claimed by {one.submittedBy.name} ·{" "}
                    {one.paidBy
                      ? `paid by ${one.paidBy.name}`
                      : `from ${one.paidFrom?.path ?? "a company account"}`}
                    {one.account ? ` · ${one.account.path}` : ""}
                  </span>
                  {one.warning && <span className="text-[13px] text-bad">{one.warning}</span>}
                </span>
                <span className="text-[15px] font-semibold tabular-nums" suppressHydrationWarning>
                  {formatMoney(one.totalMinor, one.currency)}
                </span>
                <span className="inline-flex h-6 items-center rounded-full bg-[rgb(var(--bw-fg-rgb)/0.07)] px-2.5 text-xs font-semibold">
                  {expenseWords[one.status]}
                </span>
                {approves &&
                  one.status === "submitted" &&
                  one.submittedBy.id !== me &&
                  one.paidBy?.id !== me && (
                    <span className="flex gap-2">
                      <SubmitButton
                        className="btn btn-ink btn-small"
                        onSubmit={async () => {
                          await client.expense.approve({ id: one.id });
                          await queryClient.invalidateQueries();
                        }}
                      >
                        Approve
                      </SubmitButton>
                      <SubmitButton
                        className="btn btn-glass btn-small"
                        onSubmit={async () => {
                          await client.expense.reject({
                            id: one.id,
                            reason: "Not a business expense",
                          });
                          await queryClient.invalidateQueries();
                        }}
                      >
                        Reject
                      </SubmitButton>
                    </span>
                  )}
                {pays && one.status === "approved" && (
                  <SubmitButton
                    className="btn btn-glass btn-small"
                    onSubmit={async () => {
                      await client.expense.reimburse({ id: one.id });
                      await queryClient.invalidateQueries();
                    }}
                  >
                    Reimburse
                  </SubmitButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {seesBills && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Vendor bills">
            {!bills.data ? (
              <Loading />
            ) : bills.data.length === 0 ? (
              <Empty>No bills recorded.</Empty>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0">
                {bills.data.map((one, index) => (
                  <li
                    key={one.id}
                    className={`flex flex-wrap items-center gap-3 py-3 ${index > 0 ? "border-t border-line" : ""}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[15px] font-semibold">
                        {one.vendor}
                        {one.number ? ` · ${one.number}` : ""}
                      </span>
                      <span
                        className={`text-[13px] ${one.overdue ? "font-semibold text-bad" : "text-muted"}`}
                        suppressHydrationWarning
                      >
                        {one.status === "paid"
                          ? `Paid ${formatDay(one.paidOn ?? one.dueOn)}`
                          : `Due ${formatDay(one.dueOn)}`}{" "}
                        · {one.account}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums" suppressHydrationWarning>
                      {formatMoney(one.totalMinor, one.currency)}
                    </span>
                    {one.status === "open" && has(permissions, "vendor_bill.manage") && (
                      <SubmitButton
                        className="btn btn-glass btn-small"
                        onSubmit={async () => {
                          await client.bill.pay({ id: one.id });
                          await queryClient.invalidateQueries();
                        }}
                      >
                        Pay
                      </SubmitButton>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Subscriptions">
            {!subscriptions.data ? (
              <Loading />
            ) : subscriptions.data.length === 0 ? (
              <Empty>No subscriptions kept yet.</Empty>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0">
                {subscriptions.data.map((one, index) => (
                  <li
                    key={one.id}
                    className={`flex items-center gap-3 py-3 ${index > 0 ? "border-t border-line" : ""} ${one.active ? "" : "opacity-60"}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[15px] font-semibold">{one.vendor}</span>
                      <span className="text-[13px] text-muted" suppressHydrationWarning>
                        {one.cadence} · next {formatDay(one.nextOn)}
                        {one.paidBy ? ` · on ${one.paidBy}'s card` : ""}
                      </span>
                    </span>
                    <span className="flex flex-col items-end">
                      <span className="font-semibold tabular-nums" suppressHydrationWarning>
                        {formatMoney(one.amountMinor, one.currency)}
                      </span>
                      <span className="text-xs text-muted tabular-nums" suppressHydrationWarning>
                        {formatMoney(one.monthlyMinor, one.currency)} a month
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

function ClaimForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [vendor, setVendor] = useState("");
  const [description, setDescription] = useState("");
  const [spentOn, setSpentOn] = useState(today());
  const [currency, setCurrency] = useState<string>("USD");
  const [amount, setAmount] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-4 rounded-[18px] bg-[rgb(var(--bw-fg-rgb)/0.04)] p-4"
      aria-label="Claim an expense"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field>
          <FieldLabel className="label">Vendor</FieldLabel>
          <Input value={vendor} onValueChange={(next) => setVendor(next)} className="control" />
        </Field>
        <Field>
          <FieldLabel className="label">What for (optional)</FieldLabel>
          <Input
            value={description}
            onValueChange={(next) => setDescription(next)}
            className="control"
          />
        </Field>
        <Field>
          <FieldLabel className="label">Spent on</FieldLabel>
          <Input
            type="date"
            value={spentOn}
            onValueChange={(next) => setSpentOn(next)}
            className="control"
          />
        </Field>
        <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2">
          <Choice
            label="Currency"
            id="claim-currency"
            value={currency}
            options={CURRENCIES.map((one) => ({ value: one, label: one }))}
            onChange={setCurrency}
          />
          <Field>
            <FieldLabel className="label">Amount</FieldLabel>
            <Input
              inputMode="decimal"
              value={amount}
              onValueChange={(next) => setAmount(next)}
              className="control tabular-nums"
            />
          </Field>
        </div>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="label">Receipt (PDF or image)</span>
        <input
          type="file"
          accept="application/pdf,image/*"
          className="control pt-3"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      {error && <Problem text={error} />}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-glass" onClick={onDone}>
          Cancel
        </button>
        <SubmitButton
          className="btn btn-ink"
          onSubmit={async () => {
            setError(null);
            const totalMinor = toMinor(amount, currency);
            if (!vendor.trim() || !totalMinor || !file) {
              setError("Say who was paid, how much, and attach the receipt.");
              return;
            }
            try {
              await client.expense.submit({
                vendor,
                description,
                spentOn,
                currency,
                totalMinor,
                receipt: file,
              });
              await queryClient.invalidateQueries();
              onDone();
            } catch (error_) {
              setError(messageOf(error_, "Could not claim it."));
            }
          }}
        >
          Claim
        </SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------
// Fees and FX by route

export function RoutesPanel() {
  const year = today().slice(0, 4);
  const data = useQuery(
    orpc.report.routes.queryOptions({ input: { from: `${year}-01-01`, to: today() } }),
  );
  if (!data.data) {
    return data.isError ? (
      <Problem text={messageOf(data.error, "Could not read the routes.")} />
    ) : (
      <Loading />
    );
  }
  const c = data.data.currency;
  if (data.data.routes.length === 0) {
    return (
      <Empty>
        No payments this year yet. Record the route and legs of each payment to compare what each
        way of getting paid costs.
      </Empty>
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {data.data.routes.map((one) => (
        <Card key={one.route} title={one.route}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Mini label="Gross" value={money(one.grossMinor, c)} />
            <Mini
              label="Fees"
              value={`${(one.feeBasisPoints / 100).toFixed(2)}%`}
              note={money(one.feesMinor, c)}
            />
            <Mini
              label={one.fxMinor >= 0 ? "FX gain" : "FX loss"}
              value={money(Math.abs(one.fxMinor), c)}
            />
            <Mini label="Landed" value={money(one.netMinor, c)} />
          </div>
          <SplitBar
            label={`What ${one.route} took`}
            currency={c}
            parts={[
              { label: "Landed", minor: one.netMinor, color: "var(--bw-ink)" },
              ...one.fees.map((fee, index) => ({
                label: legLabel(fee.kind),
                minor: fee.minor,
                color: [
                  "rgb(var(--bw-fg-rgb) / 0.55)",
                  "rgb(var(--bw-fg-rgb) / 0.4)",
                  "rgb(var(--bw-fg-rgb) / 0.28)",
                  "rgb(var(--bw-fg-rgb) / 0.18)",
                ][index % 4],
              })),
              {
                label: "Tax withheld",
                minor: one.withheldMinor,
                color: "rgb(var(--bw-fg-rgb) / 0.1)",
              },
            ]}
          />
          {one.rates.length > 0 && (
            <p className="m-0 text-[13px] text-muted">
              Rates used:{" "}
              {one.rates
                .map((rate) => `${rate.from}→${rate.to} ${rate.rate} on ${rate.on}`)
                .join(", ")}
            </p>
          )}
          <p className="m-0 text-[13px] text-muted">
            {one.payments} {one.payments === 1 ? "payment" : "payments"} this year
          </p>
        </Card>
      ))}
    </div>
  );
}

const legLabel = (kind: string) =>
  Object.entries(legWords).find(([key]) => key === kind)?.[1] ?? kind;

function Mini({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col rounded-[14px] bg-[rgb(var(--bw-fg-rgb)/0.04)] px-3 py-2.5">
      <span className="text-xs font-semibold text-muted">{label}</span>
      <span className="text-[17px] font-bold tabular-nums" suppressHydrationWarning>
        {value}
      </span>
      {note && (
        <span className="text-xs text-muted tabular-nums" suppressHydrationWarning>
          {note}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// People costs

export function PeoplePanel() {
  const data = useQuery(orpc.report.people.queryOptions());
  const settings = useQuery(orpc.finance.settings.queryOptions());
  if (!data.data || !settings.data) {
    return data.isError ? (
      <Problem text={messageOf(data.error, "Could not read people costs.")} />
    ) : (
      <Loading />
    );
  }
  const c = settings.data.baseCurrency;
  const p = data.data;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Figure
          label="Owed to members"
          value={money(
            p.owedToMembers.reduce((sum, one) => sum + one.minor, 0),
            c,
          )}
        />
        <Figure label="Commission this year" value={money(p.commissionThisYearMinor, c)} />
        <Figure label="Commission payable" value={money(p.commissionPayableMinor, c)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="To reimburse">
          {p.owedToMembers.length === 0 ? (
            <Empty>Nobody is owed anything.</Empty>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {p.owedToMembers.map((one, index) => (
                <li
                  key={`${one.memberId}-${one.name}`}
                  className={`flex justify-between py-2.5 ${index > 0 ? "border-t border-line" : ""}`}
                >
                  <span className="font-semibold">{one.name}</span>
                  <span className="tabular-nums" suppressHydrationWarning>
                    {money(one.minor, c)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Payouts this year">
          {p.payouts.length === 0 ? (
            <Empty>No payouts yet.</Empty>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {p.payouts.map((one, index) => (
                <li
                  key={`${one.on}-${index}`}
                  className={`flex justify-between gap-3 py-2.5 ${index > 0 ? "border-t border-line" : ""}`}
                >
                  <span className="flex flex-col">
                    <span className="font-semibold">{one.payee || "A member"}</span>
                    <span className="text-[13px] text-muted">
                      {formatDay(one.on)} · {one.memo}
                    </span>
                  </span>
                  <span className="tabular-nums" suppressHydrationWarning>
                    {money(one.minor, c)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card title="Partners' capital and draws">
        {p.partners === null ? (
          <Empty>Kept separate: only people who read partner capital and draws see these.</Empty>
        ) : p.partners.length === 0 ? (
          <Empty>No equity accounts yet.</Empty>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {p.partners.map((one, index) => (
              <li
                key={one.path}
                className={`flex justify-between py-2.5 ${index > 0 ? "border-t border-line" : ""}`}
              >
                <span>{one.path}</span>
                <span className="tabular-nums" suppressHydrationWarning>
                  {money(one.minor, c)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Targets

export function TargetsPanel({ permissions }: { permissions: ReadonlyArray<string> }) {
  const queryClient = useQueryClient();
  const data = useQuery(orpc.report.target.queryOptions());
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!data.data) {
    return data.isError ? (
      <Problem text={messageOf(data.error, "Could not read the target.")} />
    ) : (
      <Loading />
    );
  }
  const t = data.data;
  return (
    <div className="flex flex-col gap-4">
      <TargetCard target={t} />
      {has(permissions, "targets.manage") && (
        <Card title={`Set ${t.year}'s target`}>
          <div className="flex flex-wrap items-end gap-3">
            <Field className="w-[240px]">
              <FieldLabel className="label">Gross revenue ({t.currency})</FieldLabel>
              <Input
                inputMode="decimal"
                value={amount}
                placeholder={t.targetMinor ? toMajorText(t.targetMinor, t.currency) : ""}
                onValueChange={(next) => setAmount(next)}
                className="control tabular-nums"
              />
            </Field>
            <SubmitButton
              className="btn btn-ink"
              onSubmit={async () => {
                setError(null);
                const amountMinor = toMinor(amount, t.currency);
                if (!amountMinor) {
                  setError("Write the target as a number above zero.");
                  return;
                }
                await client.target.set({ year: t.year, amountMinor });
                setAmount("");
                await queryClient.invalidateQueries();
              }}
            >
              Save target
            </SubmitButton>
          </div>
          {error && <Problem text={error} />}
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Ledger: accounts, entries, months, rates, tax

export function LedgerPanel({ permissions }: { permissions: ReadonlyArray<string> }) {
  const queryClient = useQueryClient();
  const accounts = useQuery({
    ...orpc.ledger.accounts.list.queryOptions(),
    enabled: has(permissions, "ledger.view", "ledger.accounts.manage"),
  });
  const entries = useQuery({
    ...orpc.ledger.entries.list.queryOptions({ input: { limit: 30 } }),
    enabled: has(permissions, "ledger.view"),
  });
  const periods = useQuery({
    ...orpc.period.list.queryOptions(),
    enabled: has(permissions, "ledger.view", "period.close"),
  });
  const rates = useQuery({
    ...orpc.fx.list.queryOptions(),
    enabled: has(permissions, "ledger.view", "fx.rates.manage"),
  });
  const settings = useQuery(orpc.finance.settings.queryOptions());
  const tax = useQuery({
    ...orpc.tax.summary.queryOptions(),
    enabled: has(permissions, "ledger.view", "tax.manage"),
  });
  const [error, setError] = useState<string | null>(null);
  const c = settings.data?.baseCurrency ?? "USD";
  return (
    <div className="flex flex-col gap-4">
      {error && <Problem text={error} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Chart of accounts">
          {!accounts.data ? (
            <Loading />
          ) : accounts.data.length === 0 ? (
            <Empty>No accounts yet.</Empty>
          ) : (
            <ul className="m-0 flex max-h-[520px] list-none flex-col overflow-y-auto p-0">
              {accounts.data.map((one, index) => (
                <li
                  key={one.id}
                  className={`flex items-baseline justify-between gap-3 py-2 ${index > 0 ? "border-t border-line" : ""}`}
                  style={{ paddingLeft: `${(one.path.split(":").length - 2) * 14}px` }}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-semibold">
                      {one.path}
                      {one.sensitive && (
                        <span className="ml-2 rounded-full bg-[rgb(var(--bw-fg-rgb)/0.08)] px-2 py-0.5 text-[11px] font-semibold">
                          sensitive
                        </span>
                      )}
                      {one.receiptRequired && (
                        <span className="ml-2 rounded-full bg-[rgb(var(--bw-fg-rgb)/0.07)] px-2 py-0.5 text-[11px] font-semibold text-ink">
                          receipt
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="text-sm tabular-nums" suppressHydrationWarning>
                    {money(one.baseMinor, c)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Months">
          {!periods.data ? (
            <Loading />
          ) : (
            <ul className="m-0 flex max-h-[520px] list-none flex-col overflow-y-auto p-0">
              {periods.data.map((one, index) => (
                <li
                  key={one.month}
                  className={`flex flex-wrap items-center gap-3 py-2.5 ${index > 0 ? "border-t border-line" : ""}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-semibold">
                      {one.month} {one.closed && <Icon name="lock" size={13} />}
                    </span>
                    <span className="text-[13px] text-muted">
                      {one.entries} entries
                      {one.checks.missingReceipts > 0
                        ? ` · ${one.checks.missingReceipts} missing receipts`
                        : ""}
                      {one.sha256 ? ` · ${one.sha256.slice(0, 12)}…` : ""}
                      {one.changed ? " · changed since closing" : ""}
                    </span>
                  </span>
                  {!one.closed &&
                    one.month < today().slice(0, 7) &&
                    has(permissions, "period.close") && (
                      <SubmitButton
                        className="btn btn-glass btn-small"
                        onSubmit={async () => {
                          try {
                            await client.period.close({ month: one.month });
                            await queryClient.invalidateQueries();
                          } catch (error_) {
                            setError(messageOf(error_, "Could not close it."));
                          }
                        }}
                      >
                        Close
                      </SubmitButton>
                    )}
                  {one.closed && has(permissions, "period.reopen") && (
                    <SubmitButton
                      className="btn btn-glass btn-small"
                      onSubmit={async () => {
                        const reason = globalThis.prompt?.("Why reopen it? This is kept.") ?? "";
                        if (!reason.trim()) {
                          return;
                        }
                        try {
                          await client.period.reopen({ month: one.month, reason });
                          await queryClient.invalidateQueries();
                        } catch (error_) {
                          setError(messageOf(error_, "Could not reopen it."));
                        }
                      }}
                    >
                      Reopen
                    </SubmitButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card
        title="Journal"
        actions={
          <span className="flex flex-wrap gap-2">
            {has(permissions, "reports.export") &&
              has(permissions, "ledger.view.equity") &&
              (["ledger", "csv", "xlsx"] as const).map((format) => (
                <a
                  key={format}
                  className="btn btn-glass btn-small text-ink no-underline"
                  href={`/api/v1/exports/journal?format=${format}`}
                >
                  <Icon name="download" size={15} />
                  {format === "ledger" ? "ledger-cli" : format === "xlsx" ? "Excel" : "CSV"}
                </a>
              ))}
            {has(permissions, "ledger.post") && has(permissions, "ledger.accounts.manage") && (
              <ImportButton onError={setError} />
            )}
          </span>
        }
      >
        {!entries.data ? (
          <Loading />
        ) : entries.data.length === 0 ? (
          <Empty>Nothing posted yet.</Empty>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {entries.data.map((one, index) => (
              <li
                key={one.id}
                className={`flex flex-col gap-1 py-3 ${index > 0 ? "border-t border-line" : ""}`}
              >
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <span className="text-[13px] font-semibold text-muted tabular-nums">
                    {one.code ?? "—"}
                  </span>
                  <span className="text-[13px] text-muted">{formatDay(one.postedOn)}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{one.memo}</span>
                  {one.missingReceipt && (
                    <span className="rounded-full bg-[rgb(var(--bw-wait-rgb)/0.18)] px-2 py-0.5 text-[11px] font-semibold text-wait">
                      needs a receipt
                    </span>
                  )}
                  {one.receipts.length > 0 && (
                    <span className="text-[12px] text-muted">
                      {one.receipts.length} receipt{one.receipts.length === 1 ? "" : "s"}
                    </span>
                  )}
                </span>
                <span className="grid gap-x-4 text-[13px] sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                  {one.lines.map((line, at) => (
                    <span key={at} className="contents">
                      <span className={`truncate ${line.amountMinor < 0 ? "pl-6" : ""}`}>
                        {line.path}
                      </span>
                      <span className="text-right text-muted tabular-nums" suppressHydrationWarning>
                        {line.currency === c ? "" : formatMoney(line.amountMinor, line.currency)}
                      </span>
                      <span className="text-right tabular-nums" suppressHydrationWarning>
                        {money(line.baseMinor, c)}
                      </span>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Exchange rates, in ${c}`}>
          {has(permissions, "fx.rates.manage") && <RateForm />}
          {!rates.data ? (
            <Loading />
          ) : rates.data.length === 0 ? (
            <Empty>No rates yet. A foreign invoice needs one.</Empty>
          ) : (
            <ul className="m-0 flex list-none flex-col p-0">
              {rates.data.slice(0, 12).map((one, index) => (
                <li
                  key={one.id}
                  className={`flex justify-between py-2 text-sm ${index > 0 ? "border-t border-line" : ""}`}
                >
                  <span>
                    {one.currency} · {formatDay(one.on)}
                  </span>
                  <span className="tabular-nums">
                    {Number(one.rate).toLocaleString(undefined, { maximumFractionDigits: 6 })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Tax">
          {!tax.data ? (
            <Loading />
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-3 gap-2">
                <Mini label="To deposit" value={money(tax.data.withholdingPayableMinor, c)} />
                <Mini
                  label="Withheld by clients"
                  value={money(tax.data.withheldByClientsMinor, c)}
                />
                <Mini label="Advance tax" value={money(tax.data.advanceTaxMinor, c)} />
              </div>
              {tax.data.upcoming.length > 0 && (
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                  {tax.data.upcoming.slice(0, 5).map((one) => (
                    <li key={`${one.key}-${one.dueOn}`} className="flex justify-between gap-3">
                      <span>{one.label}</span>
                      <span className="text-muted">{formatDay(one.dueOn)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="m-0 text-xs text-muted">
                {tax.data.pack
                  ? tax.data.pack.notice
                  : "No tax pack chosen. Not tax advice either way."}
              </p>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

/** Imports ledger-cli journals: pick the main file and the files it includes together. */
function ImportButton({ onError }: { onError: (message: string | null) => void }) {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<string | null>(null);
  const importFiles = async (picked: Array<File>) => {
    onError(null);
    if (picked.length === 0) {
      return;
    }
    try {
      const files = await Promise.all(
        picked.map(async (one) => ({
          name: one.webkitRelativePath || one.name,
          text: await one.text(),
        })),
      );
      const main =
        files.find((one) => /(^|\/)main\.journal$/.test(one.name))?.name ?? files[0].name;
      const done = await client.ledger.import.journal({ files, main });
      setResult(`${done.posted} imported, ${done.alreadyThere} already there`);
      if (done.problems.length > 0) {
        onError(done.problems.slice(0, 5).join(" "));
      }
      await queryClient.invalidateQueries();
    } catch (error) {
      onError(messageOf(error, "Could not import it."));
    }
  };
  return (
    <label className="btn btn-glass btn-small cursor-pointer">
      <Icon name="plus" size={15} />
      {result ?? "Import ledger-cli"}
      <input
        type="file"
        multiple
        accept=".journal,.ledger,.hledger,.txt"
        className="sr-only"
        onChange={(event) => {
          void importFiles([...(event.target.files ?? [])]);
        }}
      />
    </label>
  );
}

function RateForm() {
  const queryClient = useQueryClient();
  const [currency, setCurrency] = useState("USD");
  const [rate, setRate] = useState("");
  const [on, setOn] = useState(today());
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[100px_minmax(0,1fr)_150px_auto] items-end gap-2">
        <Choice
          label="Currency"
          id="rate-currency"
          value={currency}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
        <Field>
          <FieldLabel className="label">Rate</FieldLabel>
          <Input
            inputMode="decimal"
            value={rate}
            onValueChange={(next) => setRate(next)}
            className="control tabular-nums"
          />
        </Field>
        <Field>
          <FieldLabel className="label">On</FieldLabel>
          <Input type="date" value={on} onValueChange={(next) => setOn(next)} className="control" />
        </Field>
        <SubmitButton
          className="btn btn-ink mb-0.5"
          onSubmit={async () => {
            setError(null);
            try {
              await client.fx.set({ currency, rate: rate.trim(), on });
              setRate("");
              await queryClient.invalidateQueries();
            } catch (error_) {
              setError(messageOf(error_, "Could not set the rate."));
            }
          }}
        >
          Set
        </SubmitButton>
      </div>
      {error && <Problem text={error} />}
    </div>
  );
}
