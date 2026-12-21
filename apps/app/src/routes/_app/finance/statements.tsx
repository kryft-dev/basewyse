// Statements (docs/ux/README.md section 9 "Ledger and statements"; G S): the profit and loss, the
// balance sheet and the cash flow as indented account trees that unfold, the period in a column and
// the period before it beside it with the change. Shift+P picks the period, Shift+C the comparison.
// Tax keeps what is owed to and claimable from the tax authority and what is due next.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { z } from "zod";

import {
  AccountPath,
  amount,
  FinanceThread,
  fullDay,
  icon,
  messageOf,
  PeriodButton,
  periodPresets,
  previousPeriod,
  TableSkeleton,
  todayIso,
  useMay,
} from "#/components/finance/common.tsx";
import type { Period } from "#/components/finance/common.tsx";
import { deviceValue } from "#/lib/device.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import type { client } from "#/lib/orpc.ts";
import { orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { Glyph } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { contextMenu, openMenu } from "#/ui/menu.tsx";
import type { MenuAction, MenuEntry } from "#/ui/menu.tsx";
import { Dock, PageHeader } from "#/ui/pane.tsx";

const KINDS = ["pl", "balance", "cashflow", "tax"] as const;
type Kind = (typeof KINDS)[number];
const KIND_WORDS: Record<Kind, string> = {
  pl: "Profit and loss",
  balance: "Balance sheet",
  cashflow: "Cash flow",
  tax: "Tax",
};

export const Route = createFileRoute("/_app/finance/statements")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    kind: z.enum(KINDS).optional(),
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  }),
  head: () => ({ meta: [{ title: "Statements · Basewyse" }] }),
  component: StatementsPage,
});

type Statement = Awaited<ReturnType<typeof client.report.statement>>;
type StatementRow = Statement["sections"][number]["rows"][number];

/** Whether the column for the period before is shown: kept per device. */
const comparing = deviceValue("finance.statements.compare", z.boolean(), true);

function StatementsPage() {
  const navigate = useNavigate({ from: "/finance/statements" });
  const search = Route.useSearch();
  const kind: Kind = search.kind ?? "pl";
  const { may } = useMay();
  const exportRef = useRef<HTMLButtonElement>(null);
  const year = periodPresets().find((one) => one.id === "year");
  const period: Period = {
    from: search.from ?? year?.from ?? `${todayIso().slice(0, 4)}-01-01`,
    to: search.to ?? todayIso(),
  };
  const compare = comparing.use();

  const setKind = (next: Kind) =>
    void navigate({ search: (prev) => ({ ...prev, kind: next === "pl" ? undefined : next }) });
  const setPeriod = (next: Period) =>
    void navigate({ search: (prev) => ({ ...prev, from: next.from, to: next.to }) });

  const exports = (): Array<MenuAction> =>
    kind === "tax" || !may("reports.export")
      ? []
      : (["csv", "xlsx", "pdf"] as const).map((format) => ({
          id: `export-${format}`,
          label: `Download as ${format === "xlsx" ? "Excel" : format.toUpperCase()}`,
          icon: icon("document"),
          onSelect: () => globalThis.location.assign(exportHref(kind, period, format)),
        }));
  const openExports = () =>
    exportRef.current &&
    void openMenu({ anchor: exportRef.current, label: "Download", entries: exports() });

  useKeys([
    ...KINDS.map((one, index) => ({
      id: `statements.${one}`,
      keys: `alt+${index + 1}`,
      title: `Statements: ${KIND_WORDS[one]}`,
      group: "View",
      run: () => setKind(one),
    })),
    {
      id: "statements.compare",
      keys: "shift+c",
      title: compare ? "Hide the period before" : "Compare with the period before",
      group: "View",
      enabled: kind !== "tax",
      run: () => comparing.set(!compare),
    },
    {
      id: "statements.download",
      keys: "shift+d",
      title: "Download this statement",
      group: "Statement",
      icon: icon("document"),
      enabled: exports().length > 0,
      run: openExports,
    },
    ...exports().map((one) => ({
      id: `statements.${one.id}`,
      title: `${KIND_WORDS[kind]}: ${one.label.toLowerCase()}`,
      group: "Statement",
      run: one.onSelect,
    })),
  ]);

  return (
    <>
      <PageHeader
        thread={<FinanceThread page="statements" />}
        views={
          <Capsules
            label="Statement"
            value={kind}
            onChange={setKind}
            items={KINDS.map((one) => ({ value: one, label: KIND_WORDS[one] }))}
          />
        }
        actions={
          exports().length > 0 && (
            <button
              ref={exportRef}
              type="button"
              onClick={openExports}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 font-[inherit] text-sm whitespace-nowrap text-muted hover:text-ink"
            >
              Download <Keys combo="shift+d" />
            </button>
          )
        }
      />
      <div className="h-full overflow-auto">
        {kind === "tax" ? (
          <Tax />
        ) : (
          <StatementView
            kind={kind}
            period={period}
            compare={compare}
            onPeriod={setPeriod}
            onCompare={() => comparing.set(!compare)}
          />
        )}
      </div>
    </>
  );
}

