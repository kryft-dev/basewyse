import { useProgrammes } from "#/components/work/programmes.tsx";
// One invoice (docs/ux/README.md section 9, "Receivables and invoices"): the reading column holds
// the invoice on a light inner glass panel (a draft's lines edit in place and save as you go), its
// history and what it posted to the ledger; the rail holds client, project, dates and money. Send
// (⇧S), Send reminder (R), Record payment (⇧P) and Copy portal link (⇧L) are in the header, the
// right-click menu and ⌘K. Esc goes back.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import {
  addDays,
  amount,
  CURRENCIES,
  FinanceThread,
  FormDialog,
  icon,
  messageOf,
  shortDay,
  TextField,
  todayIso,
  toMajorText,
  toMinor,
  useBooks,
  useMay,
} from "#/components/finance/common.tsx";
import {
  InvoiceButtons,
  InvoiceHistory,
  invoiceMenu,
  InvoicePanel,
  MoneyRows,
  refreshMoney,
  STATE_WORDS,
  stateWord,
  useInvoiceActions,
  useInvoiceKeys,
} from "#/components/finance/invoices.tsx";
import type { InvoicePage } from "#/components/finance/invoices.tsx";
import { dealKey, invoiceKey } from "#/lib/format.ts";
import { ESC, useEscape, useKeys, useSubject } from "#/lib/keys/index.ts";
import { hrefFor } from "#/lib/objects.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { HrefLink } from "#/ui/href-link.tsx";
import { PropRow, Rail, RailFoot, RailLabel } from "#/ui/list.tsx";
import { contextMenu, openPicker } from "#/ui/menu.tsx";
import { PageHeader, Sheet } from "#/ui/pane.tsx";
import { toast } from "#/ui/toast.tsx";

