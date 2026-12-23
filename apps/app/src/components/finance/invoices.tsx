// Invoices on every Finance page (docs/ux/README.md section 9, "Receivables and invoices"): what
// can be done to one (remind, record a payment, send, void, write off, copy the portal link,
// print), in three places each (a button, the right-click menu, ⌘K and its key), the dialogs those
// open, and the invoice itself as the peek and the page read it: a light inner glass panel and its
// history.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";

import { age, dueDay, invoiceKey } from "#/lib/format.ts";
import type { KeyBinding } from "#/lib/keys/index.ts";
import { useKeys } from "#/lib/keys/index.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { Button } from "#/ui/button.tsx";
import { PropRow } from "#/ui/list.tsx";
import type { MenuEntry } from "#/ui/menu.tsx";
import { Peek } from "#/ui/pane.tsx";
import { toast } from "#/ui/toast.tsx";

import {
  amount,
  ChoiceField,
  CURRENCIES,
  FormDialog,
  fullDay,
  icon,
  shortDay,
  TextField,
  todayIso,
  toMajorText,
  toMinor,
  useMay,
} from "./common.tsx";

export type InvoiceSummary = Awaited<ReturnType<typeof client.invoice.list>>["invoices"][number];
export type InvoicePage = Awaited<ReturnType<typeof client.invoice.get>>;
export type Aging = Awaited<ReturnType<typeof client.report.aging>>;
export type AgingInvoice = Aging["invoices"][number];

/** What any of the invoice actions needs to know about one invoice. */
export interface InvoiceLike {
  id: string;
  number: number | null;
  state?: InvoiceSummary["state"];
  currency: string;
  dueMinor: number;
  paidMinor: number;
  totalMinor: number;
  company: string;
  delivery?: InvoicePage["delivery"];
  project?: { id: string; name: string } | null;
}

export const fromSummary = (one: InvoiceSummary): InvoiceLike => ({
  ...one,
  company: one.company.name,
});

export const fromAging = (one: AgingInvoice): InvoiceLike => ({
  ...one,
  state: one.paidMinor > 0 ? "partly_paid" : "sent",
});

export const STATE_WORDS: Record<InvoiceSummary["state"], string> = {
  draft: "Draft",
  sent: "Sent",
  partly_paid: "Part paid",
  paid: "Paid",
  void: "Void",
};

/** The state in a word, "Late" before anything else. */
export const stateWord = (one: { state: InvoiceSummary["state"]; overdue: boolean }) =>
  one.overdue ? "Late" : STATE_WORDS[one.state];

const open = (one: InvoiceLike) => one.state === "sent" || one.state === "partly_paid";

const canRetryDelivery = (one: InvoiceLike) =>
  one.state !== "void" && one.delivery?.canRetry && one.delivery.status !== "queued";

