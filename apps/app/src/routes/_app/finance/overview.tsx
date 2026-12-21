// The finance overview (docs/ux/README.md section 9; G O): cash today as the big figure, what is
// owed each way, cash by account, the last twelve months as a table and the year against its
// target. Fees and FX shows what each payment route cost; People what members are owed and paid.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import {
  AccountPath,
  amount,
  ChoiceField,
  CURRENCIES,
  FinanceThread,
  FormDialog,
  fullDay,
  icon,
  messageOf,
  monthName,
  PeriodButton,
  periodPresets,
  TableSkeleton,
  TextField,
  todayIso,
  toMajorText,
  toMinor,
  useBooks,
  useMay,
} from "#/components/finance/common.tsx";
import type { Period } from "#/components/finance/common.tsx";
import { useKeys } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Button, ButtonLink } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { BigFigure, EmptyState } from "#/ui/content.tsx";
import { PageHeader } from "#/ui/pane.tsx";
import { toast } from "#/ui/toast.tsx";

const VIEWS = ["summary", "fees", "people"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = {
  summary: "Summary",
  fees: "Fees and FX",
  people: "People",
};

export const Route = createFileRoute("/_app/finance/overview")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ view: z.enum(VIEWS).optional() }),
  loader: ({ context }) => context.queryClient.prefetchQuery(orpc.report.overview.queryOptions()),
  head: () => ({ meta: [{ title: "Finance overview · Basewyse" }] }),
  component: OverviewPage,
});

type Overview = Awaited<ReturnType<typeof client.report.overview>>;

function OverviewPage() {
  const navigate = useNavigate({ from: "/finance/overview" });
  const search = Route.useSearch();
  const view: View = search.view ?? "summary";
  const [dialog, setDialog] = useState<ReactNode>(null);
  const setView = (next: View) =>
    void navigate({ search: { view: next === "summary" ? undefined : next } });
  useKeys(
    VIEWS.map((one, index) => ({
      id: `finance-overview.${one}`,
      keys: `alt+${index + 1}`,
      title: `Finance overview: ${VIEW_WORDS[one]}`,
      group: "View",
      run: () => setView(one),
    })),
  );
  return (
    <>
      <PageHeader
        thread={<FinanceThread page="finance-overview" />}
        views={
          <Capsules
            label="Overview"
            value={view}
            onChange={setView}
            items={VIEWS.map((one) => ({ value: one, label: VIEW_WORDS[one] }))}
          />
        }
      />
      <div className="@container h-full overflow-auto">
        {view === "fees" ? (
          <Fees />
        ) : view === "people" ? (
          <People />
        ) : (
          <Summary setDialog={setDialog} />
        )}
      </div>
      {dialog}
    </>
  );
}

// ---- Summary ------------------------------------------------------------------------------------

