// Expenses and bills (docs/ux/README.md section 9; G E): what the agency spends, as dense lists.
// Expenses are claims grouped by where they stand: A approves, D declines, P pays one back; no one
// approves their own. Bills are vendor bills, overdue first, P pays one. Subscriptions are the costs
// that come back, with what each costs a month. Space peeks any row.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import {
  accountOptions,
  accountChoice,
  AccountPath,
  amount,
  ChoiceField,
  CURRENCIES,
  FinanceThread,
  FormDialog,
  fullDay,
  icon,
  messageOf,
  shortDay,
  sums,
  TableSkeleton,
  TextField,
  todayIso,
  toMinor,
  useBooks,
  useMay,
} from "#/components/finance/common.tsx";
import { useKeys, useListNav } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { Capsules } from "#/ui/capsules.tsx";
import { EmptyState } from "#/ui/content.tsx";
import { GroupHeader, List, PropRow, Row } from "#/ui/list.tsx";
import { contextMenu } from "#/ui/menu.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Dock, PageHeader, Peek } from "#/ui/pane.tsx";
import { toast } from "#/ui/toast.tsx";

const VIEWS = ["expenses", "bills", "subscriptions"] as const;
type View = (typeof VIEWS)[number];
const VIEW_WORDS: Record<View, string> = {
  expenses: "Expenses",
  bills: "Bills",
  subscriptions: "Subscriptions",
};

export const Route = createFileRoute("/_app/finance/spending")({
  staticData: { pane: "bare" },
  validateSearch: z.object({ view: z.enum(VIEWS).optional() }),
  head: () => ({ meta: [{ title: "Expenses and bills · Basewyse" }] }),
  component: SpendingPage,
});

type Expense = Awaited<ReturnType<typeof client.expense.list>>[number];
type Bill = Awaited<ReturnType<typeof client.bill.list>>[number];
type Subscription = Awaited<ReturnType<typeof client.subscription.list>>[number];
type Account = Awaited<ReturnType<typeof client.ledger.accounts.list>>[number];

