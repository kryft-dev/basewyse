// Receivables (docs/ux/README.md section 9, frame 05; G F): the total owed as a big figure, the
// aging bar with its legend, then every open invoice grouped by how late it is (or by client),
// each group with its total. R reminds the focused invoice; X then R reminds several. Space peeks.
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouteContext, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { z } from "zod";

import {
  amount,
  FinanceThread,
  icon,
  messageOf,
  shortDay,
  TableSkeleton,
  useMay,
} from "#/components/finance/common.tsx";
import {
  fromAging,
  InvoicePeek,
  invoiceMenu,
  remindedWords,
  useInvoiceActions,
  useInvoiceKeys,
} from "#/components/finance/invoices.tsx";
import type { Aging, AgingInvoice } from "#/components/finance/invoices.tsx";
import { deviceValue } from "#/lib/device.ts";
import { count, invoiceKey } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { BigFigure, EmptyState } from "#/ui/content.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { GroupHeader, List, Row } from "#/ui/list.tsx";
import { contextMenu, openMenu } from "#/ui/menu.tsx";
import { BulkBar, Dock, PageHeader } from "#/ui/pane.tsx";

const VIEWS = ["age", "client"] as const;
type View = (typeof VIEWS)[number];

export const Route = createFileRoute("/_app/finance/receivables")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ view: z.enum(VIEWS).optional() }),
  loader: ({ context }) => context.queryClient.prefetchQuery(orpc.report.aging.queryOptions()),
  head: () => ({ meta: [{ title: "Receivables · Basewyse" }] }),
  component: ReceivablesPage,
});

type Bucket = AgingInvoice["bucket"];
/** Latest first, as frame 05 reads: what needs chasing most is at the top. */
const BUCKETS: ReadonlyArray<Bucket> = ["90+", "61-90", "31-60", "1-30", "current"];
const BUCKET_WORDS: Record<Bucket, string> = {
  "90+": "90+ days",
  "61-90": "61–90 days",
  "31-60": "31–60 days",
  "1-30": "1–30 days",
  current: "Not due",
};
const LEGEND_WORDS: Record<Bucket, string> = {
  current: "Not due",
  "1-30": "1–30",
  "31-60": "31–60",
  "61-90": "61–90",
  "90+": "90+",
};

type Order = "late" | "amount" | "client";
const ordering = deviceValue<Order>(
  "receivables.order",
  z.enum(["late", "amount", "client"]),
  "late",
);
const ORDER_WORDS: Record<Order, string> = {
  late: "Most late first",
  amount: "Largest first",
  client: "Client",
};

const collapsedGroups = deviceValue<ReadonlyArray<string>>(
  "receivables.collapsed",
  z.array(z.string()),
  [],
);

function sorter(order: Order) {
  return (a: AgingInvoice, b: AgingInvoice) =>
    order === "amount"
      ? b.dueBaseMinor - a.dueBaseMinor
      : order === "client"
        ? a.company.localeCompare(b.company) || b.daysOverdue - a.daysOverdue
        : b.daysOverdue - a.daysOverdue ||
          (a.dueOn ?? "").localeCompare(b.dueOn ?? "") ||
          b.dueBaseMinor - a.dueBaseMinor;
}

interface Group {
  id: string;
  label: string;
  bucket?: Bucket;
  rows: Array<AgingInvoice>;
  totalMinor: number;
}

function groupsOf(data: Aging, view: View, order: Order): Array<Group> {
  const sorted = [...data.invoices].sort(sorter(order));
  if (view === "client") {
    const by = new Map<string, Group>();
    for (const one of sorted) {
      const group = by.get(one.companyId) ?? {
        id: one.companyId,
        label: one.company,
        rows: [],
        totalMinor: 0,
      };
      group.rows.push(one);
      group.totalMinor += one.dueBaseMinor;
      by.set(one.companyId, group);
    }
    return [...by.values()].sort((a, b) => b.totalMinor - a.totalMinor);
  }
  return BUCKETS.flatMap((bucket) => {
    const rows = sorted.filter((one) => one.bucket === bucket);
    return rows.length === 0
      ? []
      : [
          {
            id: bucket,
            label: BUCKET_WORDS[bucket],
            bucket,
            rows,
            totalMinor: rows.reduce((sum, one) => sum + one.dueBaseMinor, 0),
          },
        ];
  });
}

function ReceivablesPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/finance/receivables" });
  const { workspace } = useRouteContext({ from: "/_app" });
  const { may } = useMay();
  const search = Route.useSearch();
  const view: View = search.view ?? "age";
  const order = ordering.use();
  const collapsed = new Set(collapsedGroups.use());
  const actions = useInvoiceActions();
  const display = useRef<HTMLButtonElement>(null);
  const [peekId, setPeekId] = useState<string | null>(null);

  const aging = useQuery(orpc.report.aging.queryOptions());
  const data = aging.data;
  const groups = data ? groupsOf(data, view, order) : [];
  const shown = groups.flatMap((group) => (collapsed.has(group.id) ? [] : group.rows));
  const c = data?.currency ?? "USD";
  const openInvoice = (one: { id: string }) =>
    void router.navigate({ to: "/finance/invoices/$invoiceId", params: { invoiceId: one.id } });

  const nav = useListNav({
    items: shown,
    getId: (one) => one.id,
    subjectOf: (one) => ({
      key: invoiceKey(one.number),
      label: one.company,
      icon: icon("invoice"),
    }),
    noun: ["invoice", "invoices"],
    onOpen: openInvoice,
    onPeek: (one) => setPeekId(one?.id ?? null),
    peekId,
  });
  useInvoiceKeys(actions, () => nav.targets().map(fromAging));

  const toggle = (id: string) =>
    collapsedGroups.set((now) =>
      now.includes(id) ? now.filter((one) => one !== id) : [...now, id],
    );
  const setView = (next: View) => {
    setPeekId(null);
    void navigate({ search: (prev) => ({ ...prev, view: next === "age" ? undefined : next }) });
  };
  const newInvoice = () => void router.navigate({ to: "/finance/invoices", search: { new: true } });
  const openDisplay = () =>
    display.current &&
    void openMenu({
      anchor: display.current,
      label: "Display",
      entries: [
        { kind: "label", id: "order", label: "Order by" },
        ...(["late", "amount", "client"] as const).map((value) => ({
          id: value,
          label: ORDER_WORDS[value],
          checked: order === value,
          onSelect: () => ordering.set(value),
        })),
      ],
    });

  useKeys([
    {
      id: "receivables.new",
      keys: "c",
      title: "New invoice",
      group: "Create",
      icon: icon("plus"),
      enabled: may("invoice.create"),
      run: newInvoice,
    },
    {
      id: "receivables.display",
      keys: "shift+v",
      title: "Display options",
      group: "View",
      icon: icon("filter"),
      run: openDisplay,
    },
    {
      id: "receivables.by-age",
      keys: "alt+1",
      title: "Group by how late",
      group: "View",
      run: () => setView("age"),
    },
    {
      id: "receivables.by-client",
      keys: "alt+2",
      title: "Group by client",
      group: "View",
      run: () => setView("client"),
    },
    {
      id: "receivables.all",
      keys: "alt+3",
      title: "All invoices",
      group: "View",
      run: () => void router.navigate({ to: "/finance/invoices" }),
    },
  ]);

  const total = data?.buckets.reduce((sum, one) => sum + one.minor, 0) ?? 0;
  const late = data?.buckets
    .filter((one) => one.bucket !== "current")
    .reduce((sum, one) => sum + one.minor, 0);
  const selected = nav.selected.map(fromAging);

  return (
    <>
      <PageHeader
        thread={<FinanceThread page="receivables" />}
        views={
          <Capsules<View | "all">
            label="Receivables"
            value={view}
            onChange={(next) => next !== "all" && setView(next)}
            items={[
              { value: "age", label: "By age" },
              { value: "client", label: "By client" },
              { value: "all", label: "All invoices", href: "/finance/invoices" },
            ]}
          />
        }
        actions={
          may("invoice.create") && (
            <Button tone="primary" icon="plus" keys="c" onClick={newInvoice}>
              New invoice
            </Button>
          )
        }
      >
        <button
          ref={display}
          type="button"
          onClick={openDisplay}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 font-[inherit] text-sm whitespace-nowrap text-muted hover:text-ink max-md:hidden"
        >
          Order: {ORDER_WORDS[order].toLowerCase()} <Keys combo="shift+v" />
        </button>
      </PageHeader>

      {aging.isPending ? (
        <TableSkeleton figure />
      ) : aging.isError || !data ? (
        <EmptyState next={<Button onClick={() => void aging.refetch()}>Try again</Button>}>
          Couldn’t read what clients owe. {messageOf(aging.error, "")}
        </EmptyState>
      ) : (
        <>
          <section className="px-[22px] pt-5 pb-5 max-md:px-4" aria-label="What clients owe">
            <BigFigure
              value={amount(total, c, { whole: true })}
              label={
                data.invoices.length === 0
                  ? `owed to ${workspace.name}`
                  : `owed to ${workspace.name} across ${count(data.invoices.length, "invoice")}${late ? `, ${amount(late, c, { whole: true })} of it late` : ""}`
              }
            />
            {total > 0 && <AgingBar data={data} />}
          </section>
          {data.invoices.length === 0 ? (
            <EmptyState
              next={
                may("invoice.create") ? (
                  <Button onClick={newInvoice} keys="c">
                    New invoice
                  </Button>
                ) : undefined
              }
            >
              Nobody owes you anything right now.
            </EmptyState>
          ) : (
            <>
              <div className="flex items-center gap-2 px-[22px] pb-2 text-sm text-muted max-md:hidden">
                <span className="flex-1" />
                {actions.mayRemind && (
                  <span>
                    Select with <Keys combo="x" /> to remind several
                  </span>
                )}
              </div>
              <List label="Invoices owed" {...nav.listProps} className="pb-28">
                {groups.map((group) => (
                  <div
                    key={group.id}
                    role="group"
                    aria-label={group.label}
                    data-bucket={group.bucket}
                  >
                    <GroupHeader
                      icon={group.bucket ? <span className="dot" /> : undefined}
                      label={group.label}
                      count={group.rows.length}
                      total={amount(group.totalMinor, c, { whole: true })}
                      collapsed={collapsed.has(group.id)}
                      onToggle={() => toggle(group.id)}
                    />
                    {!collapsed.has(group.id) &&
                      group.rows.map((one) => (
                        <OwedRow
                          key={one.id}
                          invoice={one}
                          view={view}
                          rowProps={nav.rowProps(one)}
                          menu={() =>
                            invoiceMenu(fromAging(one), actions, {
                              open: () => openInvoice(one),
                              peek: () => setPeekId(one.id),
                            })
                          }
                        />
                      ))}
                  </div>
                ))}
              </List>
            </>
          )}
        </>
      )}

      {peekId && (
        <InvoicePeek
          invoiceId={peekId}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openInvoice({ id: peekId })}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["invoice", "invoices"]}
        onClear={nav.clearSelection}
        actions={
          actions.mayRemind
            ? [{ label: "Remind", keys: "r", onClick: () => actions.remind(selected) }]
            : []
        }
      />
      <Dock
        items={[
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "x", label: "select", ids: ["list.select"] },
          { keys: "r", label: "remind", ids: ["invoice.remind"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
      {actions.dialog}
    </>
  );
}

/** The aging bar: each bucket's share of what is owed, latest in red, and its legend. */
function AgingBar({ data }: { data: Aging }) {
  const total = data.buckets.reduce((sum, one) => sum + one.minor, 0);
  const order: ReadonlyArray<Bucket> = ["current", "1-30", "31-60", "61-90", "90+"];
  const buckets = order.flatMap((bucket) => data.buckets.filter((one) => one.bucket === bucket));
  return (
    <div className="mt-5">
      <div className="bw-aging" role="img" aria-label="What is owed, by how late">
        {buckets.flatMap((one) =>
          one.minor > 0
            ? [
                <span
                  key={one.bucket}
                  data-bucket={one.bucket}
                  style={{ flex: one.minor / total }}
                />,
              ]
            : [],
        )}
      </div>
      <div className="bw-aging-legend">
        {buckets.map((one) => (
          <span
            key={one.bucket}
            data-bucket={one.bucket}
            className="inline-flex items-center gap-1.5"
          >
            <span className="dot" />
            {LEGEND_WORDS[one.bucket]}{" "}
            <b>{amount(one.minor, data.currency, { compact: true, whole: true })}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

function OwedRow({
  invoice,
  view,
  rowProps,
  menu,
}: {
  invoice: AgingInvoice;
  view: View;
  rowProps: ReturnType<ReturnType<typeof useListNav<AgingInvoice>>["rowProps"]>;
  menu: () => ReturnType<typeof invoiceMenu>;
}) {
  const late = invoice.daysOverdue > 0;
  const what = invoice.project?.name ?? "";
  const part = invoice.short
    ? `${amount(invoice.paidMinor, invoice.currency, { whole: true })} of ${amount(invoice.totalMinor, invoice.currency, { whole: true })} paid`
    : "";
  return (
    <Row
      {...rowProps}
      onContextMenu={contextMenu(menu)}
      itemKey={invoiceKey(invoice.number)}
      title={view === "client" ? what || "Invoice" : invoice.company}
      sub={[view === "client" ? "" : what, part].filter(Boolean).join(" · ")}
      due={
        late
          ? { label: `${invoice.daysOverdue}d`, tone: "late" }
          : { label: shortDay(invoice.dueOn), tone: "plain" }
      }
      meta={<span className="inline-block w-[108px] text-right">{remindedWords(invoice)}</span>}
      amount={amount(invoice.dueMinor, invoice.currency)}
    />
  );
}