export const Route = createFileRoute("/_app/finance/invoices/$invoiceId")({
  staticData: { pane: "bare" },
  loader: async ({ context, params }) => {
    const page = await context.queryClient
      .ensureQueryData(orpc.invoice.get.queryOptions({ input: { id: params.invoiceId } }))
      .catch(() => null);
    return { title: page ? `${invoiceKey(page.number)} ${page.company.name}` : "Invoice" };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Invoice"} · Basewyse` }] }),
  component: InvoiceRoute,
});

function InvoiceRoute() {
  const { invoiceId } = Route.useParams();
  const router = useRouter();
  const page = useQuery(orpc.invoice.get.queryOptions({ input: { id: invoiceId } }));
  useEscape(() => {
    if (window.history.length > 1) {
      router.history.back();
    } else {
      void router.navigate({ to: "/finance/invoices" });
    }
  }, ESC.back);
  if (page.isPending) {
    return (
      <>
        <PageHeader
          thread={<FinanceThread page="invoices" tail={[{ label: "Invoice", current: true }]} />}
        />
        <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-8 pt-10" aria-busy="true">
          <span className="h-7 w-56 rounded-[10px] bg-tint" />
          <span className="h-64 w-full rounded-[16px] bg-hover" />
        </div>
      </>
    );
  }
  if (page.isError || !page.data) {
    return (
      <>
        <PageHeader
          thread={<FinanceThread page="invoices" tail={[{ label: "Invoice", current: true }]} />}
        />
        <EmptyState
          next={
            <Button onClick={() => void router.navigate({ to: "/finance/invoices" })}>
              All invoices
            </Button>
          }
        >
          {messageOf(page.error, "This invoice isn’t here, or it isn’t yours to see.")}
        </EmptyState>
      </>
    );
  }
  return <InvoiceView page={page.data} />;
}

/** The draft's caches as they will be after `patch`, until the server answers. */
function patchPage(
  queryClient: QueryClient,
  id: string,
  patch: (page: InvoicePage) => InvoicePage,
) {
  const key = orpc.invoice.get.queryKey({ input: { id } });
  const before = queryClient.getQueryData<InvoicePage>(key);
  if (before) {
    queryClient.setQueryData(key, patch(before));
  }
  return () => before && queryClient.setQueryData(key, before);
}

type Changes = Omit<Parameters<typeof client.invoice.update>[0], "id">;

/** A draft page with a change's plain fields put in at once (lines and client say how themselves). */
function withScalars(page: InvoicePage, changes: Changes): InvoicePage {
  const next = { ...page };
  if (changes.currency !== undefined) {
    next.currency = changes.currency;
  }
  if (changes.issuedOn !== undefined) {
    next.issuedOn = changes.issuedOn;
  }
  if (changes.dueOn !== undefined) {
    next.dueOn = changes.dueOn;
  }
  if (changes.notes !== undefined) {
    next.notes = changes.notes;
  }
  if (changes.advance !== undefined) {
    next.advance = changes.advance;
  }
  return next;
}

/** Saves a change to a draft at once, with Undo that puts back what it was. */
function useDraftChange(page: InvoicePage) {
  const queryClient = useQueryClient();
  return (
    changes: Changes,
    words: string,
    before: Changes,
    optimistic?: (page: InvoicePage) => InvoicePage,
    onSettled?: () => void,
  ) => {
    const rollback = patchPage(
      queryClient,
      page.id,
      optimistic ?? ((one) => withScalars(one, changes)),
    );
    void client.invoice
      .update({ id: page.id, ...changes })
      .then(
        (saved) => {
          queryClient.setQueryData(orpc.invoice.get.queryKey({ input: { id: page.id } }), saved);
          refreshMoney(queryClient);
          toast({
            message: words,
            undo: async () => {
              const back = await client.invoice.update({ id: page.id, ...before });
              queryClient.setQueryData(orpc.invoice.get.queryKey({ input: { id: page.id } }), back);
              refreshMoney(queryClient);
            },
          });
        },
        (error: unknown) => {
          rollback();
          toast({ message: "Couldn't save the draft.", detail: messageOf(error, ""), tone: "bad" });
        },
      )
      .finally(onSettled);
  };
}

function InvoiceView({ page }: { page: InvoicePage }) {
  const router = useRouter();
  const invoiceActions = useInvoiceActions();
  const { may } = useMay();
  const [sheet, setSheet] = useState(false);
  const invoice = { ...page, company: page.company.name };
  const draft = page.state === "draft";
  const editable = draft && may("invoice.create");
  const rail = useRail(page, editable);
  const actions = rail.billingBusy ? { ...invoiceActions, maySend: false } : invoiceActions;
  useSubject({ key: invoiceKey(page.number), label: page.company.name, icon: icon("invoice") });
  useInvoiceKeys(actions, () => [invoice], { scope: "page" });
  useKeys([
    {
      id: "invoice.due",
      keys: "d",
      title: "Change the due day",
      group: "Invoice",
      subject: true,
      icon: icon("clock"),
      enabled: editable,
      run: () => rail.pickDue(),
    },
    {
      id: "invoice.client",
      title: "Change the client",
      group: "Invoice",
      subject: true,
      icon: icon("client"),
      enabled: editable,
      run: () => rail.pickClient(),
    },
    {
      id: "invoice.properties",
      keys: "mod+.",
      title: "Show properties",
      group: "Invoice",
      run: () => setSheet(true),
    },
  ]);
  return (
    <>
      <PageHeader
        thread={
          <FinanceThread
            page="invoices"
            tail={[
              {
                label: draft ? "Draft" : invoiceKey(page.number),
                icon: icon("invoice"),
                current: true,
              },
            ]}
          />
        }
        actions={<InvoiceButtons invoice={invoice} actions={actions} />}
      />
      <div
        className="@container flex h-full min-h-0"
        onContextMenu={contextMenu(() => invoiceMenu(invoice, actions))}
      >
        <div className="min-w-0 flex-1 overflow-auto">
          <article className="mx-auto flex max-w-[720px] flex-col gap-6 px-8 pt-8 pb-32 max-md:px-4 max-md:pt-4">
            <header>
              <p className="m-0 mb-1 text-sm text-muted">
                <HrefLink
                  href={hrefFor(router, "client", { id: page.company.id }) ?? "/clients"}
                  className="text-muted no-underline hover:text-ink"
                >
                  {page.company.name}
                </HrefLink>
                {page.project && (
                  <>
                    {" · "}
                    <HrefLink
                      href={`/projects/${page.project.id}`}
                      className="text-muted no-underline hover:text-ink"
                    >
                      {page.project.name}
                    </HrefLink>
                  </>
                )}
              </p>
              <h1 className="m-0 text-[26px] leading-tight font-semibold tracking-[-0.02em]">
                {draft ? `Draft for ${page.company.name}` : `${invoiceKey(page.number)}`}{" "}
                <span
                  className={`text-base font-normal ${page.overdue ? "text-bad" : "text-muted"}`}
                >
                  {stateWord(page)}
                </span>
              </h1>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-8 gap-y-2">
                <Figure
                  label={draft ? "Total" : "Total due"}
                  value={amount(page.totalMinor, page.currency)}
                />
                {!draft && page.state !== "void" && (
                  <>
                    <Figure label="Paid" value={amount(page.paidMinor, page.currency)} />
                    <Figure
                      label="Still owed"
                      value={amount(page.dueMinor, page.currency)}
                      tone={page.overdue ? "bad" : undefined}
                    />
                  </>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 @[920px]:hidden">
                <Button size="md" onClick={() => setSheet(true)} keys="mod+.">
                  Properties
                </Button>
              </div>
            </header>
            {editable ? (
              <DraftEditor key={JSON.stringify([lineInput(page), page.notes])} page={page} />
            ) : (
              <InvoicePanel page={page} />
            )}
            {draft && (
              <p className="m-0 text-sm text-muted">
                Sending gives it the next number, posts it to the ledger and shows it in{" "}
                {page.company.name}’s portal.
              </p>
            )}
            <InvoiceHistory page={page} />
            {page.entries.length > 0 && <Posted page={page} />}
          </article>
        </div>
        <div className="hidden @[920px]:flex">{rail.node}</div>
      </div>
      {sheet && (
        <Sheet label={`Properties of ${invoiceKey(page.number)}`} onClose={() => setSheet(false)}>
          <div className="max-h-[70vh] overflow-auto px-3 pb-4 [&_.bw-rail]:m-0 [&_.bw-rail]:w-full [&_.bw-rail]:bg-transparent [&_.bw-rail]:shadow-none">
            {rail.node}
          </div>
        </Sheet>
      )}
      {rail.dialog}
      {actions.dialog}
    </>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div>
      <div
        className={`font-mono text-[22px] leading-tight font-medium tracking-[-0.02em] tabular-nums ${tone === "bad" ? "text-bad" : ""}`}
      >
        {value}
      </div>
      <div className="text-xs text-muted">{label}</div>
    </div>
  );
}

/** The rail: state, where it goes, its dates and money; pickers for a draft. */
function anchor(ref: React.RefObject<HTMLDivElement | null>) {
  return ref.current?.querySelector("button") ?? ref.current ?? document.body;
}

const dealLabel = (deal: NonNullable<InvoicePage["deal"]>) =>
  `${dealKey(deal.number)} · ${deal.title}`;

function useRail(page: InvoicePage, editable: boolean) {
  const change = useDraftChange(page);
  const { base } = useBooks();
  const companies = useQuery({ ...orpc.company.list.queryOptions(), enabled: editable });
  const projects = useQuery({ ...orpc.project.list.queryOptions(), enabled: editable });
  const deals = useQuery({
    ...orpc.invoice.dealOptions.queryOptions({ input: { companyId: page.company.id } }),
    enabled: editable,
  });
  const programmes = useProgrammes(editable && !page.project ? page.company.id : null);
  const [dialog, setDialog] = useState<React.ReactNode>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const clientRef = useRef<HTMLDivElement>(null);
  const dueRef = useRef<HTMLDivElement>(null);
  const noDeal = page.project ? "Use project deal if available" : "No deal";

  const pickClient = (at: Element = anchor(clientRef)) => {
    if (billingBusy) {
      return;
    }
    openPicker({
      anchor: at,
      title: "Bill to",
      options: (companies.data ?? []).map((one) => ({ value: one.id, label: one.name })),
      value: page.company.id,
      onSelect: (companyId) => {
        const name = companies.data?.find((one) => one.id === companyId)?.name ?? "";
        if (companyId !== page.company.id) {
          setBillingBusy(true);
          change(
            { companyId, projectId: null, programmeId: null },
            `Billed to ${name}`,
            {
              companyId: page.company.id,
              projectId: page.project?.id ?? null,
              programmeId: page.programmeId,
              dealId: page.deal?.id,
            },
            (one) => ({
              ...one,
              company: { ...one.company, id: companyId, name },
              project: null,
              programme: null,
              programmeId: null,
              deal: null,
            }),
            () => setBillingBusy(false),
          );
        }
      },
    });
  };
  const pickDeal = (at: Element) =>
    openPicker({
      anchor: at,
      title: "Billed deal",
      options: [
        { value: "none", label: noDeal },
        ...(deals.data?.deals ?? []).map((deal) => ({
          value: deal.id,
          label: dealLabel(deal),
        })),
      ],
      value: page.deal?.id ?? "none",
      onSelect: (value) => {
        const deal = deals.data?.deals.find((one) => one.id === value) ?? null;
        if ((deal?.id ?? null) === (page.deal?.id ?? null)) {
          return;
        }
        setBillingBusy(true);
        change(
          { dealId: deal?.id ?? null },
          deal ? `Billed deal set to ${dealLabel(deal)}` : "Billed deal cleared",
          { dealId: page.deal?.id ?? null },
          (one) => ({ ...one, deal }),
          () => setBillingBusy(false),
        );
      },
    });
  const pickProject = (at: Element) =>
    openPicker({
      anchor: at,
      title: "Project",
      options: [
        { value: "none", label: "No project" },
        ...(projects.data ?? [])
          .filter((one) => one.company?.id === page.company.id)
          .map((one) => ({ value: one.id, label: one.name })),
      ],
      value: page.project?.id ?? "none",
      onSelect: (value) => {
        const project = projects.data?.find((one) => one.id === value);
        change(
          { projectId: project?.id ?? null, programmeId: null },
          project ? `For ${project.name}` : "No project",
          { projectId: page.project?.id ?? null, programmeId: page.programmeId },
          (one) => ({
            ...one,
            project: project ? { id: project.id, name: project.name } : null,
            programme: project?.programme ?? null,
            programmeId: null,
          }),
        );
      },
    });
  const pickProgramme = (at: Element) =>
    openPicker({
      anchor: at,
      title: "Programme",
      options: [
        { value: "none", label: "No programme" },
        ...(programmes.data?.programmes ?? []).map((one) => ({ value: one.id, label: one.name })),
      ],
      value: page.programme?.id ?? "none",
      onSelect: (value) => {
        const programme = programmes.data?.programmes.find((one) => one.id === value) ?? null;
        change(
          { programmeId: programme?.id ?? null },
          programme ? `Programme set to ${programme.name}` : "Programme cleared",
          { programmeId: page.programmeId },
          (one) => ({ ...one, programme, programmeId: programme?.id ?? null }),
        );
      },
    });
  const pickCurrency = (at: Element) =>
    openPicker({
      anchor: at,
      title: "Currency",
      options: [...new Set([page.currency, base, ...CURRENCIES])].map((one) => ({
        value: one,
        label: one,
      })),
      value: page.currency,
      onSelect: (currency) =>
        currency !== page.currency &&
        change({ currency }, `In ${currency}`, { currency: page.currency }),
    });
  const askDay = (which: "issuedOn" | "dueOn") =>
    setDialog(
      <DayDialog
        title={which === "dueOn" ? "Due on" : "Issued on"}
        value={page[which] ?? todayIso()}
        onClose={() => setDialog(null)}
        onPick={(day) => {
          setDialog(null);
          change({ [which]: day }, `${which === "dueOn" ? "Due" : "Issued"} ${shortDay(day)}`, {
            [which]: page[which],
          });
        }}
      />,
    );
  const pickDue = (at: Element = anchor(dueRef)) => {
    const from = page.issuedOn ?? todayIso();
    openPicker({
      anchor: at,
      title: "Due",
      options: [
        ...[7, 14, 30, 45, 60].map((days) => ({
          value: String(days),
          label: `${days} days after issue`,
          hint: shortDay(addDays(days, from)),
        })),
        { value: "none", label: "14 days after sending", hint: "the default" },
        { value: "custom", label: "Another day…" },
      ],
      value: null,
      onSelect: (value) => {
        if (value === "custom") {
          askDay("dueOn");
          return;
        }
        const dueOn = value === "none" ? null : addDays(Number(value), from);
        change({ dueOn }, dueOn ? `Due ${shortDay(dueOn)}` : "Due 14 days after sending", {
          dueOn: page.dueOn,
        });
      },
    });
  };

  const node = (
    <Rail label="Invoice">
      <RailLabel>State</RailLabel>
      <PropRow label="State">
        {STATE_WORDS[page.state]}
        {page.overdue ? ", late" : ""}
      </PropRow>
      <RailLabel>Bill to</RailLabel>
      <div ref={clientRef}>
        <PropRow
          label="Client"
          onPick={editable && !billingBusy ? (at) => pickClient(at) : undefined}
        >
          {page.company.name}
        </PropRow>
      </div>
      {(editable || page.deal) && (
        <PropRow
          label="Billed deal"
          empty={editable && deals.isPending ? "Loading deals…" : noDeal}
          onPick={editable && !billingBusy && !deals.isPending ? pickDeal : undefined}
        >
          {page.deal ? dealLabel(page.deal) : undefined}
        </PropRow>
      )}
      {editable && deals.isError && (
        <p className="m-0 text-xs text-bad">{messageOf(deals.error, "Couldn't load deals.")}</p>
      )}
      <PropRow label="Project" empty="None" onPick={editable ? pickProject : undefined}>
        {page.project?.name}
      </PropRow>
      {(page.programme ||
        (editable && !page.project && (programmes.data?.programmes.length ?? 0) > 0)) && (
        <PropRow
          label="Programme"
          empty="None"
          onPick={editable && !page.project ? pickProgramme : undefined}
        >
          {page.programme?.name}
        </PropRow>
      )}
      <RailLabel>Dates</RailLabel>
      <PropRow
        label="Issued"
        empty={page.state === "draft" ? "On sending" : "None"}
        onPick={editable ? () => askDay("issuedOn") : undefined}
      >
        {page.issuedOn && shortDay(page.issuedOn)}
      </PropRow>
      <div ref={dueRef}>
        <PropRow
          label="Due"
          keys={editable ? "d" : undefined}
          empty="14 days after sending"
          onPick={editable ? (at) => pickDue(at) : undefined}
        >
          {page.dueOn && (
            <span className={page.overdue ? "text-bad" : ""}>{shortDay(page.dueOn)}</span>
          )}
        </PropRow>
      </div>
      <RailLabel>Money</RailLabel>
      <PropRow label="Currency" onPick={editable ? pickCurrency : undefined}>
        {page.currency}
      </PropRow>
      <MoneyRows page={page} />
      {(page.advance || editable) && (
        <PropRow
          label="Advance"
          onPick={
            editable
              ? () =>
                  change(
                    { advance: !page.advance },
                    page.advance ? "Not an advance" : "Marked as paid ahead of the work",
                    { advance: page.advance },
                  )
              : undefined
          }
        >
          {page.advance ? (page.recognisedAt ? "Yes, recognised" : "Yes") : "No"}
        </PropRow>
      )}
      <RailFoot>
        Drafted by <b>{page.createdBy.name}</b>
        {page.voidReason && (
          <>
            <br />
            Voided: {page.voidReason}
          </>
        )}
      </RailFoot>
    </Rail>
  );
  return { node, dialog, billingBusy, pickDue: () => pickDue(), pickClient: () => pickClient() };
}

function DayDialog({
  title,
  value,
  onClose,
  onPick,
}: {
  title: string;
  value: string;
  onClose: () => void;
  onPick: (day: string) => void;
}) {
  const [day, setDay] = useState(value);
  return (
    <FormDialog
      title={title}
      submit="Set"
      onClose={onClose}
      onSubmit={() => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          return "Choose a day.";
        }
        onPick(day);
        return null;
      }}
    >
      <TextField label="Day" type="date" value={day} onChange={setDay} required />
    </FormDialog>
  );
}

interface LineDraft {
  key: string;
  description: string;
  quantity: string;
  price: string;
}

const draftsOf = (page: InvoicePage): Array<LineDraft> =>
  page.lines.map((line) => ({
    key: line.id,
    description: line.description,
    quantity: String(line.quantity),
    price: toMajorText(line.unitPriceMinor, page.currency),
  }));

const lineInput = (page: InvoicePage) =>
  page.lines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    unitPriceMinor: line.unitPriceMinor,
  }));

