// The ledger (docs/ux/README.md section 9 "Ledger and statements", frame 09; G L): the journal as a
// true table grouped by month, each month with its cash in and out and a lock once closed; each
// entry a focus capsule over its lines. Space peeks an entry. Accounts is the chart as a tree with
// balances and the exchange rates; Trial balance proves debits equal credits on a day. The rail
// keeps cash today, whether the books balance, the balances by kind and this month's figures.
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import {
  ACCOUNT_KINDS,
  AccountPath,
  accountChoice,
  accountLabel,
  accountOptions,
  amount,
  ChoiceField,
  FinanceThread,
  FormDialog,
  fullDay,
  icon,
  messageOf,
  monthName,
  PeriodButton,
  shortDay,
  TableSkeleton,
  TextField,
  todayIso,
  toMinor,
  useBooks,
  useMay,
  CURRENCIES,
} from "#/components/finance/common.tsx";
import type { Period } from "#/components/finance/common.tsx";
import { MemberLiabilities } from "#/components/finance/member-liabilities.tsx";
import { Reconciliation } from "#/components/finance/reconciliation.tsx";
import { count } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { BigFigure, EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { GroupHeader, PropRow, Rail, RailLabel } from "#/ui/list.tsx";
import { contextMenu, openMenu } from "#/ui/menu.tsx";
import type { MenuAction, MenuEntry } from "#/ui/menu.tsx";
import { Dock, PageHeader, Peek, Sheet } from "#/ui/pane.tsx";
import { toast } from "#/ui/toast.tsx";

const VIEWS = ["journal", "accounts", "trial", "member-liabilities", "reconciliation"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = {
  journal: "Journal",
  accounts: "Accounts",
  trial: "Trial balance",
  "member-liabilities": "Member liabilities",
  reconciliation: "Reconciliation",
};
const RECONCILIATION_WORDS: Record<Entry["reconciliation"], string> = {
  not_applicable: "No cash postings",
  unmatched: "Unmatched",
  partial: "Partially matched",
  matched: "Matched",
};

export const Route = createFileRoute("/_app/finance/ledger")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    view: z.enum(VIEWS).optional(),
    /** Only the entries that touch this account. */
    account: z.uuid().optional(),
  }),
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.prefetchQuery(orpc.ledger.accounts.list.queryOptions()),
      context.queryClient.prefetchQuery(orpc.period.list.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Ledger · Basewyse" }] }),
  component: LedgerPage,
});

type Account = Awaited<ReturnType<typeof client.ledger.accounts.list>>[number];
type Entry = Awaited<ReturnType<typeof client.ledger.entries.list>>[number];
type MonthPeriod = Awaited<ReturnType<typeof client.period.list>>[number];
type Kind = Account["kind"];

const KINDS: ReadonlyArray<{ kind: Kind; label: string }> = [
  { kind: "asset", label: "Assets" },
  { kind: "liability", label: "Liabilities" },
  { kind: "equity", label: "Equity" },
  { kind: "income", label: "Income" },
  { kind: "expense", label: "Expenses" },
];
/** Debits are positive in the ledger: liabilities, equity and income read the other way round. */
const signOf = (kind: Kind) => (kind === "asset" || kind === "expense" ? 1 : -1);

const refreshLedgerBalances = (queryClient: ReturnType<typeof useQueryClient>) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.ledger.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.report.key() }),
  ]);

/** The last day of a `YYYY-MM` month. */
function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Every entry of one month, in pages of 200. */
async function entriesOf(month: string, accountId: string | undefined) {
  const all: Array<Entry> = [];
  for (let offset = 0; ; offset += 200) {
    const batch = await client.ledger.entries.list({
      from: `${month}-01`,
      to: monthEnd(month),
      accountId,
      limit: 200,
      offset,
    });
    all.push(...batch);
    if (batch.length < 200) {
      return all;
    }
  }
}

/** What an entry moved through cash accounts: money in and money out, in base. */
function cashOf(entry: Entry, cash: ReadonlySet<string>) {
  let inMinor = 0;
  let outMinor = 0;
  for (const line of entry.lines) {
    if (cash.has(line.accountId)) {
      if (line.baseMinor > 0) {
        inMinor += line.baseMinor;
      } else {
        outMinor -= line.baseMinor;
      }
    }
  }
  return { inMinor, outMinor };
}