// ---- One statement ------------------------------------------------------------------------------

interface Node {
  id: string;
  name: string;
  depth: number;
  accountId: string | null;
  now: number;
  before: number;
  children: Array<Node>;
}

/** A section's rows as a tree by their paths, without the kind in front ("Income:" goes). */
function treeOf(rows: ReadonlyArray<StatementRow>, before: ReadonlyArray<StatementRow>) {
  const roots: Array<Node> = [];
  const at = new Map<string, Node>();
  const add = (row: StatementRow, column: "now" | "before") => {
    const parts = row.path.split(":");
    const steps = parts.length > 1 ? parts.slice(1) : parts;
    let siblings = roots;
    for (let depth = 0; depth < steps.length; depth++) {
      const id = steps.slice(0, depth + 1).join(":");
      let node = at.get(id);
      if (!node) {
        node = { id, name: steps[depth], depth, accountId: null, now: 0, before: 0, children: [] };
        at.set(id, node);
        siblings.push(node);
      }
      node[column] += row.minor;
      if (depth === steps.length - 1) {
        node.accountId = row.accountId;
      }
      siblings = node.children;
    }
  };
  for (const row of rows) {
    add(row, "now");
  }
  for (const row of before) {
    add(row, "before");
  }
  const sort = (nodes: Array<Node>) => {
    nodes.sort((a, b) => Math.abs(b.now) - Math.abs(a.now) || a.name.localeCompare(b.name));
    for (const node of nodes) {
      sort(node.children);
    }
  };
  sort(roots);
  return roots;
}

interface Line {
  id: string;
  kind: "section" | "row" | "total" | "grand";
  node?: Node;
  label: string;
  now: number;
  before: number;
  depth: number;
}