function Summary({ setDialog }: { setDialog: (node: ReactNode) => void }) {
  const router = useRouter();
  const { may } = useMay();
  const { settings } = useBooks();
  const data = useQuery(orpc.report.overview.queryOptions());
  const close = () => setDialog(null);
  const setTarget = (target: Overview["target"]) =>
    setDialog(<TargetDialog target={target} onClose={close} />);
  const setUp = () => setDialog(<SetUpDialog onClose={close} />);
  const needsSetUp = Boolean(settings && !settings.baseFixed && may("ledger.accounts.manage"));

  useKeys([
    {
      id: "finance-overview.target",
      keys: "shift+t",
      title: "Set this year’s revenue target",
      group: "Finance",
      icon: icon("star"),
      enabled: Boolean(data.data && may("targets.manage")),
      run: () => data.data && setTarget(data.data.target),
    },
    {
      id: "finance-overview.setup",
      title: "Set up the books",
      group: "Finance",
      icon: icon("settings"),
      enabled: needsSetUp,
      run: setUp,
    },
  ]);

  if (data.isPending) {
    return <TableSkeleton rows={10} figure />;
  }
  if (data.isError) {
    return (
      <EmptyState next={<Button onClick={() => void data.refetch()}>Try again</Button>}>
        Couldn’t work out the figures. {messageOf(data.error, "")}
      </EmptyState>
    );
  }
  const o = data.data;
  const c = o.baseCurrency;
  const go = (to: "/finance/receivables" | "/finance/spending" | "/finance/statements") =>
    void router.navigate({ to });
  return (
    <div className="pb-28">
      {needsSetUp && (
        <div className="mx-[22px] mt-4 flex flex-wrap items-center gap-3 rounded-[18px] bg-tint px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">
            The books aren’t set up yet: choose the base currency and the chart of accounts.
          </span>
          <Button size="md" onClick={setUp}>
            Set up the books
          </Button>
        </div>
      )}
      <section className="px-[22px] pt-5 pb-4" aria-label="Cash">
        <BigFigure
          value={amount(o.cashTotalMinor, c, { whole: true })}
          label={`cash today, ${fullDay(o.asOf)}`}
        />
        <dl className="m-0 mt-5 flex flex-wrap gap-x-10 gap-y-3">
          <Fig
            label="Owed to us"
            value={amount(o.owedToUsMinor, c, { whole: true })}
            note={
              o.overdueMinor > 0 ? `${amount(o.overdueMinor, c, { whole: true })} late` : undefined
            }
            bad={o.overdueMinor > 0}
            onClick={() => go("/finance/receivables")}
          />
          <Fig
            label="We owe"
            value={amount(o.owedByUsMinor, c, { whole: true })}
            note="Payables and commission"
            onClick={() => go("/finance/spending")}
          />
          <Fig
            label="Owed to members"
            value={amount(o.owedToMembersMinor, c)}
            onClick={() =>
              void router.navigate({ to: "/finance/overview", search: { view: "people" } })
            }
          />
          <Fig
            label="Tax to deposit"
            value={amount(o.taxPayableMinor, c, { whole: true })}
            onClick={() => go("/finance/statements")}
          />
        </dl>
      </section>

      {o.cash.length > 0 && (
        <div
          className="bw-table mt-2 [--cols:minmax(0,1fr)_minmax(0,220px)_minmax(130px,auto)] @max-[640px]:[--cols:minmax(0,1fr)_auto]"
          aria-label="Cash by account"
        >
          <div className="tr th">
            <span>Cash by account</span>
            <span className="@max-[640px]:hidden">Held in</span>
            <span className="num">{c}</span>
          </div>
          {o.cash.map((one) => (
            <div key={one.id} className="tr">
              <span className="c">
                <AccountPath path={one.path} />
              </span>
              <span className="c muted @max-[640px]:hidden">
                {one.amounts.length === 1 && one.amounts[0].currency === c
                  ? ""
                  : one.amounts
                      .map((held) => amount(held.minor, held.currency, { whole: true }))
                      .join(" · ")}
              </span>
              <span className="num">{amount(one.baseMinor, c)}</span>
            </div>
          ))}
        </div>
      )}

      <Target
        target={o.target}
        onSet={may("targets.manage") ? () => setTarget(o.target) : undefined}
      />

      <div
        className="bw-table mt-8 [--cols:minmax(0,1fr)_minmax(110px,auto)_minmax(110px,auto)_minmax(110px,auto)] @max-[640px]:[--cols:minmax(96px,1fr)_auto_auto]"
        aria-label="The last twelve months"
      >
        <div className="tr th">
          <span>Month</span>
          <span className="num">Income</span>
          <span className="num @max-[640px]:hidden">Expenses</span>
          <span className="num">Profit</span>
        </div>
        {[...o.months].reverse().map((one) => (
          <div key={one.month} className="tr">
            <span className="c">{monthName(one.month)}</span>
            <span className="num">{amount(one.incomeMinor, c, { whole: true })}</span>
            <span className="num muted @max-[640px]:hidden">
              {amount(one.expensesMinor, c, { whole: true })}
            </span>
            <span className={`num ${one.profitMinor < 0 ? "bad" : ""}`}>
              {amount(one.profitMinor, c, { whole: true })}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Fig({
  label,
  value,
  note,
  bad = false,
  onClick,
}: {
  label: string;
  value: string;
  note?: string;
  bad?: boolean;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="m-0 font-mono text-[19px] font-medium tracking-[-0.01em] tabular-nums">
        {value}
        {note && (
          <span className={`ml-2 font-sans text-sm ${bad ? "text-bad" : "text-muted"}`}>
            {note}
          </span>
        )}
      </dd>
    </>
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className="flex cursor-pointer flex-col items-start gap-1 rounded-[12px] border-0 bg-transparent p-0 text-left font-[inherit] text-ink"
    >
      {inner}
    </button>
  ) : (
    <div className="flex flex-col gap-1">{inner}</div>
  );
}

function Target({ target, onSet }: { target: Overview["target"]; onSet?: () => void }) {
  const c = target.currency;
  const share = target.targetMinor ? Math.min(target.actualMinor / target.targetMinor, 1) : 0;
  return (
    <section className="mt-8 px-[22px]" aria-label={`Revenue against target, ${target.year}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="m-0 text-sm font-semibold">Revenue in {target.year}</h2>
        <span className="font-mono text-sm tabular-nums">
          {amount(target.actualMinor, c, { whole: true })}
          {target.targetMinor !== null && (
            <span className="text-muted"> of {amount(target.targetMinor, c, { whole: true })}</span>
          )}
        </span>
        <span className="flex-1" />
        {onSet && (
          <Button size="md" keys="shift+t" onClick={onSet}>
            {target.targetMinor === null ? "Set a target" : "Change target"}
          </Button>
        )}
      </div>
      {target.targetMinor !== null && (
        <>
          <div
            className="mt-3 h-2 overflow-hidden rounded-full bg-tint"
            role="img"
            aria-label={`${Math.round(share * 100)}% reached`}
          >
            <div className="h-full rounded-full bg-good" style={{ width: `${share * 100}%` }} />
          </div>
          <p className="m-0 mt-2 text-sm text-muted">
            {Math.round(share * 100)}% reached
            {target.neededPerMonthMinor
              ? ` · ${amount(target.neededPerMonthMinor, c, { whole: true })} a month needed for the ${target.monthsLeft} months left`
              : ` · ${target.monthsLeft} months left`}
          </p>
        </>
      )}
      {target.missingRate && (
        <p className="m-0 mt-2 text-sm text-bad">
          Some payments couldn’t be converted into {c}: set its exchange rate in the ledger.
        </p>
      )}
    </section>
  );
}

function TargetDialog({ target, onClose }: { target: Overview["target"]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const c = target.currency;
  const [value, setValue] = useState(
    target.targetMinor === null ? "" : toMajorText(target.targetMinor, c),
  );
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.report.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.target.key() }),
    ]);
  return (
    <FormDialog
      title={`Revenue target for ${target.year}`}
      sub={`Gross revenue in ${c} for the whole year.`}
      submit="Set target"
      onClose={onClose}
      onSubmit={async () => {
        const amountMinor = toMinor(value, c);
        if (!amountMinor) {
          return "Write the target as an amount.";
        }
        try {
          await client.target.set({ year: target.year, amountMinor });
          await refresh();
          const before = target.targetMinor;
          toast({
            message: `Target for ${target.year}: ${amount(amountMinor, c, { whole: true })}`,
            undo:
              before === null
                ? undefined
                : async () => {
                    await client.target.set({ year: target.year, amountMinor: before });
                    await refresh();
                  },
          });
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t set it.");
        }
      }}
    >
      <TextField
        label={`Target, ${c}`}
        inputMode="decimal"
        value={value}
        onChange={setValue}
        autoFocus
      />
    </FormDialog>
  );
}

function SetUpDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { base: current } = useBooks();
  const [base, setBase] = useState<string>(current);
  const [reporting, setReporting] = useState<string>(current);
  const [country, setCountry] = useState<"none" | "PK">("none");
  const currencies = CURRENCIES.map((one) => ({ value: one, label: one }));
  return (
    <FormDialog
      title="Set up the books"
      sub="The base currency is fixed once the first entry posts. Not tax advice either way."
      submit="Set up"
      onClose={onClose}
      onSubmit={async () => {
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
          toast("The books are set up");
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t set them up.");
        }
      }}
    >
      <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
        <ChoiceField label="Base currency" value={base} options={currencies} onChange={setBase} />
        <ChoiceField
          label="Reports in"
          value={reporting}
          options={currencies}
          onChange={setReporting}
        />
        <ChoiceField
          label="Tax pack"
          value={country}
          options={[
            { value: "none", label: "None" },
            { value: "PK", label: "Pakistan" },
          ]}
          onChange={setCountry}
        />
      </div>
    </FormDialog>
  );
}

// ---- Fees and FX --------------------------------------------------------------------------------

function Fees() {
  const year = periodPresets().find((one) => one.id === "year");
  const [period, setPeriod] = useState<Period>(() => ({
    from: year?.from ?? `${todayIso().slice(0, 4)}-01-01`,
    to: todayIso(),
  }));
  const routes = useQuery(orpc.report.routes.queryOptions({ input: period }));
  const c = routes.data?.currency ?? "USD";
  const rows = routes.data?.routes ?? [];
  return (
    <div className="pb-28">
      <div className="flex items-center gap-3 px-[22px] pt-4 pb-3">
        <PeriodButton value={period} onChange={setPeriod} />
      </div>
      {routes.isPending ? (
        <TableSkeleton rows={6} />
      ) : routes.isError ? (
        <EmptyState next={<Button onClick={() => void routes.refetch()}>Try again</Button>}>
          Couldn’t work out the fees. {messageOf(routes.error, "")}
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState>No payments came in over this period.</EmptyState>
      ) : (
        <div
          className="bw-table [--cols:minmax(0,1fr)_60px_repeat(5,minmax(96px,auto))_64px] @max-[760px]:[--cols:minmax(0,1fr)_auto_auto_auto]"
          aria-label="Fees and FX by route"
        >
          <div className="tr th">
            <span>Route</span>
            <span className="num @max-[760px]:hidden">Paid</span>
            <span className="num">Gross</span>
            <span className="num">Fees</span>
            <span className="num @max-[760px]:hidden">Withheld</span>
            <span className="num @max-[760px]:hidden">FX</span>
            <span className="num">Net</span>
            <span className="num @max-[760px]:hidden">Fee %</span>
          </div>
          {rows.map((one) => (
            <div key={one.route} className="tr">
              <span className="c">
                {one.route}
                {one.fees.length > 0 && (
                  <span className="faint">
                    {" "}
                    ·{" "}
                    {one.fees
                      .map((fee) => `${fee.kind} ${amount(fee.minor, c, { whole: true })}`)
                      .join(", ")}
                  </span>
                )}
              </span>
              <span className="num muted @max-[760px]:hidden">{one.payments}</span>
              <span className="num">{amount(one.grossMinor, c, { whole: true })}</span>
              <span className="num bad">{amount(one.feesMinor, c, { whole: true })}</span>
              <span className="num muted @max-[760px]:hidden">
                {amount(one.withheldMinor, c, { whole: true })}
              </span>
              <span className={`num @max-[760px]:hidden ${one.fxMinor < 0 ? "bad" : ""}`}>
                {amount(one.fxMinor, c, { whole: true })}
              </span>
              <span className="num">{amount(one.netMinor, c, { whole: true })}</span>
              <span className="num muted @max-[760px]:hidden">
                {(one.feeBasisPoints / 100).toFixed(1)}%
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- People -------------------------------------------------------------------------------------

function People() {
  const thisYear = Number(todayIso().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const people = useQuery(orpc.report.people.queryOptions({ input: { year } }));
  const { may } = useMay();
  const { base: c } = useBooks();
  const data = people.data;
  return (
    <div className="pb-28">
      <div className="flex flex-wrap items-center justify-between gap-3 px-[22px] pt-4 pb-3">
        <p className="m-0 text-sm text-muted">Current balances from linked liability accounts.</p>
        {may("ledger.accounts.manage") && (
          <ButtonLink to="/finance/ledger" search={{ view: "member-liabilities" }}>
            Review member liabilities
          </ButtonLink>
        )}
      </div>
      {people.isPending ? (
        <TableSkeleton rows={8} />
      ) : people.isError || !data ? (
        <EmptyState next={<Button onClick={() => void people.refetch()}>Try again</Button>}>
          Couldn’t work out what people are owed. {messageOf(people.error, "")}
        </EmptyState>
      ) : (
        <>
          <div
            className="bw-table [--cols:minmax(0,1fr)_minmax(130px,auto)]"
            aria-label="Owed to members"
          >
            <div className="tr th">
              <span>Owed to members</span>
              <span className="num">{c}</span>
            </div>
            {data.owedToMembers.length === 0 ? (
              <div className="tr">
                <span className="c muted">No linked member balances.</span>
                <span />
              </div>
            ) : (
              data.owedToMembers.map((one) => (
                <div key={one.memberId ?? one.name} className="tr">
                  <span className="c">{one.name}</span>
                  <span className="num">{amount(one.minor, c)}</span>
                </div>
              ))
            )}
            <div className="tr font-semibold">
              <span className="c">Total owed to members</span>
              <span className="num">
                {amount(
                  data.owedToMembers.reduce((sum, one) => sum + one.minor, 0),
                  c,
                )}
              </span>
            </div>
          </div>
          <div className="mt-8 px-[22px] pb-3">
            <Capsules
              label="Year"
              value={String(year)}
              onChange={(next) => setYear(Number(next))}
              items={[thisYear - 2, thisYear - 1, thisYear].map((one) => ({
                value: String(one),
                label: String(one),
              }))}
            />
          </div>
          <div
            className="bw-table [--cols:minmax(0,1fr)_minmax(130px,auto)]"
            aria-label="Commission"
          >
            <div className="tr">
              <span className="c">Commission expensed in {year}</span>
              <span className="num">{amount(data.commissionThisYearMinor, c)}</span>
            </div>
            <div className="tr">
              <span className="c">Commission still to pay</span>
              <span className={`num ${data.commissionPayableMinor > 0 ? "bad" : ""}`}>
                {amount(data.commissionPayableMinor, c)}
              </span>
            </div>
          </div>
          {data.partners && data.partners.length > 0 && (
            <div
              className="bw-table mt-8 [--cols:minmax(0,1fr)_minmax(130px,auto)]"
              aria-label="Partners"
            >
              <div className="tr th">
                <span>Partner capital and draws</span>
                <span className="num">{c}</span>
              </div>
              {data.partners.map((one) => (
                <div key={one.path} className="tr">
                  <span className="c">
                    <AccountPath path={one.path} />
                  </span>
                  <span className="num">{amount(one.minor, c)}</span>
                </div>
              ))}
            </div>
          )}
          <div
            className="bw-table mt-8 [--cols:90px_minmax(0,180px)_minmax(0,1fr)_minmax(110px,auto)] @max-[640px]:[--cols:minmax(0,1fr)_auto]"
            aria-label="Payouts"
          >
            <div className="tr th">
              <span className="@max-[640px]:hidden">On</span>
              <span>Payouts in {year}</span>
              <span className="@max-[640px]:hidden">For</span>
              <span className="num">{c}</span>
            </div>
            {data.payouts.length === 0 ? (
              <div className="tr">
                <span className="c muted col-span-full">No payouts this year.</span>
              </div>
            ) : (
              data.payouts.map((one, index) => (
                <div key={index} className="tr">
                  <span className="c muted @max-[640px]:hidden">{fullDay(one.on)}</span>
                  <span className="c">{one.payee}</span>
                  <span className="c muted @max-[640px]:hidden">{one.memo}</span>
                  <span className="num">{amount(one.minor, c)}</span>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