const refreshSpending = (queryClient: ReturnType<typeof useQueryClient>) =>
  Promise.all(
    [
      orpc.expense.key(),
      orpc.bill.key(),
      orpc.subscription.key(),
      orpc.ledger.key(),
      orpc.report.key(),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );

function SpendingPage() {
  const navigate = useNavigate({ from: "/finance/spending" });
  const search = Route.useSearch();
  const view: View = search.view ?? "expenses";
  const { may, mayAny } = useMay();
  const seesBills = mayAny(["vendor_bill.manage", "expense.view.all", "ledger.view"]);
  const views = VIEWS.filter((one) => one === "expenses" || seesBills);
  const [dialog, setDialog] = useState<ReactNode>(null);
  const close = () => setDialog(null);
  const setView = (next: View) =>
    void navigate({ search: { view: next === "expenses" ? undefined : next } });

  const create =
    view === "expenses"
      ? may("expense.submit.own")
        ? {
            label: "Claim an expense",
            run: () => setDialog(<ClaimDialog onClose={close} />),
          }
        : null
      : may("vendor_bill.manage")
        ? view === "bills"
          ? { label: "Record a bill", run: () => setDialog(<BillDialog onClose={close} />) }
          : {
              label: "Add a subscription",
              run: () => setDialog(<SubscriptionDialog onClose={close} />),
            }
        : null;

  useKeys([
    ...views.map((one, index) => ({
      id: `spending.${one}`,
      keys: `alt+${index + 1}`,
      title: `Spending: ${VIEW_WORDS[one]}`,
      group: "View",
      run: () => setView(one),
    })),
    {
      id: "spending.new",
      keys: "c",
      title: create?.label ?? "New",
      group: "Create",
      icon: icon("plus"),
      enabled: Boolean(create),
      run: () => create?.run(),
    },
  ]);

  return (
    <>
      <PageHeader
        thread={<FinanceThread page="expenses" />}
        views={
          views.length > 1 && (
            <Capsules
              label="Spending"
              value={view}
              onChange={setView}
              items={views.map((one) => ({ value: one, label: VIEW_WORDS[one] }))}
            />
          )
        }
        actions={
          create && (
            <Button tone="primary" icon="plus" keys="c" onClick={create.run}>
              {create.label}
            </Button>
          )
        }
      />
      <div className="h-full overflow-auto">
        {view === "bills" && seesBills ? (
          <Bills setDialog={setDialog} />
        ) : view === "subscriptions" && seesBills ? (
          <Subscriptions setDialog={setDialog} />
        ) : (
          <Expenses setDialog={setDialog} />
        )}
      </div>
      {dialog}
    </>
  );
}

// ---- Expenses -----------------------------------------------------------------------------------

const EXPENSE_GROUPS: ReadonlyArray<{
  id: string;
  label: string;
  states: Array<Expense["status"]>;
}> = [
  { id: "submitted", label: "To approve", states: ["submitted"] },
  { id: "approved", label: "Approved, to pay back", states: ["approved"] },
  { id: "done", label: "Paid", states: ["reimbursed", "paid"] },
  { id: "rejected", label: "Declined", states: ["rejected"] },
];
const EXPENSE_WORDS: Record<Expense["status"], string> = {
  submitted: "To approve",
  approved: "Approved",
  reimbursed: "Paid back",
  paid: "Paid",
  rejected: "Declined",
};

function Expenses({ setDialog }: { setDialog: (node: ReactNode) => void }) {
  const queryClient = useQueryClient();
  const { may, me } = useMay();
  const mine = me.membership?.id ?? "";
  const expenses = useQuery(orpc.expense.list.queryOptions());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set(["rejected"]));
  const [peekId, setPeekId] = useState<string | null>(null);
  const groups = EXPENSE_GROUPS.flatMap((group) => {
    const rows = (expenses.data ?? []).filter((one) => group.states.includes(one.status));
    return rows.length > 0 ? [{ ...group, rows }] : [];
  });
  const shown = groups.flatMap((group) => (collapsed.has(group.id) ? [] : group.rows));

  const mayApprove = (one: Expense) =>
    may("expense.approve") &&
    one.status === "submitted" &&
    one.submittedBy.id !== mine &&
    one.paidBy?.id !== mine;
  const mayPay = (one: Expense) => may("expense.pay") && one.status === "approved";
  const act = (run: () => Promise<{ id: string }>, words: string) =>
    void run().then(
      async () => {
        await refreshSpending(queryClient);
        toast(words);
      },
      (error: unknown) => toast({ message: messageOf(error, "Couldn’t do that."), tone: "bad" }),
    );
  const approve = (one: Expense) =>
    act(() => client.expense.approve({ id: one.id }), `Approved ${one.vendor}`);
  const reimburse = (one: Expense) =>
    act(() => client.expense.reimburse({ id: one.id }), `Paid ${one.submittedBy.name} back`);
  const decline = (one: Expense) =>
    setDialog(
      <ReasonDialog
        title={`Decline ${one.vendor}`}
        submit="Decline"
        onClose={() => setDialog(null)}
        onReason={async (reason) => {
          await client.expense.reject({ id: one.id, reason });
          await refreshSpending(queryClient);
          toast(`Declined ${one.vendor}`);
        }}
      />,
    );

  const nav = useListNav({
    items: shown,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: "", label: one.vendor, icon: icon("expense") }),
    noun: ["expense", "expenses"],
    selectable: false,
    onOpen: (one) => setPeekId(one.id),
    onPeek: (one) => setPeekId(one?.id ?? null),
    peekId,
  });
  const focused = nav.focused;
  useKeys([
    {
      id: "expense.approve",
      keys: "a",
      title: "Approve this expense",
      group: "Expense",
      subject: true,
      enabled: Boolean(focused && mayApprove(focused)),
      run: () => focused && approve(focused),
    },
    {
      id: "expense.decline",
      keys: "d",
      title: "Decline this expense",
      group: "Expense",
      subject: true,
      enabled: Boolean(focused && mayApprove(focused)),
      run: () => focused && decline(focused),
    },
    {
      id: "expense.reimburse",
      keys: "p",
      title: "Pay this expense back",
      group: "Expense",
      subject: true,
      enabled: Boolean(focused && mayPay(focused)),
      run: () => focused && reimburse(focused),
    },
  ]);
  const menuOf = (one: Expense): Array<MenuEntry> => [
    { id: "peek", label: "Peek", keys: "space", onSelect: () => setPeekId(one.id) },
    ...(mayApprove(one)
      ? [
          {
            id: "approve",
            label: "Approve",
            keys: "a",
            icon: icon("check"),
            onSelect: () => approve(one),
          },
          {
            id: "decline",
            label: "Decline…",
            keys: "d",
            danger: true,
            onSelect: () => decline(one),
          },
        ]
      : []),
    ...(mayPay(one)
      ? [
          {
            id: "pay",
            label: "Pay back",
            keys: "p",
            icon: icon("money"),
            onSelect: () => reimburse(one),
          },
        ]
      : []),
    ...(one.receipt
      ? [
          {
            id: "receipt",
            label: "Open the receipt",
            icon: icon("document"),
            onSelect: () => globalThis.open(`/api/v1/expenses/${one.id}/receipt`, "_blank"),
          },
        ]
      : []),
  ];
  const peek = shown.find((one) => one.id === peekId);

  if (expenses.isPending) {
    return <TableSkeleton rows={10} />;
  }
  if (expenses.isError) {
    return (
      <EmptyState next={<Button onClick={() => void expenses.refetch()}>Try again</Button>}>
        Couldn’t read the expenses. {messageOf(expenses.error, "")}
      </EmptyState>
    );
  }
  return (
    <>
      {groups.length === 0 ? (
        <EmptyState>
          No expenses claimed yet. Claim one with its receipt and it waits here to be approved.
        </EmptyState>
      ) : (
        <List label="Expenses" {...nav.listProps} className="pt-2 pb-28">
          {groups.map((group) => (
            <div key={group.id} role="group" aria-label={group.label}>
              <GroupHeader
                label={group.label}
                count={group.rows.length}
                total={sums(
                  group.rows.map((one) => ({ currency: one.currency, minor: one.totalMinor })),
                )}
                collapsed={collapsed.has(group.id)}
                onToggle={() => setCollapsed((now) => toggled(now, group.id))}
              />
              {!collapsed.has(group.id) &&
                group.rows.map((one) => (
                  <Row
                    key={one.id}
                    {...nav.rowProps(one)}
                    onContextMenu={contextMenu(() => menuOf(one))}
                    itemKey={shortDay(one.spentOn)}
                    title={one.vendor}
                    sub={[one.description, `by ${one.submittedBy.name}`, one.warning ?? ""]
                      .filter(Boolean)
                      .join(" · ")}
                    meta={one.account ? <AccountPath path={one.account.path} /> : one.project?.name}
                    amount={amount(one.totalMinor, one.currency)}
                    dim={one.status === "rejected"}
                  />
                ))}
            </div>
          ))}
        </List>
      )}
      {peek && (
        <Peek
          title="Expense"
          onClose={() => setPeekId(null)}
          actions={
            <>
              {mayApprove(peek) && (
                <>
                  <Button size="md" keys="a" onClick={() => approve(peek)}>
                    Approve
                  </Button>
                  <Button size="md" keys="d" onClick={() => decline(peek)}>
                    Decline
                  </Button>
                </>
              )}
              {mayPay(peek) && (
                <Button size="md" keys="p" onClick={() => reimburse(peek)}>
                  Pay back
                </Button>
              )}
            </>
          }
        >
          <div className="px-5 pb-6">
            <div className="text-[19px] font-semibold">{peek.vendor}</div>
            <div className="mt-1 mb-4 font-mono text-[22px] tabular-nums">
              {amount(peek.totalMinor, peek.currency)}
            </div>
            <PropRow label="State">{EXPENSE_WORDS[peek.status]}</PropRow>
            <PropRow label="Spent">{fullDay(peek.spentOn)}</PropRow>
            <PropRow label="Claimed by">{peek.submittedBy.name}</PropRow>
            <PropRow label="Paid by" empty="The company">
              {peek.paidBy?.name ?? (peek.paidFrom && <AccountPath path={peek.paidFrom.path} />)}
            </PropRow>
            <PropRow label="Account" empty="Not booked yet">
              {peek.account && <AccountPath path={peek.account.path} />}
            </PropRow>
            <PropRow label="Project">{peek.project?.name}</PropRow>
            {peek.approvedBy && <PropRow label="Approved by">{peek.approvedBy}</PropRow>}
            {peek.rejectedReason && (
              <PropRow label="Declined because">{peek.rejectedReason}</PropRow>
            )}
            <PropRow label="Receipt">
              {peek.receipt && (
                <a
                  href={`/api/v1/expenses/${peek.id}/receipt`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-ink"
                >
                  {peek.receipt.name}
                </a>
              )}
            </PropRow>
            {peek.description && <p className="m-0 mt-3 text-sm text-muted">{peek.description}</p>}
            {peek.warning && <p className="m-0 mt-3 text-sm text-bad">{peek.warning}</p>}
          </div>
        </Peek>
      )}
      <Dock
        items={[
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "a", label: "approve", ids: ["expense.approve"] },
          { keys: "p", label: "pay back", ids: ["expense.reimburse"] },
          { keys: "mod+k", label: "everything", ids: [] },
        ]}
      />
    </>
  );
}