function LedgerPage() {
  const navigate = useNavigate({ from: "/finance/ledger" });
  const search = Route.useSearch();
  const { may } = useMay();
  const views = VIEWS.filter(
    (one) =>
      (one !== "member-liabilities" || may("ledger.accounts.manage")) &&
      (one !== "reconciliation" || may("ledger.view")),
  );
  const view = views.find((one) => one === search.view) ?? "journal";
  const hasFigures = view !== "member-liabilities" && view !== "reconciliation";
  const { base } = useBooks();
  const accounts = useQuery(orpc.ledger.accounts.list.queryOptions());
  const periods = useQuery(orpc.period.list.queryOptions());
  const more = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const [sheet, setSheet] = useState(false);
  const close = () => setDialog(null);

  const setView = (next: View) =>
    void navigate({
      search: (prev) => ({ ...prev, view: next === "journal" ? undefined : next }),
    });
  const newEntry = () =>
    setDialog(<NewEntryDialog accounts={accounts.data ?? []} onClose={close} />);
  const mayExport = may("reports.export") && may("ledger.view.equity");
  const moreEntries = (): Array<MenuAction> => [
    ...(mayExport
      ? (["ledger", "csv", "xlsx"] as const).map((format) => ({
          id: `export-${format}`,
          label: `Export the journal: ${format === "ledger" ? "ledger-cli" : format === "xlsx" ? "Excel" : "CSV"}`,
          icon: icon("document"),
          onSelect: () => globalThis.location.assign(`/api/v1/exports/journal?format=${format}`),
        }))
      : []),
    ...(may("ledger.post") && may("ledger.accounts.manage")
      ? [
          {
            id: "import",
            label: "Import a ledger-cli journal…",
            icon: icon("plus"),
            onSelect: () => setDialog(<ImportDialog onClose={close} />),
          },
        ]
      : []),
    ...(may("ledger.accounts.manage")
      ? [
          {
            id: "account",
            label: "New account…",
            icon: icon("ledger"),
            onSelect: () => setDialog(<AccountDialog onClose={close} />),
          },
        ]
      : []),
    ...(may("fx.rates.manage")
      ? [
          {
            id: "rate",
            label: "Set an exchange rate…",
            icon: icon("money"),
            onSelect: () => setDialog(<RateDialog base={base} onClose={close} />),
          },
        ]
      : []),
  ];
  const openMore = () =>
    more.current &&
    void openMenu({ anchor: more.current, label: "Ledger", entries: moreEntries() });

  useKeys([
    {
      id: "ledger.new-entry",
      keys: "c",
      title: "New journal entry",
      group: "Create",
      icon: icon("plus"),
      enabled: may("ledger.post"),
      run: newEntry,
    },
    ...views.map((one, index) => ({
      id: `ledger.view-${one}`,
      keys: `alt+${index + 1}`,
      title: `Ledger: ${VIEW_WORDS[one]}`,
      group: "View",
      run: () => setView(one),
    })),
    {
      id: "ledger.more",
      keys: "shift+m",
      title: "Export, import, accounts and rates",
      group: "Ledger",
      icon: icon("more"),
      enabled: moreEntries().length > 0,
      run: openMore,
    },
    {
      id: "ledger.figures",
      keys: "mod+.",
      title: "Show the ledger’s figures",
      group: "View",
      enabled: hasFigures,
      run: () => setSheet(true),
    },
    ...moreEntries().map((one) => ({
      id: `ledger.${one.id}`,
      title: one.label,
      group: "Ledger",
      run: one.onSelect,
    })),
  ]);

  const account = search.account
    ? accounts.data?.find((one) => one.id === search.account)
    : undefined;
  const rail = <LedgerRail accounts={accounts.data} periods={periods.data} base={base} />;

  return (
    <>
      <PageHeader
        thread={<FinanceThread page="ledger" />}
        views={
          <Capsules
            label="Ledger"
            value={view}
            onChange={setView}
            items={views.map((one) => ({ value: one, label: VIEW_WORDS[one] }))}
          />
        }
        actions={
          <>
            {moreEntries().length > 0 && (
              <button
                ref={more}
                type="button"
                aria-label="More ledger actions"
                onClick={openMore}
                className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted hover:bg-hover hover:text-ink"
              >
                <Glyph name="more" />
              </button>
            )}
            {may("ledger.post") && (
              <Button tone="primary" icon="plus" keys="c" onClick={newEntry}>
                New entry
              </Button>
            )}
          </>
        }
      />
      <div className="@container flex h-full min-h-0">
        <div className="@container min-w-0 flex-1 overflow-auto">
          {view === "member-liabilities" ? (
            <MemberLiabilities />
          ) : view === "reconciliation" ? (
            <Reconciliation initialAccountId={search.account} />
          ) : accounts.isPending || periods.isPending ? (
            <TableSkeleton rows={12} />
          ) : accounts.isError || periods.isError ? (
            <EmptyState
              next={
                <Button
                  onClick={() => {
                    void accounts.refetch();
                    void periods.refetch();
                  }}
                >
                  Try again
                </Button>
              }
            >
              Couldn’t read the ledger. {messageOf(accounts.error ?? periods.error, "")}
            </EmptyState>
          ) : view === "journal" ? (
            <Journal
              accounts={accounts.data}
              periods={periods.data}
              account={account}
              onClearAccount={() =>
                void navigate({ search: (prev) => ({ ...prev, account: undefined }) })
              }
              setDialog={setDialog}
              onFigures={() => setSheet(true)}
            />
          ) : view === "accounts" ? (
            <Accounts
              accounts={accounts.data}
              base={base}
              setDialog={setDialog}
              onShow={(id) => void navigate({ search: { account: id } })}
            />
          ) : (
            <Trial />
          )}
        </div>
        {hasFigures && <div className="hidden @[1100px]:flex">{rail}</div>}
      </div>
      {sheet && hasFigures && (
        <Sheet label="The ledger’s figures" onClose={() => setSheet(false)}>
          <div className="max-h-[70vh] overflow-auto px-3 pb-4 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:shadow-none">
            {rail}
          </div>
        </Sheet>
      )}
      {dialog}
    </>
  );
}

// ---- The journal -------------------------------------------------------------------------------

const JOURNAL_COLS =
  "[--cols:142px_64px_minmax(0,1fr)_minmax(110px,auto)_minmax(110px,auto)] @max-[700px]:[--cols:minmax(0,1fr)_auto_auto]";