function StatementView({
  kind,
  period,
  compare,
  onPeriod,
  onCompare,
}: {
  kind: Exclude<Kind, "tax">;
  period: Period;
  compare: boolean;
  onPeriod: (period: Period) => void;
  onCompare: () => void;
}) {
  const router = useRouter();
  const asOf = kind === "balance";
  const prior = asOf
    ? { from: period.from, to: previousPeriod(period).to }
    : previousPeriod(period);
  const input = (one: Period) =>
    asOf ? { kind, to: one.to } : { kind, from: one.from, to: one.to };
  const now = useQuery(orpc.report.statement.queryOptions({ input: input(period) }));
  const before = useQuery({
    ...orpc.report.statement.queryOptions({ input: input(prior) }),
    enabled: compare,
  });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const data = now.data;
  const c = data?.currency ?? "USD";
  const showBefore = compare && Boolean(before.data);

  const lines: Array<Line> = [];
  if (data) {
    for (const section of data.sections) {
      const earlier = before.data?.sections.find((one) => one.title === section.title);
      lines.push({
        id: `s:${section.title}`,
        kind: "section",
        label: section.title,
        now: 0,
        before: 0,
        depth: 0,
      });
      const walk = (nodes: ReadonlyArray<Node>) => {
        for (const node of nodes) {
          lines.push({
            id: `${section.title}:${node.id}`,
            kind: "row",
            node,
            label: node.name,
            now: node.now,
            before: node.before,
            depth: node.depth,
          });
          if (open.has(`${section.title}:${node.id}`)) {
            walk(node.children);
          }
        }
      };
      walk(treeOf(section.rows, earlier?.rows ?? []));
      lines.push({
        id: `t:${section.title}`,
        kind: "total",
        label: `Total ${section.title.toLowerCase()}`,
        now: section.totalMinor,
        before: earlier?.totalMinor ?? 0,
        depth: 0,
      });
    }
    for (const total of data.totals) {
      lines.push({
        id: `g:${total.label}`,
        kind: "grand",
        label: total.label,
        now: total.minor,
        before: before.data?.totals.find((one) => one.label === total.label)?.minor ?? 0,
        depth: 0,
      });
    }
  }
  const rows = lines.filter((one) => one.kind === "row");
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  const showEntries = (line: Line) =>
    line.node?.accountId &&
    void router.navigate({ to: "/finance/ledger", search: { account: line.node.accountId } });

  const nav = useListNav({
    items: rows,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: "", label: one.label, icon: icon("statements") }),
    noun: ["account", "accounts"],
    selectable: false,
    onOpen: (one) => (one.node && one.node.children.length > 0 ? toggle(one.id) : showEntries(one)),
  });
  useKeys([
    {
      id: "statements.unfold-all",
      keys: "shift+e",
      title: "Unfold every account",
      group: "Statement",
      run: () => {
        const all = new Set<string>();
        for (const section of data?.sections ?? []) {
          const mark = (nodes: ReadonlyArray<Node>) => {
            for (const node of nodes) {
              if (node.children.length > 0) {
                all.add(`${section.title}:${node.id}`);
                mark(node.children);
              }
            }
          };
          mark(treeOf(section.rows, []));
        }
        setOpen(open.size > 0 ? new Set() : all);
      },
    },
  ]);
  const menuOf = (line: Line): Array<MenuEntry> => [
    ...(line.node && line.node.children.length > 0
      ? [
          {
            id: "toggle",
            label: open.has(line.id) ? "Fold" : "Unfold",
            keys: "enter",
            onSelect: () => toggle(line.id),
          },
        ]
      : []),
    ...(line.node?.accountId
      ? [
          {
            id: "entries",
            label: "Show its entries in the ledger",
            icon: icon("ledger"),
            onSelect: () => showEntries(line),
          },
        ]
      : []),
  ];

  const cols = showBefore
    ? "[--cols:minmax(0,1fr)_minmax(120px,auto)_minmax(120px,auto)_minmax(100px,auto)] @max-[640px]:[--cols:minmax(0,1fr)_auto_auto]"
    : "[--cols:minmax(0,1fr)_minmax(140px,auto)]";

  return (
    <div className="@container pb-28">
      <div className="flex flex-wrap items-center gap-3 px-[22px] pt-4 pb-3">
        <PeriodButton value={period} onChange={onPeriod} asOf={asOf} />
        <button
          type="button"
          aria-pressed={compare}
          onClick={onCompare}
          className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border-0 px-3.5 font-[inherit] text-sm ${compare ? "bg-tint text-ink" : "bg-transparent text-muted hover:text-ink"}`}
        >
          {compare ? "Compared with the period before" : "Compare"} <Keys combo="shift+c" />
        </button>
        <span className="flex-1" />
        {data && <span className="text-sm text-muted">In {c}</span>}
      </div>
      {now.isPending ? (
        <TableSkeleton rows={12} />
      ) : now.isError || !data ? (
        <EmptyState next={<Button onClick={() => void now.refetch()}>Try again</Button>}>
          Couldn’t work out the statement. {messageOf(now.error, "")}
        </EmptyState>
      ) : (
        <>
          {data.hidden && (
            <p className="m-0 px-[22px] pb-2 text-sm text-muted">
              Partner capital and draws are left out: you don’t read them.
            </p>
          )}
          <div className={`bw-table ${cols}`} aria-label={KIND_WORDS[kind]} {...nav.listProps}>
            <div className="tr th">
              <span>Account</span>
              <span className="num">{asOf ? shortTo(period.to) : "This period"}</span>
              {showBefore && (
                <>
                  <span className="num">{asOf ? shortTo(prior.to) : "Period before"}</span>
                  <span className="num @max-[640px]:hidden">Change</span>
                </>
              )}
            </div>
            {lines.map((line) =>
              line.kind === "row" ? (
                <div
                  key={line.id}
                  className="tg"
                  {...nav.rowProps(line)}
                  aria-expanded={
                    line.node && line.node.children.length > 0 ? open.has(line.id) : undefined
                  }
                  onContextMenu={contextMenu(() => menuOf(line))}
                >
                  <div className="tr">
                    <Cells
                      line={line}
                      c={c}
                      showBefore={showBefore}
                      label={
                        <span className="c" style={{ paddingLeft: 4 + line.depth * 18 }}>
                          {line.node && line.node.children.length > 0 ? (
                            <button
                              type="button"
                              aria-label={open.has(line.id) ? "Fold" : "Unfold"}
                              onClick={() => toggle(line.id)}
                              className="mr-1 inline-flex size-5 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-faint hover:text-ink"
                            >
                              <span
                                className={`inline-block transition-transform ${open.has(line.id) ? "rotate-90" : ""}`}
                              >
                                ›
                              </span>
                            </button>
                          ) : (
                            <span className="mr-1 inline-block w-5" />
                          )}
                          {line.label}
                        </span>
                      }
                    />
                  </div>
                </div>
              ) : line.kind === "section" ? (
                <div key={line.id} className="tr pt-3">
                  <span className="col-span-full text-xs font-semibold tracking-wide text-faint uppercase">
                    {line.label}
                  </span>
                </div>
              ) : (
                <div key={line.id} className={`tr ${line.kind === "grand" ? "grand" : "total"}`}>
                  <Cells
                    line={line}
                    c={c}
                    showBefore={showBefore}
                    label={<span className="c">{line.label}</span>}
                  />
                </div>
              ),
            )}
          </div>
        </>
      )}
      <Dock
        items={[
          { keys: "enter", label: "unfold", ids: [] },
          { keys: "shift+p", label: "period", ids: [] },
          { keys: "shift+c", label: "compare", ids: ["statements.compare"] },
          { keys: "mod+k", label: "everything", ids: [] },
        ]}
      />
    </div>
  );
}

function exportHref(kind: Exclude<Kind, "tax">, period: Period, format: string) {
  const query = new URLSearchParams({ to: period.to, format });
  if (kind !== "balance") {
    query.set("from", period.from);
  }
  return `/api/v1/exports/statements/${kind}?${query.toString()}`;
}

const shortTo = (day: string) => `At ${fullDay(day)}`;

function Cells({
  line,
  c,
  showBefore,
  label,
}: {
  line: Line;
  c: string;
  showBefore: boolean;
  label: React.ReactNode;
}) {
  const change = line.now - line.before;
  return (
    <>
      {label}
      <span className={`num ${line.now < 0 ? "bad" : ""}`}>{amount(line.now, c)}</span>
      {showBefore && (
        <>
          <span className="num muted">{amount(line.before, c)}</span>
          <span
            className={`num @max-[640px]:hidden ${change > 0 ? "good" : change < 0 ? "bad" : "faint"}`}
          >
            {change === 0
              ? "–"
              : `${change > 0 ? "+" : "−"}${amount(Math.abs(change), c, { whole: true })}`}
          </span>
        </>
      )}
    </>
  );
}

// ---- Tax ----------------------------------------------------------------------------------------

function Tax() {
  const { mayAny } = useMay();
  const tax = useQuery({
    ...orpc.tax.summary.queryOptions(),
    enabled: mayAny(["ledger.view", "tax.manage", "expense.view.all"]),
  });
  const data = tax.data;
  if (tax.isPending) {
    return <TableSkeleton rows={8} />;
  }
  if (tax.isError || !data) {
    return (
      <EmptyState next={<Button onClick={() => void tax.refetch()}>Try again</Button>}>
        Couldn’t read the tax figures. {messageOf(tax.error, "")}
      </EmptyState>
    );
  }
  const c = data.baseCurrency;
  return (
    <div className="pb-28">
      <div className="bw-table mt-3 [--cols:minmax(0,1fr)_160px]" aria-label="Tax">
        <div className="tr th">
          <span>What</span>
          <span className="num">{c}</span>
        </div>
        <div className="tr">
          <span className="c">Withheld from vendors, still to deposit</span>
          <span className={`num ${data.withholdingPayableMinor > 0 ? "bad" : ""}`}>
            {amount(data.withholdingPayableMinor, c)}
          </span>
        </div>
        <div className="tr">
          <span className="c">Withheld by clients, claimable</span>
          <span className="num">{amount(data.withheldByClientsMinor, c)}</span>
        </div>
        <div className="tr">
          <span className="c">Advance tax paid at source, claimable</span>
          <span className="num">{amount(data.advanceTaxMinor, c)}</span>
        </div>
        {data.feeTaxesThisYear.length > 0 && (
          <>
            <div className="tr pt-3">
              <span className="col-span-full text-xs font-semibold tracking-wide text-faint uppercase">
                Taxes on fees this year
              </span>
            </div>
            {data.feeTaxesThisYear.map((one) => (
              <div key={one.path} className="tr">
                <span className="c pl-6">
                  <AccountPath path={one.path} />
                </span>
                <span className="num">{amount(one.minor, c)}</span>
              </div>
            ))}
          </>
        )}
        {data.cashLimit && (
          <div className="tr">
            <span className="c">Largest cash payment allowed</span>
            <span className="num">{amount(data.cashLimit.minor, data.cashLimit.currency)}</span>
          </div>
        )}
      </div>
      <section className="mt-8 px-[22px]" aria-label="Due next">
        <h2 className="m-0 mb-2 text-sm font-semibold">Due next</h2>
        {data.upcoming.length === 0 ? (
          <p className="m-0 text-sm text-muted">Nothing due.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {data.upcoming.map((one) => (
              <li
                key={`${one.key}-${one.dueOn}`}
                className="flex items-baseline justify-between gap-3 border-t border-line py-2 text-sm first:border-t-0"
              >
                <span className="min-w-0 truncate">{one.label}</span>
                <span className="text-muted">{fullDay(one.dueOn)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="m-0 mt-4 flex items-center gap-1.5 text-xs text-faint">
          <Glyph name="statements" size={12} />
          {data.pack ? data.pack.notice : "No tax pack chosen. Not tax advice either way."}
        </p>
      </section>
    </div>
  );
}