function toggled(set: ReadonlySet<string>, id: string) {
  const next = new Set(set);
  if (!next.delete(id)) {
    next.add(id);
  }
  return next;
}

// ---- Bills --------------------------------------------------------------------------------------

function Bills({ setDialog }: { setDialog: (node: ReactNode) => void }) {
  const queryClient = useQueryClient();
  const { may } = useMay();
  const bills = useQuery(orpc.bill.list.queryOptions());
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set(["paid"]));
  const [peekId, setPeekId] = useState<string | null>(null);
  const all = bills.data ?? [];
  const groups = [
    {
      id: "overdue",
      label: "Overdue",
      rows: all.filter((one) => one.status === "open" && one.overdue),
    },
    {
      id: "open",
      label: "To pay",
      rows: all.filter((one) => one.status === "open" && !one.overdue),
    },
    { id: "paid", label: "Paid", rows: all.filter((one) => one.status === "paid") },
  ].filter((group) => group.rows.length > 0);
  const shown = groups.flatMap((group) => (collapsed.has(group.id) ? [] : group.rows));
  const mayPay = (one: Bill) => may("vendor_bill.manage") && one.status === "open";
  const pay = (one: Bill) =>
    void client.bill.pay({ id: one.id }).then(
      async () => {
        await refreshSpending(queryClient);
        toast(`Paid ${one.vendor}${one.number ? ` ${one.number}` : ""}`);
      },
      (error: unknown) => toast({ message: messageOf(error, "Couldn’t pay it."), tone: "bad" }),
    );
  const nav = useListNav({
    items: shown,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: one.number, label: one.vendor, icon: icon("expense") }),
    noun: ["bill", "bills"],
    selectable: false,
    onOpen: (one) => setPeekId(one.id),
    onPeek: (one) => setPeekId(one?.id ?? null),
    peekId,
  });
  useKeys([
    {
      id: "bill.pay",
      keys: "p",
      title: "Pay this bill",
      group: "Bill",
      subject: true,
      enabled: Boolean(nav.focused && mayPay(nav.focused)),
      run: () => nav.focused && pay(nav.focused),
    },
  ]);
  const peek = shown.find((one) => one.id === peekId);

  if (bills.isPending) {
    return <TableSkeleton rows={8} />;
  }
  if (bills.isError) {
    return (
      <EmptyState next={<Button onClick={() => void bills.refetch()}>Try again</Button>}>
        Couldn’t read the bills. {messageOf(bills.error, "")}
      </EmptyState>
    );
  }
  return (
    <>
      {groups.length === 0 ? (
        <EmptyState
          next={
            may("vendor_bill.manage") ? (
              <Button
                keys="c"
                onClick={() => setDialog(<BillDialog onClose={() => setDialog(null)} />)}
              >
                Record a bill
              </Button>
            ) : undefined
          }
        >
          No bills recorded.
        </EmptyState>
      ) : (
        <List label="Bills" {...nav.listProps} className="pt-2 pb-28">
          {groups.map((group) => (
            <div key={group.id} role="group" aria-label={group.label}>
              <GroupHeader
                label={group.label}
                count={group.rows.length}
                total={sums(
                  group.rows.map((one) => ({ currency: one.currency, minor: one.totalMinor })),
                )}
                collapsed={collapsed.has(group.id)}
                onToggle={() => setCollapsed((now) => toggled(now, group.id))}
              />
              {!collapsed.has(group.id) &&
                group.rows.map((one) => (
                  <Row
                    key={one.id}
                    {...nav.rowProps(one)}
                    onContextMenu={contextMenu(() => [
                      {
                        id: "peek",
                        label: "Peek",
                        keys: "space",
                        onSelect: () => setPeekId(one.id),
                      },
                      ...(mayPay(one)
                        ? [
                            {
                              id: "pay",
                              label: "Pay",
                              keys: "p",
                              icon: icon("money"),
                              onSelect: () => pay(one),
                            },
                          ]
                        : []),
                    ])}
                    itemKey={one.number}
                    title={one.vendor}
                    sub={one.description}
                    meta={one.account.split(":").slice(1).join(" › ")}
                    due={
                      one.status === "paid"
                        ? { label: one.paidOn ? shortDay(one.paidOn) : "Paid", tone: "plain" }
                        : { label: shortDay(one.dueOn), tone: one.overdue ? "late" : "plain" }
                    }
                    amount={amount(one.totalMinor, one.currency)}
                    dim={one.status === "paid"}
                  />
                ))}
            </div>
          ))}
        </List>
      )}
      {peek && (
        <Peek
          itemKey={peek.number || undefined}
          title="Bill"
          onClose={() => setPeekId(null)}
          actions={
            mayPay(peek) && (
              <Button size="md" keys="p" onClick={() => pay(peek)}>
                Pay
              </Button>
            )
          }
        >
          <div className="px-5 pb-6">
            <div className="text-[19px] font-semibold">{peek.vendor}</div>
            <div className="mt-1 mb-4 font-mono text-[22px] tabular-nums">
              {amount(peek.totalMinor, peek.currency)}
            </div>
            <PropRow label="Issued">{fullDay(peek.issuedOn)}</PropRow>
            <PropRow label="Due">
              <span className={peek.overdue ? "text-bad" : ""}>{fullDay(peek.dueOn)}</span>
            </PropRow>
            <PropRow label="Paid" empty="Not yet">
              {peek.paidOn && fullDay(peek.paidOn)}
            </PropRow>
            <PropRow label="Account">{peek.account}</PropRow>
            <PropRow label="Withheld" empty="Nothing">
              {peek.withheldMinor > 0 && amount(peek.withheldMinor, peek.currency)}
            </PropRow>
            <PropRow label="Receipt" empty="None">
              {peek.hasReceipt ? "Kept" : ""}
            </PropRow>
            {peek.description && <p className="m-0 mt-3 text-sm text-muted">{peek.description}</p>}
          </div>
        </Peek>
      )}
      <Dock
        items={[
          { keys: "space", label: "peek", ids: ["list.peek"] },
          { keys: "p", label: "pay", ids: ["bill.pay"] },
          { keys: "mod+k", label: "everything", ids: [] },
        ]}
      />
    </>
  );
}