/** A draft's lines, edited in place: each saves when the field is left, with Undo. */
function DraftEditor({ page }: { page: InvoicePage }) {
  const change = useDraftChange(page);
  const [lines, setLines] = useState<Array<LineDraft>>(() => draftsOf(page));
  const [notes, setNotes] = useState(page.notes);
  const [error, setError] = useState<string | null>(null);
  const c = page.currency;
  const read = (list: ReadonlyArray<LineDraft>) => {
    const out: Array<{ description: string; quantity: number; unitPriceMinor: number }> = [];
    for (const line of list) {
      if (!line.description.trim() && !line.price.trim()) {
        continue;
      }
      const quantity = Number(line.quantity.replaceAll(",", "."));
      const unitPriceMinor = toMinor(line.price || "0", c);
      if (!line.description.trim()) {
        return "Give every line a description.";
      }
      if (
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        Math.round(quantity * 100) !== quantity * 100
      ) {
        return "Write quantities as numbers above zero, such as 1 or 1.5.";
      }
      if (unitPriceMinor === null) {
        return "Write prices as numbers, such as 1200 or 1,200.50.";
      }
      out.push({ description: line.description.trim(), quantity, unitPriceMinor });
    }
    return out;
  };
  const save = (list: ReadonlyArray<LineDraft>, words = "Lines saved") => {
    const next = read(list);
    if (typeof next === "string") {
      setError(next);
      return;
    }
    setError(null);
    const before = lineInput(page);
    if (JSON.stringify(before) === JSON.stringify(next)) {
      return;
    }
    change({ lines: next }, words, { lines: before }, (one) => {
      const made = next.map((line, index) => ({
        id: list[index]?.key ?? String(index),
        ...line,
        amountMinor: Math.round((Math.round(line.quantity * 100) * line.unitPriceMinor) / 100),
      }));
      return {
        ...one,
        lines: made,
        totalMinor: made.reduce((sum, line) => sum + line.amountMinor, 0),
      };
    });
  };
  const set = (key: string, patch: Partial<LineDraft>) =>
    setLines((now) => now.map((one) => (one.key === key ? { ...one, ...patch } : one)));
  const lineAmount = (line: LineDraft) => {
    const quantity = Number(line.quantity.replaceAll(",", "."));
    const price = toMinor(line.price || "0", c);
    return Number.isFinite(quantity) && price !== null
      ? Math.round((Math.round(quantity * 100) * price) / 100)
      : 0;
  };
  const total = lines.reduce((sum, line) => sum + lineAmount(line), 0);
  const cell = "bw-input h-9";
  return (
    <div
      className="bw-invoice flex flex-col gap-2"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          save(lines);
        }
      }}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_72px_120px_110px_32px] gap-2 px-0.5 text-xs text-faint max-sm:hidden">
        <span>Description</span>
        <span>Qty</span>
        <span>Unit price ({c})</span>
        <span className="text-right">Amount</span>
        <span />
      </div>
      {lines.map((line, index) => (
        <div
          key={line.key}
          className="grid grid-cols-[minmax(0,1fr)_72px_120px_110px_32px] items-center gap-2 max-sm:grid-cols-[minmax(0,1fr)_60px_90px_28px]"
        >
          <input
            className={cell}
            aria-label={`Line ${index + 1}: description`}
            value={line.description}
            maxLength={500}
            placeholder="Retainer, December: website care"
            onChange={(event) => set(line.key, { description: event.target.value })}
            onKeyDown={(event) => event.key === "Enter" && save(lines)}
          />
          <input
            className={cell}
            inputMode="decimal"
            aria-label={`Line ${index + 1}: quantity`}
            value={line.quantity}
            onChange={(event) => set(line.key, { quantity: event.target.value })}
            onKeyDown={(event) => event.key === "Enter" && save(lines)}
          />
          <input
            className={cell}
            inputMode="decimal"
            aria-label={`Line ${index + 1}: unit price in ${c}`}
            value={line.price}
            placeholder="0"
            onChange={(event) => set(line.key, { price: event.target.value })}
            onKeyDown={(event) => event.key === "Enter" && save(lines)}
          />
          <span className="text-right font-mono text-[13.5px] tabular-nums max-sm:hidden">
            {amount(lineAmount(line), c)}
          </span>
          <Button
            tone="quiet"
            icon="x"
            aria-label={`Remove line ${index + 1}`}
            onClick={() => {
              const next = lines.filter((one) => one.key !== line.key);
              setLines(next);
              save(next, `Removed “${line.description || "a line"}”`);
            }}
          />
        </div>
      ))}
      <div className="flex items-center gap-3 pt-1">
        <Button
          tone="quiet"
          icon="plus"
          onClick={() => {
            const key = crypto.randomUUID();
            setLines((now) => [...now, { key, description: "", quantity: "1", price: "" }]);
            requestAnimationFrame(() =>
              document
                .querySelector<HTMLInputElement>(
                  `[aria-label="Line ${lines.length + 1}: description"]`,
                )
                ?.focus(),
            );
          }}
        >
          Add a line
        </Button>
        <span className="flex-1" />
        <span className="text-sm text-muted">Total</span>
        <span className="font-mono text-[15px] font-semibold tabular-nums">{amount(total, c)}</span>
      </div>
      {error && (
        <p role="alert" className="m-0 text-sm text-bad">
          {error}
        </p>
      )}
      <label className="mt-2 flex flex-col gap-1.5 text-sm text-muted">
        Notes for the client
        <textarea
          className="bw-input"
          value={notes}
          maxLength={5000}
          placeholder="Payment details, a thank you, the purchase order number"
          onChange={(event) => setNotes(event.target.value)}
          onBlur={() =>
            notes !== page.notes && change({ notes }, "Notes saved", { notes: page.notes })
          }
        />
      </label>
    </div>
  );
}

