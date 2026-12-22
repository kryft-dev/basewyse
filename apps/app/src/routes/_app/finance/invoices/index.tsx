import { ProgrammeField, useProgrammes } from "#/components/work/programmes.tsx";
// Invoices (docs/ux/README.md section 9, "Receivables and invoices"): every invoice as one row,
// drafts first then the newest number, a page at a time as the list scrolls. Capsules pick the
// state, F filters by client. C starts a draft, Space peeks, Enter opens; R, ⇧P, ⇧S and ⇧L act
// on the row.
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import {
  amount,
  ChoiceField,
  CURRENCIES,
  FinanceThread,
  FormDialog,
  icon,
  messageOf,
  shortDay,
  TableSkeleton,
  useBooks,
  useMay,
} from "#/components/finance/common.tsx";
import {
  fromSummary,
  InvoicePeek,
  invoiceMenu,
  refreshMoney,
  stateWord,
  useInvoiceActions,
  useInvoiceKeys,
} from "#/components/finance/invoices.tsx";
import type { InvoiceSummary } from "#/components/finance/invoices.tsx";
import { dealKey, dueDay, invoiceKey } from "#/lib/format.ts";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import type { ListRowProps } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules, FilterChips, useUrlFilters } from "#/ui/capsules.tsx";
import type { FilterField } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { List, Row } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";
import { BulkBar, Dock, PageHeader } from "#/ui/pane.tsx";
import { toast } from "#/ui/toast.tsx";