// ---- Subscriptions ------------------------------------------------------------------------------

function Subscriptions({ setDialog }: { setDialog: (node: ReactNode) => void }) {
  const queryClient = useQueryClient();
  const { may } = useMay();
  const subscriptions = useQuery(orpc.subscription.list.queryOptions());
  const rows = subscriptions.data ?? [];
  const nav = useListNav({
    items: rows,
    getId: (one) => one.id,
    subjectOf: (one) => ({ key: "", label: one.vendor, icon: icon("expense") }),
    noun: ["subscription", "subscriptions"],
    selectable: false,
  });
  const remove = (one: Subscription) =>
    setDialog(
      <FormDialog
        title={`Remove ${one.vendor}`}
        sub="It stops being counted as a cost that comes back. Nothing posted changes."
        submit="Remove"
        tone="danger"
        onClose={() => setDialog(null)}
        onSubmit={async () => {
          try {
            await client.subscription.remove({ id: one.id });
            await refreshSpending(queryClient);
            toast(`Removed ${one.vendor}`);
            setDialog(null);
            return null;
          } catch (error) {
            return messageOf(error, "Couldn’t remove it.");
          }
        }}
      >
        <span />
      </FormDialog>,
    );
  useKeys([
    {
      id: "subscription.remove",
      keys: "shift+backspace",
      title: "Remove this subscription",
      group: "Subscription",
      subject: true,
      enabled: Boolean(nav.focused && may("vendor_bill.manage")),
      run: () => nav.focused && remove(nav.focused),
    },
  ]);

  if (subscriptions.isPending) {
    return <TableSkeleton rows={6} />;
  }
  if (subscriptions.isError) {
    return (
      <EmptyState next={<Button onClick={() => void subscriptions.refetch()}>Try again</Button>}>
        Couldn’t read the subscriptions. {messageOf(subscriptions.error, "")}
      </EmptyState>
    );
  }
  const active = rows.filter((one) => one.active);
  return rows.length === 0 ? (
    <EmptyState>
      No subscriptions kept yet. Add the tools and services billed every month.
    </EmptyState>
  ) : (
    <>
      <p className="m-0 px-[22px] pt-4 pb-1 text-sm text-muted">
        {sums(active.map((one) => ({ currency: one.currency, minor: one.monthlyMinor })))} a month
        across {active.length} active
      </p>
      <List label="Subscriptions" {...nav.listProps} className="pb-28">
        {rows.map((one) => (
          <Row
            key={one.id}
            {...nav.rowProps(one)}
            onContextMenu={contextMenu(() =>
              may("vendor_bill.manage")
                ? [
                    {
                      id: "remove",
                      label: "Remove…",
                      keys: "shift+backspace",
                      danger: true,
                      onSelect: () => remove(one),
                    },
                  ]
                : [],
            )}
            itemKey=""
            title={one.vendor}
            sub={[one.description, one.cadence, one.paidBy ? `on ${one.paidBy}’s card` : ""]
              .filter(Boolean)
              .join(" · ")}
            meta={`${amount(one.monthlyMinor, one.currency)} a month`}
            due={{ label: shortDay(one.nextOn), tone: "plain" }}
            amount={amount(one.amountMinor, one.currency)}
            dim={!one.active}
          />
        ))}
      </List>
    </>
  );
}