/** What it posted to the ledger: each entry and its lines, debits first. */
function Posted({ page }: { page: InvoicePage }) {
  return (
    <section aria-label="In the ledger">
      <h4 className="m-0 mb-2 text-xs font-medium tracking-[0.04em] text-faint uppercase">
        In the ledger
      </h4>
      <div className="flex flex-col gap-3">
        {page.entries.map((entry) => (
          <div key={entry.id} className="text-[13px]">
            <div className="flex gap-3">
              <span className="w-14 flex-none text-muted">{shortDay(entry.postedOn)}</span>
              <span className="min-w-0 flex-1 truncate">{entry.memo}</span>
            </div>
            {entry.lines.map((line, index) => (
              <div key={index} className="flex gap-3 text-muted">
                <span className="w-14 flex-none" />
                <span
                  className={`min-w-0 flex-1 truncate ${line.amountMinor < 0 ? "pl-6" : "pl-3"}`}
                >
                  {line.account}
                </span>
                <span className="w-28 text-right font-mono tabular-nums text-ink">
                  {line.amountMinor > 0
                    ? amount(line.amountMinor, line.currency, { plain: true })
                    : ""}
                </span>
                <span className="w-28 text-right font-mono tabular-nums text-ink">
                  {line.amountMinor < 0
                    ? amount(-line.amountMinor, line.currency, { plain: true })
                    : ""}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