/** Every cache money shows in, read again after a change. */
export function refreshMoney(queryClient: QueryClient) {
  for (const queryKey of [
    orpc.invoice.key(),
    orpc.report.key(),
    orpc.money.key(),
    orpc.company.key(),
    orpc.ledger.key(),
    orpc.period.key(),
    orpc.inbox.key(),
  ]) {
    void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
}

/** The address of an invoice in its client's portal, where they see it and how to pay. */
const portalLink = (id: string, workspaceId: string | null) =>
  `${window.location.origin}/portal/invoices/${id}${workspaceId ? `?workspaceId=${workspaceId}` : ""}`;

export const METHOD_WORDS = {
  bank_transfer: "Bank transfer",
  stripe: "Stripe",
  cash: "Cash",
  other: "Other",
} as const;
type Method = keyof typeof METHOD_WORDS;
const METHODS = [
  "bank_transfer",
  "stripe",
  "cash",
  "other",
] as const satisfies ReadonlyArray<Method>;

export const LEG_WORDS = {
  platform_fee: "Platform fee",
  withdrawal_fee: "Withdrawal fee",
  conversion: "Conversion",
  transfer_fee: "Transfer fee",
  withholding: "Tax withheld",
  other_fee: "Other fee",
} as const;
type LegKind = keyof typeof LEG_WORDS;
const LEG_KINDS = [
  "platform_fee",
  "withdrawal_fee",
  "conversion",
  "transfer_fee",
  "withholding",
  "other_fee",
] as const satisfies ReadonlyArray<LegKind>;

// ---- Actions -------------------------------------------------------------------------------------

export interface InvoiceActions {
  mayRemind: boolean;
  mayPay: boolean;
  mayVoid: boolean;
  mayWriteOff: boolean;
  maySend: boolean;
  /** Emails each a reminder of what it still owes. */
  remind: (invoices: ReadonlyArray<InvoiceLike>) => void;
  pay: (invoice: InvoiceLike) => void;
  voidIt: (invoice: InvoiceLike) => void;
  writeOff: (invoice: InvoiceLike) => void;
  send: (invoice: InvoiceLike) => void;
  retryDelivery: (invoice: InvoiceLike) => void;
  copyLink: (invoice: InvoiceLike) => void;
  print: (invoice: InvoiceLike) => void;
  /** The open dialog, if any: render it once on the page. */
  dialog: ReactNode;
}

const label = (list: ReadonlyArray<InvoiceLike>) =>
  list.length === 1 && list[0] ? invoiceKey(list[0].number) : `${list.length} invoices`;

/** Marks invoices reminded in the caches Receivables and the invoice page read, until the server says. */
function patchReminded(queryClient: QueryClient, ids: ReadonlySet<string>, at: Date) {
  const agings = queryClient.getQueriesData<Aging>({ queryKey: orpc.report.aging.key() });
  for (const [key, data] of agings) {
    if (data) {
      queryClient.setQueryData<Aging>(key, {
        ...data,
        invoices: data.invoices.map((one) =>
          ids.has(one.id)
            ? { ...one, remindedCount: one.remindedCount + 1, lastRemindedAt: at }
            : one,
        ),
      });
    }
  }
  return () => {
    for (const [key, data] of agings) {
      queryClient.setQueryData(key, data);
    }
  };
}

export function useInvoiceActions(): InvoiceActions {
  const queryClient = useQueryClient();
  const { may, me } = useMay();
  const [dialog, setDialog] = useState<ReactNode>(null);
  const close = () => setDialog(null);
  const mayRemind = may("invoice.send");
  return {
    mayRemind,
    mayPay: may("payment.record"),
    mayVoid: may("invoice.void"),
    mayWriteOff: may("receivable.writeoff"),
    maySend: may("invoice.send"),
    remind: (invoices) => {
      const owed = invoices.filter((one) => open(one) && one.number !== null);
      if (!mayRemind || owed.length === 0) {
        if (invoices.length > 0) {
          toast({ message: "Only an invoice still owed can be chased.", tone: "bad" });
        }
        return;
      }
      const rollback = patchReminded(queryClient, new Set(owed.map((one) => one.id)), new Date());
      void Promise.allSettled(owed.map((one) => client.invoice.remind({ id: one.id }))).then(
        (results) => {
          const failed = results.flatMap((result, index) =>
            result.status === "rejected"
              ? [{ invoice: owed[index], error: result.reason as unknown }]
              : [],
          );
          const sent = results.flatMap((result) =>
            result.status === "fulfilled" ? [result.value] : [],
          );
          refreshMoney(queryClient);
          if (failed.length > 0) {
            if (sent.length === 0) {
              rollback();
            }
            const first = failed[0];
            toast({
              message:
                failed.length === 1 && first
                  ? `Couldn't remind ${first.invoice?.company ?? "them"} about ${invoiceKey(first.invoice?.number ?? null)}.`
                  : `Couldn't send ${failed.length} of the reminders.`,
              detail:
                first?.error instanceof Error && first.error.message
                  ? first.error.message
                  : undefined,
              tone: "bad",
            });
          }
          if (sent.length > 0) {
            const to = sent.flatMap((one) => one.sentTo);
            toast({
              message:
                sent.length === 1 && owed.length === 1 && owed[0]
                  ? `Reminded ${owed[0].company} about ${invoiceKey(owed[0].number)}`
                  : `Sent ${sent.length} reminders`,
              detail: `To ${[...new Set(to)].slice(0, 3).join(", ")}${to.length > 3 ? "…" : ""}`,
            });
          }
        },
      );
    },
    pay: (invoice) =>
      setDialog(
        <PaymentDialog
          invoice={invoice}
          onClose={close}
          onDone={() => {
            close();
            refreshMoney(queryClient);
          }}
        />,
      ),
    voidIt: (invoice) =>
      setDialog(
        <ReasonDialog
          title={`Void ${invoiceKey(invoice.number)}`}
          sub={
            invoice.number === null
              ? "The draft is kept, marked void."
              : `${invoice.company} no longer owes it. Its ledger entry is reversed and it keeps its number.`
          }
          submit="Void"
          placeholder="Sent to the wrong client"
          onClose={close}
          onSubmit={async (reason) => {
            await client.invoice.void({ id: invoice.id, reason });
            close();
            refreshMoney(queryClient);
            toast(`${invoiceKey(invoice.number)} voided`);
          }}
        />,
      ),
    writeOff: (invoice) =>
      setDialog(
        <ReasonDialog
          title={`Write off ${amount(invoice.dueMinor, invoice.currency)}`}
          sub={`What ${invoice.company} still owes on ${invoiceKey(invoice.number)} becomes a bad debt. The reason is kept.`}
          submit="Write off"
          placeholder="Short payment, not worth chasing"
          onClose={close}
          onSubmit={async (reason) => {
            await client.invoice.writeOff({ id: invoice.id, reason });
            close();
            refreshMoney(queryClient);
            toast(
              `Wrote off ${amount(invoice.dueMinor, invoice.currency)} on ${invoiceKey(invoice.number)}`,
            );
          }}
        />,
      ),
    send: (invoice) => {
      if (invoice.totalMinor <= 0) {
        toast({ message: "Add a line with an amount before sending it.", tone: "bad" });
        return;
      }
      setDialog(
        <SendInvoiceDialog
          key={invoice.id}
          id={invoice.id}
          onClose={close}
          onSent={(page) => {
            close();
            queryClient.setQueryData(orpc.invoice.get.queryKey({ input: { id: page.id } }), page);
            refreshMoney(queryClient);
            toast({
              message: `${invoiceKey(page.number)} published for ${page.company.name}`,
              detail:
                page.delivery?.status === "no_recipients"
                  ? "Copy the portal link to share it manually."
                  : "Check invoice history for email delivery.",
            });
          }}
        />,
      );
    },
    retryDelivery: (invoice) =>
      setDialog(
        <FormDialog
          title="Retry invoice email"
          sub={`${invoiceKey(invoice.number)} · ${invoice.company}`}
          submit="Retry email"
          onClose={close}
          onSubmit={async () => {
            const page = await client.invoice.retryDelivery({ id: invoice.id });
            queryClient.setQueryData(
              orpc.invoice.get.queryKey({ input: { id: invoice.id } }),
              page,
            );
            refreshMoney(queryClient);
            close();
            return null;
          }}
        >
          <p className="m-0 text-sm text-muted">Queue the failed invoice emails again.</p>
        </FormDialog>,
      ),
    copyLink: (invoice) => {
      const link = portalLink(invoice.id, me.activeWorkspaceId);
      void navigator.clipboard.writeText(link).then(
        () => toast({ message: "Portal link copied", detail: link }),
        () => toast({ message: "Couldn't copy the link.", detail: link, tone: "bad" }),
      );
    },
    print: (invoice) => {
      window.open(`/print/invoices/${invoice.id}`, "_blank", "noopener");
    },
    dialog,
  };
}

/** The right-click menu for one invoice, with the same actions its keys run. */
export function invoiceMenu(
  invoice: InvoiceLike,
  actions: InvoiceActions,
  extra: { open?: () => void; peek?: () => void } = {},
): Array<MenuEntry> {
  const owed = open(invoice);
  const entries: Array<MenuEntry> = [
    { kind: "label", id: "label", label: `${invoiceKey(invoice.number)} · ${invoice.company}` },
  ];
  if (extra.open) {
    entries.push({
      id: "open",
      label: "Open",
      icon: icon("chevronRight"),
      keys: "enter",
      onSelect: extra.open,
    });
  }
  if (extra.peek) {
    entries.push({
      id: "peek",
      label: "Peek",
      icon: icon("search"),
      keys: "space",
      onSelect: extra.peek,
    });
  }
  entries.push({ kind: "separator", id: "sep" });
  if (invoice.state === "draft" && actions.maySend) {
    entries.push({
      id: "send",
      label: "Send to the client",
      icon: icon("arrowUp"),
      keys: "shift+s",
      onSelect: () => actions.send(invoice),
    });
  }
  if (owed && actions.mayRemind) {
    entries.push({
      id: "remind",
      label: "Send reminder",
      icon: icon("clock"),
      keys: "r",
      onSelect: () => actions.remind([invoice]),
    });
  }
  if (canRetryDelivery(invoice) && actions.maySend) {
    entries.push({
      id: "retry-delivery",
      label: "Retry invoice email",
      icon: icon("arrowUp"),
      onSelect: () => actions.retryDelivery(invoice),
    });
  }
  if (owed && actions.mayPay) {
    entries.push({
      id: "pay",
      label: "Record payment",
      icon: icon("money"),
      keys: "shift+p",
      onSelect: () => actions.pay(invoice),
    });
  }
  if (invoice.number !== null) {
    entries.push(
      {
        id: "link",
        label: "Copy portal link",
        icon: icon("link"),
        keys: "shift+l",
        onSelect: () => actions.copyLink(invoice),
      },
      {
        id: "print",
        label: "Print or save as PDF",
        icon: icon("document"),
        onSelect: () => actions.print(invoice),
      },
    );
  }
  if (owed && invoice.paidMinor > 0 && actions.mayWriteOff) {
    entries.push(
      { kind: "separator", id: "sep2" },
      {
        id: "writeoff",
        label: "Write off what is owed",
        icon: icon("x"),
        onSelect: () => actions.writeOff(invoice),
      },
    );
  }
  if (
    (invoice.state === "draft" || (invoice.state === "sent" && invoice.paidMinor === 0)) &&
    actions.mayVoid
  ) {
    entries.push(
      { kind: "separator", id: "sep3" },
      {
        id: "void",
        label: "Void",
        icon: icon("x"),
        danger: true,
        onSelect: () => actions.voidIt(invoice),
      },
    );
  }
  return entries;
}

/**
 * The keys for invoices: R remind, ⇧P record payment, ⇧S send a draft, ⇧L copy the portal link,
 * acting on `targets()` (the selection or the focused row, or the open invoice).
 */
export function useInvoiceKeys(
  actions: InvoiceActions,
  targets: () => ReadonlyArray<InvoiceLike>,
  { scope = "list", prefix = "invoice" }: { scope?: KeyBinding["scope"]; prefix?: string } = {},
) {
  const list = targets();
  const one = list.length === 1 ? list[0] : undefined;
  const hint = list.length > 0 ? label(list) : undefined;
  useKeys([
    {
      id: `${prefix}.remind`,
      keys: "r",
      title: list.length > 1 ? `Remind ${list.length} clients` : "Send reminder",
      group: "Invoice",
      scope,
      subject: true,
      hint,
      keywords: ["chase", "nudge", "email"],
      icon: icon("clock"),
      enabled: actions.mayRemind && list.some(open),
      run: () => actions.remind(targets()),
    },
    {
      id: `${prefix}.pay`,
      keys: "shift+p",
      title: "Record payment",
      group: "Invoice",
      scope,
      subject: true,
      hint,
      keywords: ["paid", "money in"],
      icon: icon("money"),
      enabled: actions.mayPay && Boolean(one && open(one)),
      run: () => one && actions.pay(one),
    },
    {
      id: `${prefix}.send`,
      keys: "shift+s",
      title: "Send to the client",
      group: "Invoice",
      scope,
      subject: true,
      hint,
      icon: icon("arrowUp"),
      enabled: actions.maySend && one?.state === "draft",
      run: () => one && actions.send(one),
    },
    {
      id: `${prefix}.link`,
      keys: "shift+l",
      title: "Copy portal link",
      group: "Invoice",
      scope,
      subject: true,
      hint,
      icon: icon("link"),
      enabled: Boolean(one && one.number !== null),
      run: () => one && actions.copyLink(one),
    },
    {
      id: `${prefix}.print`,
      title: "Print or save as PDF",
      group: "Invoice",
      scope,
      subject: true,
      hint,
      icon: icon("document"),
      enabled: Boolean(one && one.number !== null),
      run: () => one && actions.print(one),
    },
    {
      id: `${prefix}.writeoff`,
      title: "Write off what is owed",
      group: "Invoice",
      scope,
      subject: true,
      hint,
      icon: icon("x"),
      enabled: actions.mayWriteOff && Boolean(one && open(one) && one.paidMinor > 0),
      run: () => one && actions.writeOff(one),
    },
    {
      id: `${prefix}.void`,
      title: "Void invoice",
      group: "Invoice",
      scope,
      subject: true,
      hint,
      icon: icon("x"),
      enabled:
        actions.mayVoid &&
        Boolean(one && (one.state === "draft" || (one.state === "sent" && one.paidMinor === 0))),
      run: () => one && actions.voidIt(one),
    },
  ]);
}

// ---- Dialogs -------------------------------------------------------------------------------------

function RecipientList({ recipients }: { recipients: ReadonlyArray<string> }) {
  return (
    <ul aria-label="Email recipients" className="m-0 max-h-36 space-y-1 overflow-auto ps-5">
      {recipients.map((recipient) => (
        <li key={recipient} className="break-all">
          {recipient}
        </li>
      ))}
    </ul>
  );
}

function SendInvoiceDialog({
  id,
  onClose,
  onSent,
}: {
  id: string;
  onClose: () => void;
  onSent: (page: InvoicePage) => void;
}) {
  const page = useQuery(orpc.invoice.get.queryOptions({ input: { id } }));
  const preview = useQuery(orpc.invoice.deliveryPreview.queryOptions({ input: { id } }));
  const reviewed = page.isError || preview.isError ? undefined : page.data;
  const recipients = preview.data?.recipients;
  return (
    <FormDialog
      title="Send invoice"
      sub={
        reviewed && `${reviewed.company.name} · ${amount(reviewed.totalMinor, reviewed.currency)}`
      }
      submit={recipients?.length === 0 ? "Publish invoice" : "Send invoice"}
      onClose={onClose}
      busy={page.isFetching || preview.isFetching || reviewed?.state !== "draft" || !recipients}
      onSubmit={async () => {
        if (!reviewed || !recipients) {
          return null;
        }
        try {
          onSent(
            await client.invoice.send({
              id,
              reviewed: {
                companyId: reviewed.company.id,
                currency: reviewed.currency,
                totalMinor: reviewed.totalMinor,
                dealRevision: reviewed.dealRevision,
                recipients,
              },
            }),
          );
        } catch (error) {
          const updated = await page.refetch();
          if (
            updated.data &&
            updated.data.number !== null &&
            updated.data.company.id === reviewed.company.id &&
            updated.data.currency === reviewed.currency &&
            updated.data.totalMinor === reviewed.totalMinor &&
            updated.data.dealRevision === reviewed.dealRevision
          ) {
            onSent(updated.data);
            return null;
          }
          await preview.refetch();
          throw error;
        }
        return null;
      }}
    >
      <div className="text-sm text-muted">
        {reviewed?.deal && (
          <p className="m-0 mb-2">
            Billed deal {reviewed.deal.title} · D-{reviewed.deal.number}
          </p>
        )}
        {page.isError || preview.isError ? (
          <>
            <p role="alert" className="m-0 mb-2 text-bad">
              Couldn’t load the invoice and its email recipients.
            </p>
            <Button onClick={() => void Promise.all([page.refetch(), preview.refetch()])}>
              Try again
            </Button>
          </>
        ) : reviewed && reviewed.state !== "draft" ? (
          <p className="m-0">This invoice has already been published.</p>
        ) : reviewed && recipients ? (
          recipients.length > 0 ? (
            <>
              <p className="m-0 mb-2">
                Publish to the client portal and email the link to these recipients.
              </p>
              <RecipientList recipients={recipients} />
            </>
          ) : (
            <p className="m-0">
              There are no eligible email recipients. Publish the invoice, then copy its portal link
              to share it manually.
            </p>
          )
        ) : (
          <p className="m-0" role="status">
            Loading invoice and recipients…
          </p>
        )}
      </div>
    </FormDialog>
  );
}

function ReasonDialog({
  title,
  sub,
  submit,
  placeholder,
  onClose,
  onSubmit,
}: {
  title: string;
  sub: string;
  submit: string;
  placeholder: string;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={title}
      sub={sub}
      submit={submit}
      tone="danger"
      onClose={onClose}
      onSubmit={async () => {
        if (reason.trim().length < 3) {
          return "Say why, in a few words. It is kept.";
        }
        await onSubmit(reason.trim());
        return null;
      }}
    >
      <TextField
        label="Why"
        value={reason}
        onChange={setReason}
        placeholder={placeholder}
        maxLength={300}
      />
    </FormDialog>
  );
}

interface LegDraft {
  key: string;
  kind: LegKind;
  amount: string;
  toCurrency: string;
  toAmount: string;
}

/** Money in against a sent invoice: all that is owed by default, with the route's fees if any. */
function PaymentDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: InvoiceLike;
  onClose: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState(toMajorText(invoice.dueMinor, invoice.currency));
  const [receivedOn, setReceivedOn] = useState(todayIso());
  const [method, setMethod] = useState<Method>("bank_transfer");
  const [reference, setReference] = useState("");
  const [route, setRoute] = useState("");
  const [legs, setLegs] = useState<Array<LegDraft>>([]);
  const currencyAt = (index: number) =>
    legs
      .slice(0, index)
      .reduce((now, leg) => (leg.kind === "conversion" ? leg.toCurrency : now), invoice.currency);
  const change = (key: string, patch: Partial<LegDraft>) =>
    setLegs((now) => now.map((one) => (one.key === key ? { ...one, ...patch } : one)));
  return (
    <FormDialog
      title="Record payment"
      sub={`${invoiceKey(invoice.number)} · ${invoice.company} · ${amount(invoice.dueMinor, invoice.currency)} owed`}
      submit="Record payment"
      onClose={onClose}
      onSubmit={async () => {
        const amountMinor = toMinor(text, invoice.currency);
        if (!amountMinor) {
          return "Write the amount as a number above zero.";
        }
        if (amountMinor > invoice.dueMinor) {
          return `That is more than the ${amount(invoice.dueMinor, invoice.currency)} owed.`;
        }
        const read: NonNullable<Parameters<typeof client.payment.record>[0]["legs"]> = [];
        for (const [index, leg] of legs.entries()) {
          if (leg.kind === "conversion") {
            const toMinorAmount = toMinor(leg.toAmount, leg.toCurrency);
            if (!toMinorAmount) {
              return `Leg ${index + 1}: write what came out of the conversion.`;
            }
            read.push({ kind: "conversion", toCurrency: leg.toCurrency, toMinor: toMinorAmount });
          } else {
            const legMinor = toMinor(leg.amount, currencyAt(index));
            if (!legMinor) {
              return `Leg ${index + 1}: write the amount as a number above zero.`;
            }
            read.push({ kind: leg.kind, currency: currencyAt(index), amountMinor: legMinor });
          }
        }
        await client.payment.record({
          invoiceId: invoice.id,
          amountMinor,
          receivedOn,
          method,
          reference: reference.trim() || undefined,
          route: route.trim() || undefined,
          legs: read,
        });
        onDone();
        toast({
          message: `Recorded ${amount(amountMinor, invoice.currency)} on ${invoiceKey(invoice.number)}`,
          detail:
            amountMinor === invoice.dueMinor
              ? `${invoice.company} has paid it in full.`
              : `${amount(invoice.dueMinor - amountMinor, invoice.currency)} still owed.`,
        });
        return null;
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={`Amount (${invoice.currency})`}
          value={text}
          onChange={setText}
          inputMode="decimal"
          required
        />
        <TextField
          label="Received on"
          type="date"
          value={receivedOn}
          onChange={setReceivedOn}
          required
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <ChoiceField
          label="How"
          value={method}
          options={METHODS.map((one) => ({
            value: one,
            label: METHOD_WORDS[one],
          }))}
          onChange={setMethod}
        />
        <TextField
          label="Reference"
          value={reference}
          onChange={setReference}
          placeholder="The bank's reference"
          maxLength={200}
        />
      </div>
      <TextField
        label="Route"
        value={route}
        onChange={setRoute}
        placeholder="Upwork → Payoneer → Bank"
        hint="How the money came, so Overview can add up what each way of getting paid costs."
        maxLength={120}
      />
      {legs.map((leg, index) => (
        <div
          key={leg.key}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2"
        >
          <ChoiceField
            label={`Leg ${index + 1}`}
            value={leg.kind}
            options={LEG_KINDS.map((one) => ({
              value: one,
              label: LEG_WORDS[one],
            }))}
            onChange={(kind) => change(leg.key, { kind })}
          />
          {leg.kind === "conversion" ? (
            <div className="grid grid-cols-[80px_minmax(0,1fr)] gap-2">
              <ChoiceField
                label="Into"
                value={leg.toCurrency}
                options={CURRENCIES.map((one) => ({ value: one, label: one }))}
                onChange={(toCurrency) => change(leg.key, { toCurrency })}
              />
              <TextField
                label="Came out"
                value={leg.toAmount}
                onChange={(toAmount) => change(leg.key, { toAmount })}
                inputMode="decimal"
              />
            </div>
          ) : (
            <TextField
              label={`Amount (${currencyAt(index)})`}
              value={leg.amount}
              onChange={(next) => change(leg.key, { amount: next })}
              inputMode="decimal"
            />
          )}
          <Button
            tone="quiet"
            icon="x"
            aria-label={`Remove leg ${index + 1}`}
            onClick={() => setLegs((now) => now.filter((one) => one.key !== leg.key))}
          />
        </div>
      ))}
      <div>
        <Button
          tone="quiet"
          icon="plus"
          onClick={() =>
            setLegs((now) => [
              ...now,
              {
                key: crypto.randomUUID(),
                kind: "platform_fee",
                amount: "",
                toCurrency: "PKR",
                toAmount: "",
              },
            ])
          }
        >
          Add a fee, tax withheld or conversion
        </Button>
      </div>
    </FormDialog>
  );
}

// ---- The invoice as it reads -----------------------------------------------------------------------

/** The invoice itself on a light inner glass panel: who from and to, its lines, the totals. */
export function InvoicePanel({ page }: { page: InvoicePage }) {
  const c = page.currency;
  return (
    <div className="bw-invoice">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="m-0 text-xl leading-tight font-semibold tracking-[-0.015em]">Invoice</h3>
          <p className="mt-1 mb-0 font-mono text-sm text-muted" suppressHydrationWarning>
            {invoiceKey(page.number)}
            {page.issuedOn ? ` · issued ${fullDay(page.issuedOn)}` : " · not sent"}
          </p>
        </div>
        <div className="min-w-0 text-right text-sm text-muted">
          <div className="truncate">{page.from}</div>
          <div className="truncate">Bill to: {page.company.name}</div>
        </div>
      </div>
      {page.lines.length === 0 ? (
        <p className="m-0 py-3 text-sm text-muted">No lines yet.</p>
      ) : (
        <div className="flex flex-col">
          {page.lines.map((line) => (
            <div
              key={line.id}
              className="flex items-baseline gap-3 border-b border-line py-2.5 text-[13.5px] last:border-b-0"
            >
              <span className="min-w-0 flex-1">
                {line.description}
                {line.quantity !== 1 && (
                  <span className="text-muted">
                    {" "}
                    × {line.quantity} at {amount(line.unitPriceMinor, c)}
                  </span>
                )}
              </span>
              <span className="font-mono tabular-nums">{amount(line.amountMinor, c)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-col gap-1.5 border-t border-line pt-3 text-[13.5px]">
        <div className="flex justify-between font-semibold">
          <span>{page.state === "draft" ? "Total" : "Total due"}</span>
          <span className="font-mono tabular-nums">{amount(page.totalMinor, c)}</span>
        </div>
        {page.paidMinor > 0 && (
          <>
            <div className="flex justify-between text-muted">
              <span>Paid</span>
              <span className="font-mono tabular-nums">−{amount(page.paidMinor, c)}</span>
            </div>
            <div className={`flex justify-between font-semibold ${page.overdue ? "text-bad" : ""}`}>
              <span>Still owed</span>
              <span className="font-mono tabular-nums">{amount(page.dueMinor, c)}</span>
            </div>
          </>
        )}
      </div>
      {page.notes && (
        <p className="mt-4 mb-0 text-sm whitespace-pre-wrap text-muted">{page.notes}</p>
      )}
    </div>
  );
}

interface Happening {
  at: number;
  key: string;
  text: ReactNode;
  when: string;
  tone?: "good" | "bad";
}

const dayAt = (value: string) => Date.parse(`${value}T12:00:00Z`);

/** What happened to it, oldest first: drafted, issued, reminded, paid, voided. */
export function InvoiceHistory({ page }: { page: InvoicePage }) {
  const c = page.currency;
  const events: Array<Happening> = [
    {
      at: page.createdAt.getTime(),
      key: "created",
      text: `Drafted by ${page.createdBy.name}`,
      when: age(page.createdAt),
    },
  ];
  if (page.sentAt) {
    events.push({
      at: page.sentAt.getTime(),
      key: "sent",
      text: `Issued to ${page.company.name}, in their portal`,
      when: shortDay(page.issuedOn),
    });
  }
  if (page.delivery) {
    const delivery = page.delivery;
    const deliveryWords: Record<typeof delivery.status, string> = {
      queued: "Invoice email queued",
      sent: "Invoice link emailed",
      failed: delivery.sentAt ? "Some invoice emails failed" : "Invoice email failed",
      no_recipients: "No eligible email recipients. Copy the portal link to share it.",
    };
    events.push({
      at: (delivery.sentAt ?? page.sentAt ?? page.createdAt).getTime(),
      key: "delivery",
      text: `${deliveryWords[delivery.status]}${delivery.recipients.length ? ` · ${delivery.recipients.join(", ")}` : ""}`,
      when: delivery.sentAt ? age(delivery.sentAt) : "",
      tone: delivery.status === "failed" ? "bad" : undefined,
    });
  }
  if (page.firstViewedAt) {
    events.push({
      at: page.firstViewedAt.getTime(),
      key: "first-viewed",
      text: "First viewed by the client",
      when: age(page.firstViewedAt),
      tone: "good",
    });
  }
  for (const [index, one] of page.reminders.entries()) {
    events.push({
      at: one.sentAt.getTime(),
      key: `reminder-${index}`,
      text: `Reminder sent by ${one.by.name} to ${one.sentTo.join(", ")}`,
      when: age(one.sentAt),
    });
  }
  for (const one of page.payments) {
    events.push({
      at: dayAt(one.receivedOn),
      key: one.id,
      text: (
        <>
          Paid <span className="font-mono">{amount(one.amountMinor, c)}</span> by{" "}
          {METHOD_WORDS[one.method].toLowerCase()}
          {one.route ? ` via ${one.route}` : ""}
          {one.reference ? ` · ${one.reference}` : ""}, recorded by {one.recordedBy.name}
          {one.customerCreditMinor > 0 && (
            <>
              {" "}
              · <span className="font-mono">{amount(one.customerCreditMinor, c)}</span> held as
              customer credit
            </>
          )}
        </>
      ),
      when: shortDay(one.receivedOn),
      tone: "good",
    });
  }
  if (page.recognisedAt) {
    events.push({
      at: page.recognisedAt.getTime(),
      key: "recognised",
      text: "Advance recognised as income",
      when: age(page.recognisedAt),
    });
  }
  if (page.voidedAt) {
    events.push({
      at: page.voidedAt.getTime(),
      key: "void",
      text: `Voided${page.voidReason ? `: ${page.voidReason}` : ""}`,
      when: age(page.voidedAt),
      tone: "bad",
    });
  }
  events.sort((a, b) => a.at - b.at);
  return (
    <section aria-label="History">
      <h4 className="m-0 mb-2 text-xs font-medium tracking-[0.04em] text-faint uppercase">
        History
      </h4>
      <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
        {events.map((one) => (
          <li key={one.key} className="flex items-baseline gap-2.5 text-[13px]">
            <span
              className={`size-[7px] flex-none translate-y-[-1px] rounded-full border-[1.5px] ${one.tone === "good" ? "border-good bg-good" : one.tone === "bad" ? "border-bad" : "border-faint"}`}
            />
            <span className="min-w-0 flex-1 text-muted">{one.text}</span>
            <span className="flex-none text-xs text-faint" suppressHydrationWarning>
              {one.when}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Its client, due day and project, as label and value. */
export function InvoiceFacts({ page }: { page: InvoicePage }) {
  const late = page.overdue && page.dueOn;
  return (
    <div className="grid grid-cols-3 gap-4 text-[13px] max-sm:grid-cols-2">
      <div className="min-w-0">
        <div className="text-xs text-faint">Client</div>
        <div className="truncate">{page.company.name}</div>
      </div>
      <div className="min-w-0">
        <div className="text-xs text-faint">Due</div>
        <div className={late ? "text-bad" : ""} suppressHydrationWarning>
          {page.dueOn ? shortDay(page.dueOn) : "On sending"}
          {late ? ` · ${dueDay(page.dueOn).label}` : ""}
        </div>
      </div>
      <div className="min-w-0">
        <div className="text-xs text-faint">Project</div>
        <div className="truncate">{page.project?.name ?? "None"}</div>
      </div>
    </div>
  );
}

/** The buttons an invoice's peek and page show: the same actions as its keys. */
export function InvoiceButtons({
  invoice,
  actions,
}: {
  invoice: InvoiceLike;
  actions: InvoiceActions;
}) {
  const owed = open(invoice);
  return (
    <>
      {invoice.state === "draft" && actions.maySend && (
        <Button tone="primary" keys="shift+s" onClick={() => actions.send(invoice)}>
          Send to client
        </Button>
      )}
      {owed && actions.mayRemind && (
        <Button tone="primary" keys="r" onClick={() => actions.remind([invoice])}>
          Send reminder
        </Button>
      )}
      {canRetryDelivery(invoice) && actions.maySend && (
        <Button onClick={() => actions.retryDelivery(invoice)}>Retry invoice email</Button>
      )}
      {owed && actions.mayPay && (
        <Button keys="shift+p" onClick={() => actions.pay(invoice)}>
          Record payment
        </Button>
      )}
      {invoice.number !== null && (
        <Button keys="shift+l" onClick={() => actions.copyLink(invoice)}>
          Copy portal link
        </Button>
      )}
    </>
  );
}

/** Space on an invoice row: the invoice in a solid glass sheet over the list. */
export function InvoicePeek({
  invoiceId,
  actions,
  onClose,
  onExpand,
}: {
  invoiceId: string;
  actions: InvoiceActions;
  onClose: () => void;
  onExpand: () => void;
}) {
  const page = useQuery(orpc.invoice.get.queryOptions({ input: { id: invoiceId } }));
  const data = page.data;
  return (
    <Peek
      itemKey={data ? invoiceKey(data.number) : undefined}
      title="Peek"
      onClose={onClose}
      onExpand={onExpand}
      actions={
        data && (
          <InvoiceButtons invoice={{ ...data, company: data.company.name }} actions={actions} />
        )
      }
    >
      {data ? (
        <div className="flex flex-col gap-5">
          <InvoiceFacts page={data} />
          <InvoicePanel page={data} />
          <InvoiceHistory page={data} />
        </div>
      ) : page.isError ? (
        <p className="m-0 text-sm text-muted">Couldn’t load this invoice.</p>
      ) : (
        <div className="flex flex-col gap-3 pt-2" aria-busy="true">
          <span className="h-4 w-2/3 rounded-full bg-tint" />
          <span className="h-40 w-full rounded-[16px] bg-hover" />
        </div>
      )}
    </Peek>
  );
}

/** Money, paid and owed, as rail rows. */
export function MoneyRows({ page }: { page: InvoicePage }) {
  const c = page.currency;
  return (
    <>
      <PropRow label="Total">
        <span className="font-mono">{amount(page.totalMinor, c)}</span>
      </PropRow>
      {page.state !== "draft" && page.state !== "void" && (
        <>
          <PropRow label="Paid" empty="Nothing yet">
            {page.paidMinor > 0 && <span className="font-mono">{amount(page.paidMinor, c)}</span>}
          </PropRow>
          <PropRow label="Owed" empty="Nothing">
            {page.dueMinor > 0 && (
              <span className={`font-mono ${page.overdue ? "text-bad" : ""}`}>
                {amount(page.dueMinor, c)}
              </span>
            )}
          </PropRow>
        </>
      )}
    </>
  );
}

/** "reminded 3×", "reminded 17 Nov", or nothing. */
export function remindedWords(one: { remindedCount: number; lastRemindedAt: Date | null }) {
  if (one.remindedCount === 0 || !one.lastRemindedAt) {
    return "";
  }
  return one.remindedCount > 2
    ? `reminded ${one.remindedCount}×`
    : `reminded ${age(one.lastRemindedAt)}`;
}