// ---- Dialogs -----------------------------------------------------------------------------------

function ReasonDialog({
  title,
  submit,
  onClose,
  onReason,
}: {
  title: string;
  submit: string;
  onClose: () => void;
  onReason: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={title}
      sub="The person who claimed it sees why."
      submit={submit}
      tone="danger"
      onClose={onClose}
      onSubmit={async () => {
        if (!reason.trim()) {
          return "Say why.";
        }
        try {
          await onReason(reason);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t do that.");
        }
      }}
    >
      <TextField label="Why" value={reason} onChange={setReason} autoFocus />
    </FormDialog>
  );
}

function ClaimDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { base } = useBooks();
  const [vendor, setVendor] = useState("");
  const [description, setDescription] = useState("");
  const [spentOn, setSpentOn] = useState(todayIso());
  const [currency, setCurrency] = useState<string>(base);
  const [total, setTotal] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  return (
    <FormDialog
      title="Claim an expense"
      sub="Someone else approves it; then it is paid back."
      submit="Claim"
      onClose={onClose}
      onSubmit={async () => {
        const totalMinor = toMinor(total, currency);
        if (!vendor.trim() || !totalMinor || !receipt) {
          return "Say who was paid, how much, and attach the receipt.";
        }
        try {
          await client.expense.submit({
            vendor,
            description,
            spentOn,
            currency,
            totalMinor,
            receipt,
          });
          await refreshSpending(queryClient);
          toast(`Claimed ${vendor}`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t claim it.");
        }
      }}
    >
      <TextField label="Paid to" value={vendor} onChange={setVendor} autoFocus />
      <TextField label="What for" value={description} onChange={setDescription} />
      <div className="grid grid-cols-[150px_100px_minmax(0,1fr)] gap-3 max-md:grid-cols-1">
        <TextField label="On" type="date" value={spentOn} onChange={setSpentOn} />
        <ChoiceField
          label="Currency"
          value={currency}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
        <TextField label="Amount" inputMode="decimal" value={total} onChange={setTotal} />
      </div>
      <label className="flex flex-col gap-1.5 text-sm text-muted">
        Receipt
        <input
          type="file"
          accept="application/pdf,image/*"
          className="text-sm text-ink"
          onChange={(event) => setReceipt(event.target.files?.[0] ?? null)}
        />
      </label>
    </FormDialog>
  );
}