const VIEWS = ["all", "draft", "open", "overdue", "paid", "void"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = {
  all: "All",
  draft: "Drafts",
  open: "Open",
  overdue: "Late",
  paid: "Paid",
  void: "Void",
};
const EMPTY_WORDS: Record<View, string> = {
  all: "No invoices yet.",
  draft: "No drafts waiting to go.",
  open: "Nothing is owed right now.",
  overdue: "Nothing is late. Every open invoice is still within its terms.",
  paid: "Nothing paid yet.",
  void: "Nothing voided.",
};

export const Route = createFileRoute("/_app/finance/invoices/")({
  staticData: { pane: "bare" },
  validateSearch: z.object({
    view: z.enum(VIEWS).optional(),
    filter: z.string().optional(),
    new: z.union([z.boolean(), z.number(), z.string()]).optional(),
  }),
  head: () => ({ meta: [{ title: "Invoices · Basewyse" }] }),
  component: InvoicesPage,
});

function pages(view: View, companyId: string | undefined) {
  return orpc.invoice.list.infiniteOptions({
    input: (after: string | undefined) => ({
      after,
      limit: 100,
      state: view === "all" ? undefined : view,
      companyId,
    }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

function InvoicesPage() {
  const router = useRouter();
  const navigate = useNavigate({ from: "/finance/invoices/" });
  const search = Route.useSearch();
  const view: View = search.view ?? "all";
  const { may } = useMay();
  const { filters, clear } = useUrlFilters();
  const companyId = filters.find((one) => one.field === "client")?.value;
  const actions = useInvoiceActions();
  const [peekId, setPeekId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const companies = useQuery(orpc.company.list.queryOptions());
  const list = useInfiniteQuery(pages(view, companyId));
  const shown = (list.data?.pages ?? []).flatMap((page) => page.invoices);
  const openInvoice = (one: { id: string }) =>
    void router.navigate({ to: "/finance/invoices/$invoiceId", params: { invoiceId: one.id } });

  // Another page's "New invoice" (C anywhere, ⌘K) lands here with ?new.
  const showNew = creating || Boolean(search.new);
  const closeNew = () => {
    setCreating(false);
    if (search.new) {
      void navigate({ search: (prev) => ({ ...prev, new: undefined }), replace: true });
    }
  };

  // The next page loads as the end of the list comes into view.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    const element = end.current;
    if (!element || !hasNextPage) {
      return;
    }
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((one) => one.isIntersecting) && !isFetchingNextPage) {
        void fetchNextPage();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, shown.length]);

  const nav = useListNav({
    items: shown,
    getId: (one) => one.id,
    subjectOf: (one) => ({
      key: invoiceKey(one.number),
      label: one.company.name,
      icon: icon("invoice"),
    }),
    noun: ["invoice", "invoices"],
    onOpen: openInvoice,
    onPeek: (one) => setPeekId(one?.id ?? null),
    peekId,
  });
  useInvoiceKeys(actions, () => nav.targets().map(fromSummary));

  const setView = (next: View) => {
    setPeekId(null);
    void navigate({ search: (prev) => ({ ...prev, view: next === "all" ? undefined : next }) });
  };
  useKeys([
    {
      id: "invoices.new",
      keys: "c",
      title: "New invoice",
      group: "Create",
      icon: icon("plus"),
      enabled: may("invoice.create"),
      run: () => setCreating(true),
    },
    ...VIEWS.map((value, index) => ({
      id: `invoices.view-${value}`,
      keys: `alt+${index + 1}`,
      title: `Show ${value === "all" ? "every invoice" : VIEW_WORDS[value].toLowerCase()}`,
      group: "View",
      run: () => setView(value),
    })),
  ]);

  const fields: ReadonlyArray<FilterField> = [
    {
      id: "client",
      label: "Client",
      values: (companies.data ?? []).map((one) => ({ value: one.id, label: one.name })),
    },
  ];
  const remindable = nav.selected
    .map(fromSummary)
    .filter((one) => one.state === "sent" || one.state === "partly_paid");

  return (
    <>
      <PageHeader
        thread={<FinanceThread page="invoices" />}
        views={
          <Capsules
            label="Invoices"
            value={view}
            onChange={setView}
            items={VIEWS.map((value) => ({ value, label: VIEW_WORDS[value] }))}
          />
        }
        actions={
          may("invoice.create") && (
            <Button tone="primary" icon="plus" keys="c" onClick={() => setCreating(true)}>
              New invoice
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-[22px] pt-1 pb-2">
        <FilterChips fields={fields} />
      </div>

      {list.isPending ? (
        <TableSkeleton />
      ) : list.isError ? (
        <EmptyState next={<Button onClick={() => void list.refetch()}>Try again</Button>}>
          Couldn’t load the invoices. {messageOf(list.error, "")}
        </EmptyState>
      ) : shown.length === 0 ? (
        companyId ? (
          <EmptyState next={<Button onClick={clear}>Clear filters</Button>}>
            No {view === "all" ? "invoice" : VIEW_WORDS[view].toLowerCase()} for this client.
          </EmptyState>
        ) : (
          <EmptyState
            next={
              view === "all" && may("invoice.create") ? (
                <Button keys="c" onClick={() => setCreating(true)}>
                  New invoice
                </Button>
              ) : undefined
            }
          >
            {EMPTY_WORDS[view]}
          </EmptyState>
        )
      ) : (
        <List label="Invoices" {...nav.listProps} className="pb-28">
          {shown.map((one) => (
            <InvoiceListRow
              key={one.id}
              invoice={one}
              rowProps={nav.rowProps(one)}
              menu={() =>
                invoiceMenu(fromSummary(one), actions, {
                  open: () => openInvoice(one),
                  peek: () => setPeekId(one.id),
                })
              }
            />
          ))}
          <div ref={end} className="h-px" />
          {list.isFetchingNextPage && <TableSkeleton rows={3} />}
        </List>
      )}

      {peekId && (
        <InvoicePeek
          invoiceId={peekId}
          actions={actions}
          onClose={() => setPeekId(null)}
          onExpand={() => openInvoice({ id: peekId })}
        />
      )}
      {showNew && (
        <NewInvoice
          companyId={companyId}
          onClose={closeNew}
          onMade={(id) => {
            setCreating(false);
            openInvoice({ id });
          }}
        />
      )}
      <BulkBar
        count={nav.selection.size}
        noun={["invoice", "invoices"]}
        onClear={nav.clearSelection}
        actions={
          actions.mayRemind && remindable.length > 0
            ? [
                {
                  label: `Remind ${remindable.length}`,
                  keys: "r",
                  onClick: () => actions.remind(remindable),
                },
              ]
            : []
        }
      />
      <Dock
        items={[
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "c", label: "new", ids: ["invoices.new"] },
          { keys: "f", label: "filter", ids: ["filter.add"] },
          { keys: "mod+k", label: "everything", ids: ["command.open"] },
        ]}
      />
      {actions.dialog}
    </>
  );
}

function InvoiceListRow({
  invoice,
  rowProps,
  menu,
}: {
  invoice: InvoiceSummary;
  rowProps: ListRowProps;
  menu: () => ReturnType<typeof invoiceMenu>;
}) {
  const closed = invoice.state !== "sent" && invoice.state !== "partly_paid";
  const owing = !closed && invoice.dueMinor !== invoice.totalMinor;
  return (
    <Row
      {...rowProps}
      onContextMenu={contextMenu(menu)}
      itemKey={invoiceKey(invoice.number)}
      title={invoice.company.name}
      sub={[
        invoice.project?.name,
        owing ? `${amount(invoice.dueMinor, invoice.currency, { whole: true })} still owed` : "",
      ]
        .filter(Boolean)
        .join(" · ")}
      meta={
        <span className={`inline-block w-[72px] ${invoice.overdue ? "text-bad" : ""}`}>
          {stateWord(invoice)}
        </span>
      }
      due={
        invoice.state === "draft"
          ? { label: "", tone: "plain" }
          : closed
            ? { label: shortDay(invoice.issuedOn), tone: "plain" }
            : dueDay(invoice.dueOn)
      }
      dim={invoice.state === "void"}
      amount={amount(invoice.totalMinor, invoice.currency)}
    />
  );
}

/** A new draft: for which client, project and deal, in which currency. */
function NewInvoice({
  companyId: preset,
  onClose,
  onMade,
}: {
  companyId: string | undefined;
  onClose: () => void;
  onMade: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { base } = useBooks();
  const companies = useQuery(orpc.company.list.queryOptions());
  const projects = useQuery(orpc.project.list.queryOptions());
  const [companyId, setCompanyId] = useState<string | null>(preset ?? null);
  const [projectId, setProjectId] = useState<string>("none");
  const [programmeId, setProgrammeId] = useState<string | null>(null);
  const [dealId, setDealId] = useState<string>("none");
  const deals = useQuery({
    ...orpc.invoice.dealOptions.queryOptions({ input: { companyId: companyId ?? "" } }),
    enabled: companyId !== null,
  });
  const programmes = useProgrammes(companyId);
  const [currency, setCurrency] = useState<string>(base);
  const theirs = (projects.data ?? []).filter((one) => one.company?.id === companyId);
  return (
    <FormDialog
      title="New invoice"
      sub="Starts a draft. Write its lines on the next page, then send it when it is right."
      submit="Start draft"
      onClose={onClose}
      onSubmit={async () => {
        if (!companyId) {
          return "Choose the client it is for.";
        }
        try {
          const made = await client.invoice.create({
            companyId,
            projectId: projectId === "none" ? null : projectId,
            programmeId: projectId === "none" ? programmeId : null,
            dealId: dealId === "none" ? undefined : dealId,
            currency,
          });
          queryClient.setQueryData(orpc.invoice.get.queryKey({ input: { id: made.id } }), made);
          refreshMoney(queryClient);
          onMade(made.id);
          toast(`Draft started for ${made.company.name}`);
          return null;
        } catch (error) {
          return messageOf(error, "Couldn't start the draft.");
        }
      }}
    >
      <ChoiceField
        label="Client"
        value={companyId}
        placeholder="Choose a client…"
        options={(companies.data ?? []).map((one) => ({ value: one.id, label: one.name }))}
        onChange={(next) => {
          if (next === companyId) {
            return;
          }
          setCompanyId(next);
          setProjectId("none");
          setProgrammeId(null);
          setDealId("none");
        }}
      />
      <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-3">
        <ChoiceField
          label="Project"
          value={projectId}
          options={[
            { value: "none", label: "No project" },
            ...theirs.map((one) => ({ value: one.id, label: one.name })),
          ]}
          onChange={(value) => {
            setProjectId(value);
            setProgrammeId(null);
          }}
        />
        <ChoiceField
          label="Currency"
          value={currency}
          options={[...new Set([base, ...CURRENCIES])].map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
      </div>
      {companyId && deals.isPending && <p className="m-0 text-sm text-muted">Loading deals…</p>}
      {companyId && !deals.isPending && (
        <ChoiceField
          label="Billed deal"
          value={dealId}
          options={[
            {
              value: "none",
              label: projectId === "none" ? "No deal" : "Use project deal if available",
            },
            ...(deals.data?.deals ?? []).map((deal) => ({
              value: deal.id,
              label: `${dealKey(deal.number)} · ${deal.title}`,
            })),
          ]}
          onChange={setDealId}
        />
      )}
      {deals.isError && (
        <p className="m-0 text-sm text-bad">{messageOf(deals.error, "Couldn't load deals.")}</p>
      )}
      {projectId === "none" ? (
        <ProgrammeField
          programmes={programmes.data?.programmes ?? []}
          value={programmeId}
          onChange={setProgrammeId}
        />
      ) : (
        theirs.find((one) => one.id === projectId)?.programme && (
          <p className="m-0 text-sm text-muted">
            Programme · {theirs.find((one) => one.id === projectId)?.programme?.name}
          </p>
        )
      )}
    </FormDialog>
  );
}
