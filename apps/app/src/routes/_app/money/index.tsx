import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { formatDay, formatMoney } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import {
  Choice,
  CURRENCIES,
  emptyLine,
  formatAmounts,
  invoiceLabel,
  LinesEditor,
  readLines,
  StatePill,
} from "#/components/money.tsx";
import type { Invoice, LineDraft } from "#/components/money.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export const Route = createFileRoute("/_app/money/")({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(orpc.money.summary.queryOptions()),
      context.queryClient.ensureInfiniteQueryData(invoicePages("all")),
    ]),
  head: () => ({ meta: [{ title: "Money · Basewyse" }] }),
  component: MoneyPage,
  errorComponent: NotForYou,
});

const FILTERS = [
  { value: "all", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "open", label: "Open" },
  { value: "overdue", label: "Overdue" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
] as const;
type Filter = (typeof FILTERS)[number]["value"];

/** The invoices one filter shows, fifty at a time (docs/api.md, `invoice.list`). */
function invoicePages(filter: Filter) {
  return orpc.invoice.list.infiniteOptions({
    input: (after: string | undefined) => ({
      after,
      limit: 50,
      state: filter === "all" ? undefined : filter,
    }),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

function matches(invoice: Invoice, filter: Filter) {
  switch (filter) {
    case "all": {
      return true;
    }
    case "open": {
      return invoice.state === "sent" || invoice.state === "partly_paid";
    }
    case "overdue": {
      return invoice.overdue;
    }
    default: {
      return invoice.state === filter;
    }
  }
}

function MoneyPage() {
  const summary = useQuery(orpc.money.summary.queryOptions());
  const [filter, setFilter] = useState<Filter>("all");
  const invoices = useInfiniteQuery(invoicePages(filter));
  const [adding, setAdding] = useState(false);
  const shown = (invoices.data?.pages ?? [])
    .flatMap((page) => page.invoices)
    .filter((one) => matches(one, filter));
  const figures = summary.data;

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Money</h1>
        <LiveBadge />
        {!adding && (
          <button type="button" className="btn btn-accent" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} />
            New invoice
          </button>
        )}
      </header>

      <section aria-label="Figures" className="grid gap-3 md:grid-cols-3">
        <Figure
          label="Invoiced this month"
          value={figures ? formatAmounts(figures.invoicedThisMonth) : "…"}
        />
        <Figure
          label="Paid this month"
          value={figures ? formatAmounts(figures.paidThisMonth) : "…"}
        />
        <Figure
          label="Owed to you"
          value={figures ? formatAmounts(figures.owed) : "…"}
          note={
            figures && figures.overdueCount > 0 ? (
              <button
                type="button"
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-[rgb(242_84_45/0.14)] px-3 font-[inherit] text-[13px] font-semibold text-accent-ink"
                onClick={() => setFilter("overdue")}
              >
                {formatAmounts(figures.overdue)} overdue · {figures.overdueCount}{" "}
                {figures.overdueCount === 1 ? "invoice" : "invoices"}
              </button>
            ) : (
              <span className="text-[13px] text-muted">Nothing overdue</span>
            )
          }
          highlight={(figures?.overdueCount ?? 0) > 0}
        />
      </section>

      {adding && <NewInvoice onDone={() => setAdding(false)} />}

      <section aria-label="Invoices" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="m-0 px-2 text-[20px] font-bold tracking-[-0.02em]">Invoices</h2>
          <div
            className="glass flex max-w-full overflow-x-auto rounded-[20px] p-1 [scrollbar-width:none]"
            role="tablist"
            aria-label="Show"
          >
            {FILTERS.map((one) => (
              <button
                key={one.value}
                type="button"
                role="tab"
                aria-selected={filter === one.value}
                onClick={() => setFilter(one.value)}
                className={`inline-flex h-8 flex-none cursor-pointer items-center rounded-[16px] border-0 px-3.5 font-[inherit] text-sm font-semibold text-ink ${filter === one.value ? "bg-white shadow-[0_2px_8px_rgb(20_20_22/0.1)]" : "bg-transparent text-muted hover:text-ink"}`}
              >
                {one.label}
              </button>
            ))}
          </div>
        </div>
        {invoices.isError ? (
          <p className="glass glass-card m-0 px-6 py-10 text-center text-[15px] text-muted">
            We could not load the invoices. It will retry on its own.
          </p>
        ) : shown.length === 0 ? (
          <div className="glass glass-card px-6 py-12 text-center">
            <p className="m-0 text-[17px] font-semibold">
              {filter === "all" ? "No invoices yet" : "None here"}
            </p>
            <p className="mt-1.5 mb-0 text-[15px] text-muted">
              {filter === "all"
                ? "Start one for a company. It stays a draft until you send it."
                : "Try another filter."}
            </p>
          </div>
        ) : (
          <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
            {shown.map((invoice, index) => (
              <InvoiceRow key={invoice.id} invoice={invoice} first={index === 0} />
            ))}
          </ul>
        )}
        {invoices.hasNextPage && (
          <button
            type="button"
            className="btn self-center"
            disabled={invoices.isFetchingNextPage}
            onClick={() => void invoices.fetchNextPage()}
          >
            {invoices.isFetchingNextPage ? "Loading…" : "Show more"}
          </button>
        )}
      </section>
    </>
  );
}

function Figure({
  label,
  value,
  note,
  highlight = false,
}: {
  label: string;
  value: string;
  note?: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <div
      className={`glass glass-card flex min-h-[132px] flex-col gap-2 px-6 py-5 ${highlight ? "shadow-[var(--bw-glass-shadow),inset_0_0_0_1.5px_rgb(242_84_45/0.45)]" : ""}`}
    >
      <span className="text-sm font-semibold text-muted">{label}</span>
      <span
        className="text-[30px] leading-tight font-bold tracking-[-0.03em] tabular-nums [overflow-wrap:anywhere]"
        suppressHydrationWarning
      >
        {value}
      </span>
      {note && <span className="mt-auto">{note}</span>}
    </div>
  );
}

function InvoiceRow({ invoice, first }: { invoice: Invoice; first: boolean }) {
  return (
    <li className={first ? "" : "border-t border-line"}>
      <Link
        to="/money/$invoiceId"
        params={{ invoiceId: invoice.id }}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(255_255_255/0.45)] md:grid-cols-[110px_minmax(0,1fr)_150px_130px_110px_16px]"
      >
        <span className="text-sm font-semibold tabular-nums">{invoiceLabel(invoice)}</span>
        <span className="col-start-1 flex min-w-0 flex-col md:col-start-2">
          <span className="truncate text-[15px] font-semibold">{invoice.company.name}</span>
          {invoice.project && (
            <span className="truncate text-[13px] text-muted">{invoice.project.name}</span>
          )}
        </span>
        <span
          className={`col-start-1 text-[13px] md:col-start-3 ${invoice.overdue ? "font-semibold text-accent-ink" : "text-muted"}`}
          suppressHydrationWarning
        >
          {invoice.state === "void"
            ? "Voided"
            : invoice.state === "paid"
              ? "Paid in full"
              : invoice.dueOn
                ? `${invoice.overdue ? "Was due" : "Due"} ${formatDay(invoice.dueOn)}`
                : "No due date"}
        </span>
        <span
          className="col-start-2 row-start-1 text-right text-[15px] font-semibold tabular-nums md:col-start-4"
          suppressHydrationWarning
        >
          {formatMoney(invoice.totalMinor, invoice.currency)}
          {invoice.state === "partly_paid" && (
            <span className="block text-xs font-medium text-muted">
              {formatMoney(invoice.dueMinor, invoice.currency)} owed
            </span>
          )}
        </span>
        <span className="col-start-2 row-start-2 justify-self-end md:col-start-5 md:row-start-1">
          <StatePill invoice={invoice} />
        </span>
        <span className="hidden md:block">
          <Icon name="chevron" size={16} color="var(--bw-muted)" />
        </span>
      </Link>
    </li>
  );
}

/** Starts a draft: for which company and project, in what currency, due when, and its lines. */
function NewInvoice({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const companies = useQuery(orpc.company.list.queryOptions());
  const projects = useQuery(orpc.project.list.queryOptions());
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("none");
  const [currency, setCurrency] = useState<string>("USD");
  const [dueOn, setDueOn] = useState("");
  const [lines, setLines] = useState<Array<LineDraft>>([emptyLine()]);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const companyProjects = (projects.data ?? []).filter((one) => one.company?.id === companyId);

  return (
    <form
      className="glass glass-card flex flex-col gap-4 p-6"
      aria-label="New invoice"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">New invoice</h2>
        <button
          type="button"
          className="btn btn-glass btn-small btn-round !size-9"
          aria-label="Close"
          onClick={onDone}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Choice
          label="Company"
          id="invoice-company"
          value={companyId}
          placeholder={
            (companies.data ?? []).length === 0 ? "Add a company first" : "Choose a company"
          }
          options={(companies.data ?? []).map((one) => ({ value: one.id, label: one.name }))}
          onChange={(next) => {
            setCompanyId(next);
            setProjectId("none");
          }}
        />
        <Choice
          label="Project (optional)"
          id="invoice-project"
          value={projectId}
          options={[
            { value: "none", label: "No project" },
            ...companyProjects.map((one) => ({ value: one.id, label: one.name })),
          ]}
          onChange={setProjectId}
        />
        <Choice
          label="Currency"
          id="invoice-currency"
          value={currency}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
        <Field>
          <FieldLabel className="label">Due on (optional)</FieldLabel>
          <Input
            type="date"
            value={dueOn}
            onValueChange={(next) => setDueOn(next)}
            className="control"
          />
        </Field>
      </div>
      <LinesEditor lines={lines} currency={currency} onChange={setLines} />
      <Field>
        <FieldLabel className="label">Notes (optional)</FieldLabel>
        <Textarea
          rows={2}
          maxLength={5000}
          value={notes}
          onValueChange={(next) => setNotes(next)}
          placeholder="Bank details, thanks, what it covers."
          className="control !h-auto min-h-[72px] resize-y py-3 leading-relaxed"
        />
      </Field>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-3">
        <SubmitButton
          className="btn btn-ink"
          onSubmit={async () => {
            setError(null);
            if (!companyId) {
              setError("Choose the company it is for.");
              return;
            }
            const read = readLines(lines, currency);
            if (!read.ok) {
              setError(read.error);
              return;
            }
            try {
              const made = await client.invoice.create({
                companyId,
                projectId: projectId === "none" ? null : projectId,
                currency,
                dueOn: dueOn || null,
                notes,
                lines: read.lines,
              });
              await queryClient.invalidateQueries();
              onDone();
              await navigate({ to: "/money/$invoiceId", params: { invoiceId: made.id } });
            } catch {
              setError("Could not save the invoice. Try again.");
            }
          }}
        >
          Save draft
        </SubmitButton>
      </div>
    </form>
  );
}

function NotForYou() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">Money is for owners and admins</p>
      <p className="mt-1.5 mb-4 text-[15px] text-muted">
        Ask an owner of this workspace if you need to see an invoice.
      </p>
      <Link to="/inbox" className="btn btn-glass btn-small text-ink no-underline">
        The inbox
      </Link>
    </div>
  );
}