function useExpenseAccounts() {
  const accounts = useQuery(orpc.ledger.accounts.list.queryOptions());
  return accountOptions(
    (accounts.data ?? []).filter((one: Account) => one.kind === "expense" && !one.archived),
  );
}

function BillDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { base } = useBooks();
  const accounts = useExpenseAccounts();
  const [vendor, setVendor] = useState("");
  const [number, setNumber] = useState("");
  const [issuedOn, setIssuedOn] = useState(todayIso());
  const [dueOn, setDueOn] = useState(todayIso());
  const [currency, setCurrency] = useState<string>(base);
  const [total, setTotal] = useState("");
  const [accountId, setAccountId] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  return (
    <FormDialog
      title="Record a bill"
      sub="A vendor’s bill to pay later. It posts to the ledger now."
      submit="Record bill"
      onClose={onClose}
      onSubmit={async () => {
        const totalMinor = toMinor(total, currency);
        if (!vendor.trim() || !totalMinor || !accountId) {
          return "Say who it is from, how much, and what it is for.";
        }
        try {
          await client.bill.create({
            vendor,
            number,
            issuedOn,
            dueOn,
            currency,
            totalMinor,
            accountId,
            description,
            receipt: receipt ?? undefined,
          });
          await refreshSpending(queryClient);
          toast(`Recorded ${vendor}`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t record it.");
        }
      }}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_140px] gap-3 max-md:grid-cols-1">
        <TextField label="From" value={vendor} onChange={setVendor} autoFocus />
        <TextField label="Their number" value={number} onChange={setNumber} />
      </div>
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <TextField label="Issued" type="date" value={issuedOn} onChange={setIssuedOn} />
        <TextField label="Due" type="date" value={dueOn} onChange={setDueOn} />
      </div>
      <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-3">
        <ChoiceField
          label="Currency"
          value={currency}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
        <TextField label="Amount" inputMode="decimal" value={total} onChange={setTotal} />
      </div>
      <ChoiceField
        label="For"
        value={accountId}
        options={accounts}
        onChange={setAccountId}
        render={accountChoice}
      />
      <TextField label="Notes" value={description} onChange={setDescription} />
      <label className="flex flex-col gap-1.5 text-sm text-muted">
        Receipt, if there is one
        <input
          type="file"
          accept="application/pdf,image/*"
          className="text-sm text-ink"
          onChange={(event) => setReceipt(event.target.files?.[0] ?? null)}
        />
      </label>
    </FormDialog>
  );
}