function Journal({
  accounts,
  periods,
  account,
  onClearAccount,
  setDialog,
  onFigures,
}: {
  accounts: ReadonlyArray<Account>;
  periods: ReadonlyArray<MonthPeriod>;
  account: Account | undefined;
  onClearAccount: () => void;
  setDialog: (node: ReactNode) => void;
  onFigures: () => void;
}) {
  const queryClient = useQueryClient();
  const { may } = useMay();
  const { base } = useBooks();
  const [peekId, setPeekId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const end = useRef<HTMLDivElement>(null);
  const cash = new Set(accounts.filter((one) => one.cash).map((one) => one.id));
  const months = periods
    .filter((one) => one.entries > 0)
    .map((one) => one.month)
    .sort()
    .reverse();
  const byMonth = new Map(periods.map((one) => [one.month, one]));

  const journal = useInfiniteQuery({
    queryKey: [
      ["ledger", "journal"],
      { type: "infinite", input: { account: account?.id, months } },
    ],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const month = months[pageParam];
      return { month, entries: month ? await entriesOf(month, account?.id) : [] };
    },
    getNextPageParam: (_last, all) => (all.length < months.length ? all.length : undefined),
  });
  const pages = journal.data?.pages ?? [];
  const shown = pages.flatMap((page) =>
    collapsed.has(page.month) ? [] : [...page.entries].sort(byPosted),
  );

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = journal;
  useEffect(() => {
    const element = end.current;
    if (!element || !hasNextPage) {
      return;
    }
    const observer = new IntersectionObserver(
      (seen) => {
        if (seen.some((one) => one.isIntersecting) && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: "600px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const refresh = () => void refreshLedgerBalances(queryClient);
  const reverse = (entry: Entry) =>
    setDialog(<ReverseDialog entry={entry} onClose={() => setDialog(null)} onDone={refresh} />);
  const mayReverse = (entry: Entry) =>
    may("ledger.post") && !entry.reversedById && !entry.reversesId;

  const nav = useListNav({
    items: shown,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: one.code ?? "Entry", label: one.memo, icon: icon("ledger") }),
    noun: ["entry", "entries"],
    selectable: false,
    onOpen: (one) => setPeekId(one.id),
    onPeek: (one) => setPeekId(one?.id ?? null),
    peekId,
  });
  useKeys([
    {
      id: "ledger.reverse",
      keys: "shift+r",
      title: "Reverse this entry",
      group: "Entry",
      subject: true,
      enabled: Boolean(nav.focused && mayReverse(nav.focused)),
      run: () => nav.focused && reverse(nav.focused),
    },
  ]);

  const menuOf = (entry: Entry): Array<MenuEntry> => [
    { id: "peek", label: "Peek", keys: "space", onSelect: () => setPeekId(entry.id) },
    ...(entry.invoiceId
      ? [
          {
            id: "invoice",
            label: "Open the invoice",
            icon: icon("invoice"),
            onSelect: () => globalThis.location.assign(`/finance/invoices/${entry.invoiceId}`),
          },
        ]
      : []),
    ...(mayReverse(entry)
      ? [
          {
            id: "reverse",
            label: "Reverse…",
            keys: "shift+r",
            icon: icon("undo"),
            danger: true,
            onSelect: () => reverse(entry),
          },
        ]
      : []),
  ];

  const monthMenu = (period: MonthPeriod): Array<MenuEntry> => {
    const current = period.month >= todayIso().slice(0, 7);
    return [
      ...(!period.closed && !current && may("period.close")
        ? [
            {
              id: "close",
              label: `Close ${monthName(period.month)}`,
              icon: icon("check"),
              onSelect: () =>
                void client.period.close({ month: period.month }).then(
                  () => {
                    refresh();
                    void queryClient.invalidateQueries({ queryKey: orpc.period.key() });
                    toast(`${monthName(period.month)} is closed`);
                  },
                  (error: unknown) =>
                    toast({ message: messageOf(error, "Couldn’t close it."), tone: "bad" }),
                ),
            },
          ]
        : []),
      ...(period.closed && may("period.reopen")
        ? [
            {
              id: "reopen",
              label: `Reopen ${monthName(period.month)}…`,
              icon: icon("undo"),
              onSelect: () =>
                setDialog(<ReopenDialog period={period} onClose={() => setDialog(null)} />),
            },
          ]
        : []),
    ];
  };

  const peek = shown.find((one) => one.id === peekId) ?? null;

  return (
    <>
      {account && (
        <div className="flex items-center gap-2 px-[22px] pt-3 text-sm text-muted">
          Only entries touching
          <button
            type="button"
            onClick={onClearAccount}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-tint px-3 py-1 font-[inherit] text-sm text-ink"
          >
            <AccountPath path={account.path} /> <Glyph name="x" size={12} />
          </button>
        </div>
      )}
      <div className="flex items-center gap-2 px-[22px] pt-3 text-sm text-muted @[1100px]:hidden">
        <button
          type="button"
          onClick={onFigures}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-tint px-3 py-1 font-[inherit] text-sm text-ink"
        >
          Cash, balances and this month <Keys combo="mod+." />
        </button>
      </div>
      {months.length === 0 ? (
        <EmptyState>
          Nothing posted yet. Sending an invoice, recording a payment or an expense posts here.
        </EmptyState>
      ) : journal.isPending ? (
        <TableSkeleton rows={12} />
      ) : journal.isError ? (
        <EmptyState next={<Button onClick={() => void journal.refetch()}>Try again</Button>}>
          Couldn’t read the journal. {messageOf(journal.error, "")}
        </EmptyState>
      ) : (
        <div className={`bw-table pb-28 ${JOURNAL_COLS}`} aria-label="Journal" {...nav.listProps}>
          <div className="tr th">
            <span className="@max-[700px]:hidden">Entry</span>
            <span className="@max-[700px]:hidden">Date</span>
            <span>Description</span>
            <span className="num">Debit</span>
            <span className="num">Credit</span>
          </div>
          {pages.map((page) => {
            const period = page.month ? byMonth.get(page.month) : undefined;
            if (!page.month || !period || page.entries.length === 0) {
              return null;
            }
            const flows = page.entries.map((one) => cashOf(one, cash));
            const inMinor = flows.reduce((sum, one) => sum + one.inMinor, 0);
            const outMinor = flows.reduce((sum, one) => sum + one.outMinor, 0);
            const menu = monthMenu(period);
            return (
              <div
                key={page.month}
                role="group"
                aria-label={monthName(page.month)}
                className="contents"
                onContextMenu={menu.length > 0 ? contextMenu(menu) : undefined}
              >
                <div className="col-span-full min-w-0 overflow-hidden">
                  <GroupHeader
                    label={
                      <span className="inline-flex items-center gap-2">
                        {monthName(page.month)}
                        {period.closed && (
                          <span className="bw-lock" title={period.closedBy ?? undefined}>
                            <LockGlyph /> Closed
                          </span>
                        )}
                        {period.changed && <span className="text-bad">changed since closing</span>}
                      </span>
                    }
                    count={page.entries.length}
                    total={
                      <span className="inline-flex gap-3">
                        <span className="text-good">
                          in {amount(inMinor, base, { whole: true })}
                        </span>
                        <span>out {amount(outMinor, base, { whole: true })}</span>
                      </span>
                    }
                    collapsed={collapsed.has(page.month)}
                    onToggle={() =>
                      setCollapsed((now) => {
                        const next = new Set(now);
                        if (!next.delete(page.month)) {
                          next.add(page.month);
                        }
                        return next;
                      })
                    }
                  />
                </div>
                {!collapsed.has(page.month) &&
                  [...page.entries]
                    .sort(byPosted)
                    .map((entry) => (
                      <EntryRows
                        key={entry.id}
                        entry={entry}
                        base={base}
                        rowProps={nav.rowProps(entry)}
                        onContextMenu={contextMenu(() => menuOf(entry))}
                      />
                    ))}
              </div>
            );
          })}
          <div ref={end} className="col-span-full h-px" />
          {isFetchingNextPage && (
            <div className="col-span-full min-w-0 overflow-hidden">
              <TableSkeleton rows={4} />
            </div>
          )}
        </div>
      )}
      {peek && (
        <EntryPeek
          entry={peek}
          base={base}
          onClose={() => setPeekId(null)}
          actions={
            mayReverse(peek) ? (
              <Button size="md" keys="shift+r" onClick={() => reverse(peek)}>
                Reverse
              </Button>
            ) : undefined
          }
        />
      )}
      <Dock
        items={[
          { keys: "space", label: "peek", ids: ["list.peek"] },
          ...(may("ledger.post")
            ? [{ keys: "c", label: "new entry", ids: ["ledger.new-entry"] }]
            : []),
          { keys: "mod+k", label: "everything", ids: [] },
        ]}
      />
    </>
  );
}

const byPosted = (a: Entry, b: Entry) =>
  b.postedOn.localeCompare(a.postedOn) || (b.code ?? "").localeCompare(a.code ?? "");

function LockGlyph() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true" fill="none">
      <rect x="3" y="7" width="10" height="7" rx="2" fill="currentColor" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function EntryRows({
  entry,
  base,
  rowProps,
  onContextMenu,
}: {
  entry: Entry;
  base: string;
  rowProps: ReturnType<ReturnType<typeof useListNav<Entry>>["rowProps"]>;
  onContextMenu: (event: React.MouseEvent) => void;
}) {
  return (
    <div className="tg" {...rowProps} onContextMenu={onContextMenu}>
      <div className="tr">
        <span className="c key @max-[700px]:hidden">{entry.code ?? "—"}</span>
        <span className="c muted @max-[700px]:hidden">{shortDay(entry.postedOn)}</span>
        <span className="c t">
          {entry.memo}
          {entry.payee && <span className="muted"> · {entry.payee}</span>}
          {entry.reversedById && <span className="muted"> · reversed</span>}
          {entry.missingReceipt && <span className="bad text-sm"> · needs a receipt</span>}
          {entry.reconciliation !== "not_applicable" && (
            <span className="muted text-sm"> · {RECONCILIATION_WORDS[entry.reconciliation]}</span>
          )}
        </span>
        <span />
        <span />
      </div>
      {entry.lines.map((line) => (
        <div key={line.id} className="tr line">
          <span className="@max-[700px]:hidden" />
          <span className="@max-[700px]:hidden" />
          <span className="c pl-4">
            <AccountPath path={line.path} />
            {line.currency !== base && (
              <span className="faint"> · {amount(line.amountMinor, line.currency)}</span>
            )}
          </span>
          <span className="num">{line.baseMinor > 0 ? amount(line.baseMinor, base) : ""}</span>
          <span className="num">{line.baseMinor < 0 ? amount(-line.baseMinor, base) : ""}</span>
        </div>
      ))}
    </div>
  );
}

function EntryPeek({
  entry,
  base,
  onClose,
  actions,
}: {
  entry: Entry;
  base: string;
  onClose: () => void;
  actions?: ReactNode;
}) {
  const debits = entry.lines.reduce((sum, one) => sum + Math.max(one.baseMinor, 0), 0);
  return (
    <Peek
      itemKey={entry.code ?? undefined}
      title="Journal entry"
      onClose={onClose}
      actions={actions}
    >
      <div className="flex flex-col gap-4 px-5 pb-6">
        <div>
          <div className="text-[19px] leading-snug font-semibold">{entry.memo}</div>
          <div className="mt-1 text-sm text-muted">
            {fullDay(entry.postedOn)}
            {entry.payee && ` · ${entry.payee}`}
            {entry.locked && " · month closed"}
          </div>
        </div>
        <div className="bw-invoice">
          {entry.lines.map((line) => (
            <div
              key={line.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-1.5 text-sm"
            >
              <span className={`min-w-0 break-words ${line.baseMinor < 0 ? "pl-5" : ""}`}>
                <AccountPath path={line.path} wrap />
                {line.reconciledMinor !== null && (
                  <span className="block text-xs text-muted">
                    {line.reconciledMinor === 0
                      ? "Unmatched"
                      : `${amount(line.reconciledMinor, line.currency)} matched`}
                  </span>
                )}
              </span>
              <span className="text-right font-mono tabular-nums">
                {line.baseMinor < 0
                  ? `(${amount(-line.baseMinor, base)})`
                  : amount(line.baseMinor, base)}
                {line.currency !== base && (
                  <span className="block text-xs text-faint">
                    {amount(line.amountMinor, line.currency)}
                  </span>
                )}
              </span>
            </div>
          ))}
          <div className="mt-2 flex justify-between border-t border-line pt-2 text-sm font-semibold">
            <span>Debits equal credits</span>
            <span className="font-mono tabular-nums">{amount(debits, base)}</span>
          </div>
        </div>
        <div>
          <PropRow label="Reconciliation">{RECONCILIATION_WORDS[entry.reconciliation]}</PropRow>
          {entry.reference && <PropRow label="Reference">{entry.reference}</PropRow>}
          <PropRow label="Source">{entry.source}</PropRow>
          <PropRow label="Posted by">{entry.createdBy}</PropRow>
          {entry.reversesId && <PropRow label="Reverses">an earlier entry</PropRow>}
          {entry.reversedById && <PropRow label="Reversed">yes</PropRow>}
          <PropRow label="Receipts" empty={entry.missingReceipt ? "Needs one" : "None"}>
            {entry.receipts.length > 0 &&
              entry.receipts.map((one) => (
                <a
                  key={one.id}
                  href={`/api/v1/ledger/receipts/${one.id}`}
                  className="mr-2 text-ink"
                  target="_blank"
                  rel="noreferrer"
                >
                  {one.fileName}
                </a>
              ))}
          </PropRow>
          {entry.invoiceId && (
            <PropRow label="Invoice">
              <a href={`/finance/invoices/${entry.invoiceId}`} className="text-ink">
                Open
              </a>
            </PropRow>
          )}
        </div>
        {entry.notes && <p className="m-0 text-sm whitespace-pre-wrap text-muted">{entry.notes}</p>}
      </div>
    </Peek>
  );
}

// ---- Accounts ----------------------------------------------------------------------------------

interface AccountNode {
  path: string;
  name: string;
  depth: number;
  account?: Account;
  totalMinor: number;
  children: Array<AccountNode>;
}

/** The chart as a tree by its colon paths; a parent adds up what is under it. */
function treeOf(accounts: ReadonlyArray<Account>): Array<AccountNode> {
  const roots: Array<AccountNode> = [];
  const at = new Map<string, AccountNode>();
  for (const one of [...accounts].sort((a, b) => a.path.localeCompare(b.path))) {
    const parts = one.path.split(":");
    let siblings = roots;
    for (let depth = 0; depth < parts.length; depth++) {
      const path = parts.slice(0, depth + 1).join(":");
      let node = at.get(path);
      if (!node) {
        node = { path, name: parts[depth], depth, totalMinor: 0, children: [] };
        at.set(path, node);
        siblings.push(node);
      }
      node.totalMinor += one.baseMinor;
      if (depth === parts.length - 1) {
        node.account = one;
      }
      siblings = node.children;
    }
  }
  return roots;
}

function Accounts({
  accounts,
  base,
  setDialog,
  onShow,
}: {
  accounts: ReadonlyArray<Account>;
  base: string;
  setDialog: (node: ReactNode) => void;
  onShow: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { may } = useMay();
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(KINDS.map((one) => one.label)),
  );
  const rates = useQuery({
    ...orpc.fx.list.queryOptions(),
    enabled: may("ledger.view") || may("fx.rates.manage"),
  });
  const roots = treeOf(accounts);
  const rows: Array<AccountNode> = [];
  const walk = (nodes: ReadonlyArray<AccountNode>) => {
    for (const node of nodes) {
      rows.push(node);
      if (open.has(node.path)) {
        walk(node.children);
      }
    }
  };
  walk(roots);
  const toggle = (path: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });

  const update = (one: Account, changes: { archived?: boolean }, words: string) =>
    void client.ledger.accounts.update({ id: one.id, ...changes }).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: orpc.ledger.key() });
        toast({
          message: words,
          undo: async () => {
            await client.ledger.accounts.update({ id: one.id, archived: one.archived });
            await queryClient.invalidateQueries({ queryKey: orpc.ledger.key() });
          },
        });
      },
      (error: unknown) => toast({ message: messageOf(error, "Couldn’t change it."), tone: "bad" }),
    );

  const nav = useListNav({
    items: rows,
    getId: (one) => one.path,
    subjectOf: (one) => ({
      key: one.account?.code.startsWith("custom:") ? "" : (one.account?.code ?? ""),
      label: one.account ? accountLabel(one.path) : one.name,
      icon: icon("ledger"),
    }),
    noun: ["account", "accounts"],
    selectable: false,
    onOpen: (one) => (one.account ? onShow(one.account.id) : toggle(one.path)),
  });
  const menuOf = (node: AccountNode): Array<MenuEntry> => {
    const one = node.account;
    return [
      ...(node.children.length > 0
        ? [
            {
              id: "toggle",
              label: open.has(node.path) ? "Fold" : "Unfold",
              onSelect: () => toggle(node.path),
            },
          ]
        : []),
      ...(one
        ? [
            {
              id: "entries",
              label: "Show its entries",
              keys: "enter",
              icon: icon("ledger"),
              onSelect: () => onShow(one.id),
            },
          ]
        : []),
      ...(one && may("ledger.accounts.manage")
        ? [
            {
              id: "edit",
              label: "Change…",
              icon: icon("settings"),
              onSelect: () =>
                setDialog(<AccountDialog account={one} onClose={() => setDialog(null)} />),
            },
            {
              id: "archive",
              label: one.archived ? "Bring back" : "Archive",
              onSelect: () =>
                update(
                  one,
                  { archived: !one.archived },
                  one.archived
                    ? `${accountLabel(one.path)} is back`
                    : `${accountLabel(one.path)} archived`,
                ),
            },
          ]
        : []),
    ];
  };

  return (
    <div className="pb-28">
      <div
        className="bw-table [--cols:minmax(0,1fr)_minmax(0,200px)_140px] @max-[700px]:[--cols:minmax(0,1fr)_120px]"
        aria-label="Chart of accounts"
        {...nav.listProps}
      >
        <div className="tr th">
          <span>Account</span>
          <span className="@max-[700px]:hidden">Held in</span>
          <span className="num">Balance, {base}</span>
        </div>
        {rows.map((node) => {
          const sign = signOf(
            node.account?.kind ??
              KINDS.find((one) => one.label === node.path.split(":")[0])?.kind ??
              "asset",
          );
          const one = node.account;
          return (
            <div
              key={node.path}
              className="tg"
              {...nav.rowProps(node)}
              aria-expanded={node.children.length > 0 ? open.has(node.path) : undefined}
              onContextMenu={contextMenu(() => menuOf(node))}
            >
              <div className={`tr ${node.depth === 0 ? "font-semibold" : ""}`}>
                <span className="c" style={{ paddingLeft: node.depth * 18 }}>
                  {node.children.length > 0 && (
                    <button
                      type="button"
                      aria-label={open.has(node.path) ? "Fold" : "Unfold"}
                      onClick={() => toggle(node.path)}
                      className="mr-1 inline-flex size-5 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-faint hover:text-ink"
                    >
                      <span
                        className={`inline-block transition-transform ${open.has(node.path) ? "rotate-90" : ""}`}
                      >
                        ›
                      </span>
                    </button>
                  )}
                  {node.name}
                  {one?.archived && <span className="faint"> · archived</span>}
                  {one?.cash && <span className="faint"> · cash</span>}
                  {one?.receiptRequired && <span className="faint"> · receipt needed</span>}
                  {one?.sensitive && <span className="faint"> · private</span>}
                </span>
                <span className="c muted @max-[700px]:hidden">
                  {one &&
                  one.amounts.length > 0 &&
                  !(one.amounts.length === 1 && one.amounts[0].currency === base)
                    ? one.amounts
                        .map((held) => amount(held.minor * sign, held.currency, { whole: true }))
                        .join(" · ")
                    : ""}
                </span>
                <span className={`num ${node.totalMinor * sign < 0 ? "bad" : ""}`}>
                  {amount(node.totalMinor * sign + 0, base)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      <Rates base={base} rates={rates.data} pending={rates.isPending} setDialog={setDialog} />
    </div>
  );
}

function Rates({
  base,
  rates,
  pending,
  setDialog,
}: {
  base: string;
  rates: Awaited<ReturnType<typeof client.fx.list>> | undefined;
  pending: boolean;
  setDialog: (node: ReactNode) => void;
}) {
  const { may } = useMay();
  return (
    <section className="mt-8" aria-label="Exchange rates">
      <div className="flex items-center gap-3 px-[22px] pb-2">
        <h2 className="m-0 text-sm font-semibold">Exchange rates, in {base}</h2>
        <span className="flex-1" />
        {may("fx.rates.manage") && (
          <Button
            size="md"
            icon="plus"
            onClick={() => setDialog(<RateDialog base={base} onClose={() => setDialog(null)} />)}
          >
            Set a rate
          </Button>
        )}
      </div>
      {pending ? (
        <TableSkeleton rows={3} />
      ) : !rates || rates.length === 0 ? (
        <p className="m-0 px-[22px] text-sm text-muted">
          No rates yet. A foreign invoice needs one.
        </p>
      ) : (
        <div className="bw-table [--cols:90px_minmax(0,1fr)_160px]">
          <div className="tr th">
            <span>Currency</span>
            <span>On</span>
            <span className="num">1 unit in {base}</span>
          </div>
          {rates.slice(0, 24).map((one) => (
            <div key={one.id} className="tr">
              <span className="c key">{one.currency}</span>
              <span className="c muted">{fullDay(one.on)}</span>
              <span className="num">
                {Number(one.rate).toLocaleString("en-US", { maximumFractionDigits: 6 })}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---- Trial balance -----------------------------------------------------------------------------

function Trial() {
  const [period, setPeriod] = useState<Period>(() => ({ from: todayIso(), to: todayIso() }));
  const trial = useQuery(
    orpc.report.statement.queryOptions({ input: { kind: "trial", to: period.to } }),
  );
  const data = trial.data;
  // The server splits debits from credits, credits as positive amounts: put them back signed.
  const rows = (data?.sections ?? [])
    .flatMap((section) =>
      section.title === "Credits"
        ? section.rows.map((one) => ({ ...one, minor: -one.minor }))
        : section.rows,
    )
    .sort((a, b) => a.path.localeCompare(b.path));
  const debits = rows.reduce((sum, one) => sum + Math.max(one.minor, 0), 0);
  const credits = rows.reduce((sum, one) => sum - Math.min(one.minor, 0), 0);
  const c = data?.currency ?? "USD";
  return (
    <div className="pb-28">
      <div className="flex items-center gap-3 px-[22px] pt-4 pb-2">
        <PeriodButton value={period} onChange={setPeriod} asOf />
        <span className="flex-1" />
        {data && (
          <span className={`text-sm ${debits === credits ? "text-good" : "text-bad"}`}>
            {debits === credits ? "Debits equal credits" : `Off by ${amount(debits - credits, c)}`}
          </span>
        )}
      </div>
      {trial.isPending ? (
        <TableSkeleton rows={10} />
      ) : trial.isError || !data ? (
        <EmptyState next={<Button onClick={() => void trial.refetch()}>Try again</Button>}>
          Couldn’t work out the trial balance. {messageOf(trial.error, "")}
        </EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState>Nothing held on {fullDay(period.to)}.</EmptyState>
      ) : (
        <div
          className="bw-table [--cols:minmax(0,1fr)_140px_140px] max-md:[--cols:minmax(0,1fr)_100px_100px]"
          aria-label="Trial balance"
        >
          <div className="tr th">
            <span>Account</span>
            <span className="num">Debit</span>
            <span className="num">Credit</span>
          </div>
          {rows.map((one) => (
            <div key={one.accountId ?? one.path} className="tr">
              <span className="c">
                <AccountPath path={one.path} />
              </span>
              <span className="num">{one.minor > 0 ? amount(one.minor, c) : ""}</span>
              <span className="num">{one.minor < 0 ? amount(-one.minor, c) : ""}</span>
            </div>
          ))}
          <div className="tr grand">
            <span>Total{data.hidden ? ", private accounts left out" : ""}</span>
            <span className="num">{amount(debits, c)}</span>
            <span className="num">{amount(credits, c)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- The rail ----------------------------------------------------------------------------------

function LedgerRail({
  accounts,
  periods,
  base,
}: {
  accounts: ReadonlyArray<Account> | undefined;
  periods: ReadonlyArray<MonthPeriod> | undefined;
  base: string;
}) {
  const [open, setOpen] = useState<Kind | null>(null);
  const today = todayIso();
  const month = today.slice(0, 7);
  const pl = useQuery(
    orpc.report.statement.queryOptions({ input: { kind: "pl", from: `${month}-01`, to: today } }),
  );
  if (!accounts || !periods) {
    return (
      <Rail label="Ledger">
        <TableSkeleton rows={6} />
      </Rail>
    );
  }
  const cash = accounts.filter((one) => one.cash).reduce((sum, one) => sum + one.baseMinor, 0);
  const balance = accounts.reduce((sum, one) => sum + one.baseMinor, 0);
  const entries = periods.reduce((sum, one) => sum + one.entries, 0);
  const thisMonth = periods.find((one) => one.month === month);
  const plRows = (pl.data?.sections ?? []).flatMap((one) => one.rows);
  const income = plRows
    .filter((one) => one.kind === "income")
    .reduce((sum, one) => sum + one.minor, 0);
  const costs = plRows
    .filter((one) => one.kind === "expense")
    .reduce((sum, one) => sum + one.minor, 0);
  return (
    <Rail label="Ledger">
      <BigFigure value={amount(cash, base, { whole: true })} label="cash today" />
      <p className={`m-0 mt-2 text-sm ${balance === 0 ? "text-good" : "text-bad"}`}>
        {balance === 0
          ? `Ledger balances, ${count(entries, "entry", "entries")}`
          : `Off by ${amount(balance, base)} across ${count(entries, "entry", "entries")}`}
      </p>
      <RailLabel>Balances</RailLabel>
      {KINDS.map(({ kind, label }) => {
        const mine = accounts.filter((one) => one.kind === kind);
        const total = mine.reduce((sum, one) => sum + one.baseMinor, 0) * signOf(kind) + 0;
        const tops = treeOf(mine)[0]?.children ?? [];
        return (
          <div key={kind}>
            <button
              type="button"
              aria-expanded={open === kind}
              onClick={() => setOpen(open === kind ? null : kind)}
              className="flex w-full cursor-pointer items-baseline justify-between gap-2 rounded-[10px] border-0 bg-transparent px-1 py-1.5 text-left font-[inherit] text-sm text-ink hover:bg-hover"
            >
              <span>
                <span
                  className={`mr-1 inline-block text-faint transition-transform ${open === kind ? "rotate-90" : ""}`}
                >
                  ›
                </span>
                {label}
              </span>
              <span className="font-mono tabular-nums">
                {amount(total, base, { compact: true })}
              </span>
            </button>
            {open === kind &&
              tops.map((node) => (
                <div
                  key={node.path}
                  className="flex items-baseline justify-between gap-2 py-1 pr-1 pl-5 text-sm text-muted"
                >
                  <span className="min-w-0 truncate">{node.name}</span>
                  <span className="font-mono tabular-nums">
                    {amount(node.totalMinor * signOf(kind) + 0, base, { compact: true })}
                  </span>
                </div>
              ))}
          </div>
        );
      })}
      <RailLabel>{monthName(month)}</RailLabel>
      <PropRow label="Income">
        {pl.data && (
          <span className={`font-mono tabular-nums ${income < 0 ? "text-bad" : "text-good"}`}>
            {amount(income, base, { whole: true })}
          </span>
        )}
      </PropRow>
      <PropRow label="Costs">
        {pl.data && (
          <span className="font-mono tabular-nums">{amount(costs, base, { whole: true })}</span>
        )}
      </PropRow>
      <PropRow label="Needs a receipt" empty="Nothing">
        {thisMonth && thisMonth.checks.missingReceipts > 0
          ? count(thisMonth.checks.missingReceipts, "entry", "entries")
          : ""}
      </PropRow>
      <PropRow label="Month" empty="Open">
        {thisMonth?.closed ? "Closed" : ""}
      </PropRow>
    </Rail>
  );
}

// ---- Dialogs -----------------------------------------------------------------------------------

interface DraftLine {
  accountId: string | null;
  debit: string;
  credit: string;
}

function NewEntryDialog({
  accounts,
  onClose,
}: {
  accounts: ReadonlyArray<Account>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { base } = useBooks();
  const [postedOn, setPostedOn] = useState(todayIso());
  const [memo, setMemo] = useState("");
  const [payee, setPayee] = useState("");
  const [lines, setLines] = useState<Array<DraftLine>>([
    { accountId: null, debit: "", credit: "" },
    { accountId: null, debit: "", credit: "" },
  ]);
  const options = accountOptions(accounts.filter((one) => !one.archived));
  const minorOf = (line: DraftLine) =>
    (toMinor(line.debit, base) ?? 0) - (toMinor(line.credit, base) ?? 0);
  const off = lines.reduce((sum, one) => sum + minorOf(one), 0);
  const set = (index: number, change: Partial<DraftLine>) =>
    setLines((now) => now.map((one, at) => (at === index ? { ...one, ...change } : one)));

  return (
    <FormDialog
      title="New journal entry"
      sub={`In ${base}. Debits and credits must come out equal.`}
      submit="Post"
      onClose={onClose}
      onSubmit={async () => {
        const posted = lines.filter((one) => one.accountId && minorOf(one) !== 0);
        if (!memo.trim()) {
          return "Say what it is.";
        }
        if (posted.length < 2) {
          return "An entry needs at least two lines with an account and an amount.";
        }
        if (off !== 0) {
          return `Debits and credits are off by ${amount(Math.abs(off), base)}.`;
        }
        try {
          const entry = await client.ledger.post({
            postedOn,
            memo,
            payee,
            lines: posted.map((one) => ({
              accountId: one.accountId ?? "",
              currency: base,
              amountMinor: minorOf(one),
            })),
          });
          await refreshLedgerBalances(queryClient);
          await queryClient.invalidateQueries({ queryKey: orpc.period.key() });
          toast(`Posted ${entry.code ?? "the entry"}`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t post it.");
        }
      }}
    >
      <div className="grid grid-cols-[160px_minmax(0,1fr)] gap-3 max-md:grid-cols-1">
        <TextField label="Date" type="date" value={postedOn} onChange={setPostedOn} />
        <TextField label="What it is" value={memo} onChange={setMemo} autoFocus />
      </div>
      <TextField label="Paid to or from" value={payee} onChange={setPayee} />
      <div className="flex flex-col gap-2">
        {lines.map((line, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_110px_110px] items-end gap-2">
            <ChoiceField
              label={index === 0 ? "Account" : ""}
              value={line.accountId}
              options={options}
              render={accountChoice}
              onChange={(accountId) => set(index, { accountId })}
            />
            <TextField
              label={index === 0 ? "Debit" : ""}
              inputMode="decimal"
              value={line.debit}
              onChange={(debit) => set(index, { debit, credit: debit ? "" : line.credit })}
            />
            <TextField
              label={index === 0 ? "Credit" : ""}
              inputMode="decimal"
              value={line.credit}
              onChange={(credit) => set(index, { credit, debit: credit ? "" : line.debit })}
            />
          </div>
        ))}
        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={() => setLines((now) => [...now, { accountId: null, debit: "", credit: "" }])}
            className="cursor-pointer rounded-full border-0 bg-transparent px-2 py-1 font-[inherit] text-sm text-muted hover:text-ink"
          >
            + Add a line
          </button>
          <span className={off === 0 ? "text-good" : "text-bad"}>
            {off !== 0
              ? `Off by ${amount(Math.abs(off), base)}`
              : lines.some((one) => minorOf(one) !== 0)
                ? "Balanced"
                : ""}
          </span>
        </div>
      </div>
    </FormDialog>
  );
}

function ReverseDialog({
  entry,
  onClose,
  onDone,
}: {
  entry: Entry;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={`Reverse ${entry.code ?? "this entry"}`}
      sub="Posts the opposite entry today. The original stays, as the books keep everything."
      submit="Reverse"
      tone="danger"
      onClose={onClose}
      onSubmit={async () => {
        if (!reason.trim()) {
          return "Say why. It is kept with the reversal.";
        }
        try {
          const done = await client.ledger.reverse({ id: entry.id, reason });
          onDone();
          toast(`Reversed by ${done.code ?? "a new entry"}`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t reverse it.");
        }
      }}
    >
      <TextField label="Why" value={reason} onChange={setReason} autoFocus />
    </FormDialog>
  );
}

function ReopenDialog({ period, onClose }: { period: MonthPeriod; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={`Reopen ${monthName(period.month)}`}
      sub="Its entries can change again until it is closed once more. The reason is kept."
      submit="Reopen"
      tone="danger"
      onClose={onClose}
      onSubmit={async () => {
        if (reason.trim().length < 3) {
          return "Say why, in a few words.";
        }
        try {
          await client.period.reopen({ month: period.month, reason });
          await queryClient.invalidateQueries({ queryKey: orpc.period.key() });
          await queryClient.invalidateQueries({ queryKey: orpc.ledger.key() });
          toast(`${monthName(period.month)} is open again`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t reopen it.");
        }
      }}
    >
      <TextField label="Why" value={reason} onChange={setReason} autoFocus />
    </FormDialog>
  );
}

function RateDialog({ base, onClose }: { base: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [currency, setCurrency] = useState<string>(CURRENCIES.find((one) => one !== base) ?? "EUR");
  const [rate, setRate] = useState("");
  const [on, setOn] = useState(todayIso());
  return (
    <FormDialog
      title="Set an exchange rate"
      sub={`What one unit is worth in ${base} on a day.`}
      submit="Set rate"
      onClose={onClose}
      onSubmit={async () => {
        if (!/^\d*\.?\d+$/.test(rate.trim())) {
          return "Write the rate as a number, such as 0.0036.";
        }
        try {
          await client.fx.set({ currency, rate: rate.trim(), on });
          await queryClient.invalidateQueries({ queryKey: orpc.fx.key() });
          toast(`${currency} set to ${rate.trim()} ${base}`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t set it.");
        }
      }}
    >
      <div className="grid grid-cols-[110px_minmax(0,1fr)_160px] gap-3 max-md:grid-cols-1">
        <ChoiceField
          label="Currency"
          value={currency}
          options={CURRENCIES.filter((one) => one !== base).map((one) => ({
            value: one,
            label: one,
          }))}
          onChange={setCurrency}
        />
        <TextField label="Rate" inputMode="decimal" value={rate} onChange={setRate} autoFocus />
        <TextField label="On" type="date" value={on} onChange={setOn} />
      </div>
    </FormDialog>
  );
}

const FLAGS = ["cash", "receiptRequired", "sensitive"] as const;
const FLAG_WORDS = {
  cash: "Holds cash (a bank, a wallet)",
  receiptRequired: "Entries need a receipt",
  sensitive: "Private: only owners see it",
} as const;

function AccountDialog({ account, onClose }: { account?: Account; onClose: () => void }) {
  const queryClient = useQueryClient();
  const accounts = useQuery(orpc.ledger.accounts.list.queryOptions());
  // People name an account and say what it sits under; the API stores both as one colon path.
  const parts = account?.path.split(":") ?? ["Expenses", ""];
  const [name, setName] = useState(parts.at(-1) ?? "");
  const [under, setUnder] = useState(parts.slice(0, -1).join(":") || "Expenses");
  const [description, setDescription] = useState(account?.description ?? "");
  const [flags, setFlags] = useState({
    cash: account?.cash ?? false,
    receiptRequired: account?.receiptRequired ?? false,
    sensitive: account?.sensitive ?? false,
  });
  // Any kind, or any account but this one and those under it, can hold the new one.
  const parents = [
    ...ACCOUNT_KINDS.map((kind) => ({ id: kind, path: kind })),
    ...(accounts.data ?? [])
      .filter(
        (one) =>
          !account || (one.path !== account.path && !one.path.startsWith(`${account.path}:`)),
      )
      .map((one) => ({ id: one.path, path: one.path })),
  ];
  const options = accountOptions(parents);
  return (
    <FormDialog
      title={account ? `Change ${account.name}` : "New account"}
      sub="Name it and say what it sits under, such as Hosting under Expenses."
      submit={account ? "Save" : "Add account"}
      onClose={onClose}
      onSubmit={async () => {
        const clean = name.trim();
        if (!clean) {
          return "Give it a name.";
        }
        if (clean.includes(":")) {
          return "A name can’t have a colon in it.";
        }
        const path = `${under}:${clean}`;
        try {
          await (account
            ? client.ledger.accounts.update({ id: account.id, path, description, ...flags })
            : client.ledger.accounts.create({ path, description, ...flags }));
          await queryClient.invalidateQueries({ queryKey: orpc.ledger.key() });
          toast(account ? `${accountLabel(path)} saved` : `${accountLabel(path)} added`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t save it.");
        }
      }}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 max-md:grid-cols-1">
        <TextField label="Name" value={name} onChange={setName} autoFocus />
        <ChoiceField
          label="Under"
          value={under}
          options={options}
          onChange={setUnder}
          render={accountChoice}
        />
      </div>
      <TextField label="What it is for" value={description} onChange={setDescription} />
      <div className="flex flex-col gap-1.5">
        {FLAGS.map((flag) => (
          <label key={flag} className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={flags[flag]}
              onChange={(event) => setFlags((now) => ({ ...now, [flag]: event.target.checked }))}
            />
            {FLAG_WORDS[flag]}
          </label>
        ))}
      </div>
    </FormDialog>
  );
}

/** Imports ledger-cli journals: the main file and the files it includes, picked together. */
function ImportDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<Array<File>>([]);
  return (
    <FormDialog
      title="Import a ledger-cli journal"
      sub="Pick main.journal and the files it includes. Entries already here are skipped."
      submit="Import"
      onClose={onClose}
      onSubmit={async () => {
        if (files.length === 0) {
          return "Pick the journal files first.";
        }
        try {
          const read = await Promise.all(
            files.map(async (one) => ({
              name: one.webkitRelativePath || one.name,
              text: await one.text(),
            })),
          );
          const main =
            read.find((one) => /(^|\/)main\.journal$/.test(one.name))?.name ?? read[0].name;
          const done = await client.ledger.import.journal({ files: read, main });
          await refreshLedgerBalances(queryClient);
          await queryClient.invalidateQueries({ queryKey: orpc.period.key() });
          toast({
            message: `${done.posted} imported, ${done.alreadyThere} already there`,
            detail: done.problems.slice(0, 3).join(" "),
            tone: done.problems.length > 0 ? "bad" : undefined,
          });
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t import it.");
        }
      }}
    >
      <input
        type="file"
        multiple
        accept=".journal,.ledger,.hledger,.txt"
        aria-label="Journal files"
        className="text-sm"
        onChange={(event) => setFiles([...(event.target.files ?? [])])}
      />
    </FormDialog>
  );
}