const CADENCES = ["monthly", "quarterly", "yearly"] as const;

function SubscriptionDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { base } = useBooks();
  const accounts = useExpenseAccounts();
  const [vendor, setVendor] = useState("");
  const [description, setDescription] = useState("");
  const [currency, setCurrency] = useState<string>(base);
  const [total, setTotal] = useState("");
  const [cadence, setCadence] = useState<(typeof CADENCES)[number]>("monthly");
  const [nextOn, setNextOn] = useState(todayIso());
  const [accountId, setAccountId] = useState<string | null>(null);
  return (
    <FormDialog
      title="Add a subscription"
      sub="A cost that comes back. It shows here with what it costs a month."
      submit="Add"
      onClose={onClose}
      onSubmit={async () => {
        const amountMinor = toMinor(total, currency);
        if (!vendor.trim() || !amountMinor) {
          return "Say who bills it and how much.";
        }
        try {
          await client.subscription.save({
            vendor,
            description,
            currency,
            amountMinor,
            cadence,
            nextOn,
            accountId,
          });
          await refreshSpending(queryClient);
          toast(`Added ${vendor}`);
          onClose();
          return null;
        } catch (error) {
          return messageOf(error, "Couldn’t add it.");
        }
      }}
    >
      <TextField label="Who bills it" value={vendor} onChange={setVendor} autoFocus />
      <TextField label="What for" value={description} onChange={setDescription} />
      <div className="grid grid-cols-[100px_minmax(0,1fr)_140px] gap-3 max-md:grid-cols-1">
        <ChoiceField
          label="Currency"
          value={currency}
          options={CURRENCIES.map((one) => ({ value: one, label: one }))}
          onChange={setCurrency}
        />
        <TextField label="Amount" inputMode="decimal" value={total} onChange={setTotal} />
        <ChoiceField
          label="Every"
          value={cadence}
          options={CADENCES.map((one) => ({
            value: one,
            label: one === "monthly" ? "Month" : one === "quarterly" ? "Quarter" : "Year",
          }))}
          onChange={setCadence}
        />
      </div>
      <TextField label="Next billed" type="date" value={nextOn} onChange={setNextOn} />
      <ChoiceField
        label="Booked to"
        value={accountId}
        options={accounts}
        onChange={setAccountId}
        render={accountChoice}
      />
    </FormDialog>
  );
}
