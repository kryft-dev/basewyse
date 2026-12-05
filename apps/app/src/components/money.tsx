// Money (CONTEXT.md: Invoice, Payment, Void, Ledger): invoice states, amounts per currency, the
// line editor, and the dialogs that record a payment or void an invoice.
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@ui-sdk/react/menu";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import type { ApiClient } from "@basewyse/api/client";

import { client } from "#/lib/orpc.ts";

import { formatDay, formatMoney, minorDigits, toMajorText, toMinor } from "./deals.tsx";
import { Icon } from "./icons.tsx";
import { SubmitButton } from "./submit-button.tsx";

export type Invoice = Awaited<ReturnType<ApiClient["invoice"]["list"]>>["invoices"][number];
export type InvoicePage = Awaited<ReturnType<ApiClient["invoice"]["get"]>>;
export type InvoiceState = Invoice["state"];
export type Amount = { currency: string; minor: number };

export const stateWords = {
  draft: "Draft",
  sent: "Sent",
  partly_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
} as const satisfies Record<InvoiceState, string>;

const stateTones = {
  draft: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-ink",
  sent: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-ink",
  partly_paid: "bg-[rgb(var(--bw-wait-rgb)/0.18)] text-wait",
  paid: "bg-[rgb(var(--bw-good-rgb)/0.14)] text-good",
  void: "bg-[rgb(var(--bw-fg-rgb)/0.07)] text-muted",
} as const satisfies Record<InvoiceState, string>;

/** An invoice's state as a rounded pill; overdue shows instead of sent or partly paid. */
export function StatePill({ invoice }: { invoice: Pick<Invoice, "state" | "overdue"> }) {
  if (invoice.overdue) {
    return (
      <span className="inline-flex h-6 items-center rounded-full bg-[rgb(var(--bw-bad-rgb)/0.14)] px-2.5 text-xs font-semibold whitespace-nowrap text-bad">
        Overdue
      </span>
    );
  }
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap ${stateTones[invoice.state]}`}
    >
      {stateWords[invoice.state]}
    </span>
  );
}

/** INV-0007, or "Draft" before it is sent. */
export const invoiceLabel = (invoice: Pick<Invoice, "number">) =>
  invoice.number === null ? "Draft" : `INV-${String(invoice.number).padStart(4, "0")}`;

/** Amounts in several currencies, never added together: "$1,200 + €300", or a dash. */
export function formatAmounts(amounts: ReadonlyArray<Amount>, whole = true) {
  if (amounts.length === 0) {
    return formatMoney(0, "USD", whole);
  }
  return amounts.map((one) => formatMoney(one.minor, one.currency, whole)).join(" + ");
}

export const methodWords = {
  bank_transfer: "Bank transfer",
  stripe: "Stripe",
  cash: "Cash",
  other: "Other",
} as const;
type Method = keyof typeof methodWords;
const METHODS = [
  "bank_transfer",
  "stripe",
  "cash",
  "other",
] as const satisfies ReadonlyArray<Method>;

export const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "AED", "CAD", "AUD", "INR"] as const;

const fullDayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** A calendar day with its year, "3 December 2026", for what is printed and kept. */
export const formatFullDay = (day: string) => fullDayFormat.format(new Date(`${day}T00:00:00Z`));

/** A day `days` from today, `YYYY-MM-DD`, in UTC like the server. */
export const dayFromToday = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------
// Lines

export interface LineDraft {
  key: string;
  description: string;
  quantity: string;
  unitPrice: string;
}

export const emptyLine = (): LineDraft => ({
  key: crypto.randomUUID(),
  description: "",
  quantity: "1",
  unitPrice: "",
});

export const linesFrom = (page: InvoicePage): Array<LineDraft> =>
  page.lines.map((line) => ({
    key: line.id,
    description: line.description,
    quantity: String(line.quantity),
    unitPrice: toMajorText(line.unitPriceMinor, page.currency),
  }));

/** Reads the lines someone typed. Null, with the reason, when one is not right. */
export function readLines(
  lines: ReadonlyArray<LineDraft>,
  currency: string,
):
  | { ok: true; lines: Array<{ description: string; quantity: number; unitPriceMinor: number }> }
  | { ok: false; error: string } {
  const out = [];
  for (const line of lines) {
    if (!line.description.trim() && !line.unitPrice.trim()) {
      continue;
    }
    const quantity = Number(line.quantity.replaceAll(",", "."));
    const unitPriceMinor = toMinor(line.unitPrice, currency);
    if (!line.description.trim()) {
      return { ok: false, error: "Give every line a description." };
    }
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      Math.round(quantity * 100) !== quantity * 100
    ) {
      return { ok: false, error: "Write quantities as numbers above zero, such as 1 or 1.5." };
    }
    if (unitPriceMinor === null) {
      return { ok: false, error: "Write prices as numbers, such as 1200 or 1,200.50." };
    }
    out.push({ description: line.description.trim(), quantity, unitPriceMinor });
  }
  return { ok: true, lines: out };
}

/** What a line comes to, for the editor's running total. */
function lineAmount(line: LineDraft, currency: string) {
  const quantity = Number(line.quantity.replaceAll(",", "."));
  const price = toMinor(line.unitPrice, currency);
  if (!Number.isFinite(quantity) || price === null) {
    return 0;
  }
  return Math.round((Math.round(quantity * 100) * price) / 100);
}

/** Edits a draft's lines: description, quantity, unit price, and what each comes to. */
export function LinesEditor({
  lines,
  currency,
  onChange,
}: {
  lines: ReadonlyArray<LineDraft>;
  currency: string;
  onChange: (lines: Array<LineDraft>) => void;
}) {
  const set = (key: string, patch: Partial<LineDraft>) =>
    onChange(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const total = lines.reduce((sum, line) => sum + lineAmount(line, currency), 0);
  const step = 1 / 10 ** minorDigits(currency);
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="label">Lines</legend>
      <div className="hidden grid-cols-[minmax(0,1fr)_96px_140px_120px_40px] gap-2 px-1 text-[13px] font-semibold text-muted md:grid">
        <span>Description</span>
        <span>Quantity</span>
        <span>Unit price</span>
        <span className="text-right">Amount</span>
        <span />
      </div>
      {lines.map((line, index) => (
        <div
          key={line.key}
          className="grid grid-cols-[minmax(0,1fr)_40px] gap-2 rounded-[14px] md:grid-cols-[minmax(0,1fr)_96px_140px_120px_40px] md:items-center"
        >
          <Input
            aria-label={`Line ${index + 1}: description`}
            value={line.description}
            maxLength={500}
            onValueChange={(next) => set(line.key, { description: next })}
            placeholder="Design, hours"
            className="control"
          />
          <div className="col-span-2 row-start-2 grid grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-2 md:col-span-3 md:col-start-2 md:row-start-1 md:grid-cols-[96px_140px_120px]">
            <Input
              aria-label={`Line ${index + 1}: quantity`}
              inputMode="decimal"
              value={line.quantity}
              onValueChange={(next) => set(line.key, { quantity: next })}
              className="control tabular-nums"
            />
            <Input
              aria-label={`Line ${index + 1}: unit price in ${currency}`}
              inputMode="decimal"
              step={step}
              value={line.unitPrice}
              onValueChange={(next) => set(line.key, { unitPrice: next })}
              placeholder="0"
              className="control tabular-nums"
            />
            <span
              className="px-1 text-right text-[15px] font-semibold tabular-nums"
              suppressHydrationWarning
            >
              {formatMoney(lineAmount(line, currency), currency)}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-glass btn-small btn-round !size-10 self-center md:col-start-5 md:row-start-1"
            aria-label={`Remove line ${index + 1}`}
            onClick={() => onChange(lines.filter((one) => one.key !== line.key))}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          className="btn btn-glass btn-small"
          onClick={() => onChange([...lines, emptyLine()])}
        >
          <Icon name="plus" size={15} />
          Add a line
        </button>
        <span className="ml-auto text-[17px] font-bold tabular-nums" suppressHydrationWarning>
          Total {formatMoney(total, currency)}
        </span>
      </div>
    </fieldset>
  );
}

/** A choice from a short list, as a glass pill that opens a menu. */
export function Choice({
  label,
  id,
  value,
  shown,
  options,
  onChange,
  placeholder,
}: {
  label: string;
  id: string;
  value: string;
  shown?: string;
  options: ReadonlyArray<{ value: string; label: ReactNode }>;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const current = options.find((one) => one.value === value);
  return (
    <div>
      <span className="label" id={id}>
        {label}
      </span>
      <Menu>
        <MenuTrigger
          className="control flex cursor-pointer items-center justify-between gap-2 text-left"
          aria-labelledby={id}
        >
          <span className={`truncate ${current ? "" : "text-muted"}`}>
            {shown ?? current?.label ?? placeholder}
          </span>
          <Icon name="chevron" size={16} />
        </MenuTrigger>
        <MenuContent
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="glass glass-card z-50 max-h-[320px] min-w-[200px] overflow-y-auto !bg-[var(--bw-glass-solid)] p-1.5"
        >
          <MenuRadioGroup value={value} onValueChange={(next: string) => onChange(next)}>
            {options.map((one) => (
              <MenuRadioItem closeOnSelect key={one.value} value={one.value} className="menu-item">
                {one.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Dialogs

function MoneyDialog({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-30 bg-[rgb(var(--bw-fg-rgb)/0.28)] backdrop-blur-[2px]" />
      <DialogContent className="glass glass-panel fixed top-1/2 left-1/2 z-40 m-0 flex max-h-[calc(100dvh-32px)] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto !bg-[var(--bw-glass-solid)] p-6 text-ink">
        {open && children}
      </DialogContent>
    </Dialog>
  );
}

function DialogHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <DialogTitle className="m-0 text-[22px] font-bold tracking-[-0.02em]">{title}</DialogTitle>
        <DialogDescription className="m-0 text-[15px] text-muted [overflow-wrap:anywhere]">
          {description}
        </DialogDescription>
      </div>
      <DialogClose className="btn btn-glass btn-small btn-round !size-9" aria-label="Close">
        <Icon name="close" size={16} />
      </DialogClose>
    </div>
  );
}

/** Records money in against a sent invoice: all that is owed by default, or part of it. */
export function RecordPaymentDialog({
  invoice,
  open,
  onClose,
}: {
  invoice: InvoicePage;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <MoneyDialog open={open} onClose={onClose}>
      <RecordPaymentForm invoice={invoice} onClose={onClose} />
    </MoneyDialog>
  );
}

function RecordPaymentForm({ invoice, onClose }: { invoice: InvoicePage; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(toMajorText(invoice.dueMinor, invoice.currency));
  const [receivedOn, setReceivedOn] = useState(dayFromToday(0));
  const [method, setMethod] = useState<Method>("bank_transfer");
  const [reference, setReference] = useState("");
  const [route, setRoute] = useState("");
  const [legs, setLegs] = useState<Array<LegDraft>>([]);
  const [error, setError] = useState<string | null>(null);
  const gross = toMinor(amount, invoice.currency) ?? 0;
  const net = netOf(invoice.currency, gross, legs);
  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => event.preventDefault()}>
      <DialogHeader
        title="Record a payment"
        description={`${invoiceLabel(invoice)} · ${invoice.company.name} · ${formatMoney(invoice.dueMinor, invoice.currency)} owed`}
      />
      <Field>
        <FieldLabel className="label">Amount ({invoice.currency})</FieldLabel>
        <Input
          required
          inputMode="decimal"
          value={amount}
          onValueChange={(next) => setAmount(next)}
          className="control tabular-nums"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel className="label">Received on</FieldLabel>
          <Input
            required
            type="date"
            value={receivedOn}
            onValueChange={(next) => setReceivedOn(next)}
            className="control"
          />
        </Field>
        <Choice
          label="How"
          id="payment-method"
          value={method}
          options={METHODS.map((one) => ({ value: one, label: methodWords[one] }))}
          onChange={(next) => setMethod(METHODS.find((one) => one === next) ?? "bank_transfer")}
        />
      </div>
      <Field>
        <FieldLabel className="label">Reference (optional)</FieldLabel>
        <Input
          maxLength={200}
          value={reference}
          onValueChange={(next) => setReference(next)}
          placeholder="The bank's reference"
          className="control"
        />
      </Field>
      <Field>
        <FieldLabel className="label">Route (optional)</FieldLabel>
        <Input
          maxLength={120}
          value={route}
          onValueChange={(next) => setRoute(next)}
          placeholder="Upwork → Payoneer → Bank"
          className="control"
        />
      </Field>
      <LegsEditor currency={invoice.currency} legs={legs} onChange={setLegs} />
      {legs.length > 0 && (
        <p
          className="m-0 rounded-[12px] bg-[rgb(var(--bw-fg-rgb)/0.05)] px-4 py-3 text-sm"
          aria-live="polite"
        >
          {net.ok ? (
            <>
              Lands as{" "}
              <strong className="tabular-nums">
                {formatMoney(net.minor, net.currency, false)}
              </strong>{" "}
              after {legs.length} {legs.length === 1 ? "leg" : "legs"}.
            </>
          ) : (
            <span className="text-bad">{net.error}</span>
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <SubmitButton
        className="btn btn-accent"
        onSubmit={async () => {
          setError(null);
          const amountMinor = toMinor(amount, invoice.currency);
          if (!amountMinor) {
            setError("Write the amount as a number above zero.");
            return;
          }
          if (amountMinor > invoice.dueMinor) {
            setError(
              `That is more than the ${formatMoney(invoice.dueMinor, invoice.currency)} owed.`,
            );
            return;
          }
          try {
            const read = readLegs(legs);
            if (!read.ok) {
              setError(read.error);
              return;
            }
            await client.payment.record({
              invoiceId: invoice.id,
              amountMinor,
              receivedOn,
              method,
              reference: reference.trim() || undefined,
              route: route.trim() || undefined,
              legs: read.legs,
            });
            await queryClient.invalidateQueries();
            onClose();
          } catch (error_) {
            setError(
              error_ instanceof Error && error_.message
                ? error_.message
                : "Could not record the payment. Try again.",
            );
          }
        }}
      >
        <Icon name="check" size={17} />
        Record payment
      </SubmitButton>
    </form>
  );
}

/** Voids an invoice, saying why. A sent one's entry is reversed in the ledger. */
// ---------------------------------------------------------------------------------------------
// Payment routes: the legs between what the client paid and what landed

export const legWords = {
  platform_fee: "Platform fee",
  withdrawal_fee: "Withdrawal fee",
  conversion: "Conversion",
  transfer_fee: "Transfer fee",
  withholding: "Tax withheld",
  other_fee: "Other fee",
} as const;
type LegKind = keyof typeof legWords;
const LEG_KINDS = Object.keys(legWords).filter((one): one is LegKind => one in legWords);

export interface LegDraft {
  key: string;
  kind: LegKind;
  currency: string;
  amount: string;
  toCurrency: string;
  toAmount: string;
}

type LegInput = NonNullable<Parameters<ApiClient["payment"]["record"]>[0]["legs"]>[number];

/** What the legs leave, from the gross, in the currency it ends in; or what does not add up. */
export function netOf(currency: string, gross: number, legs: ReadonlyArray<LegDraft>) {
  let now = currency;
  let left = gross;
  for (const [index, leg] of legs.entries()) {
    if (leg.kind === "conversion") {
      const to = toMinor(leg.toAmount, leg.toCurrency);
      if (!to) {
        return { ok: false as const, error: `Leg ${index + 1}: what came out of the conversion?` };
      }
      now = leg.toCurrency;
      left = to;
      continue;
    }
    const taken = toMinor(leg.amount, now) ?? 0;
    if (taken >= left) {
      return { ok: false as const, error: `Leg ${index + 1} takes all that is left, or more.` };
    }
    left -= taken;
  }
  return { ok: true as const, currency: now, minor: left };
}

/** The legs as the API takes them, each fee in the currency the money is in at that point. */
export function readLegs(
  legs: ReadonlyArray<LegDraft>,
): { ok: true; legs: Array<LegInput> } | { ok: false; error: string } {
  const read: Array<LegInput> = [];
  for (const [index, leg] of legs.entries()) {
    if (leg.kind === "conversion") {
      const toMinorAmount = toMinor(leg.toAmount, leg.toCurrency);
      if (!toMinorAmount) {
        return { ok: false, error: `Leg ${index + 1}: write what came out of the conversion.` };
      }
      read.push({ kind: "conversion", toCurrency: leg.toCurrency, toMinor: toMinorAmount });
      continue;
    }
    const amountMinor = toMinor(leg.amount, leg.currency);
    if (!amountMinor) {
      return { ok: false, error: `Leg ${index + 1}: write the amount as a number above zero.` };
    }
    read.push({ kind: leg.kind, currency: leg.currency, amountMinor });
  }
  return { ok: true, legs: read };
}

/** The legs of a payment's route, in order; each fee's currency follows the conversions before it. */
export function LegsEditor({
  currency,
  legs,
  onChange,
}: {
  currency: string;
  legs: ReadonlyArray<LegDraft>;
  onChange: (legs: Array<LegDraft>) => void;
}) {
  const currencyAt = (index: number) =>
    legs
      .slice(0, index)
      .reduce((now, leg) => (leg.kind === "conversion" ? leg.toCurrency : now), currency);
  const change = (index: number, patch: Partial<LegDraft>) =>
    onChange(
      legs
        .map((one, at) => (at === index ? { ...one, ...patch } : one))
        .map((one, at) => ({
          ...one,
          currency: one.kind === "conversion" ? one.currency : currencyAt(at),
        })),
    );
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="label">Fees, tax withheld and conversions on the way</legend>
      {legs.map((leg, index) => (
        <div
          key={leg.key}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_40px] items-end gap-2 rounded-[16px] bg-[rgb(var(--bw-fg-rgb)/0.04)] p-2"
        >
          <Choice
            label={`Leg ${index + 1}`}
            id={`leg-kind-${leg.key}`}
            value={leg.kind}
            options={LEG_KINDS.map((one) => ({ value: one, label: legWords[one] }))}
            onChange={(next) =>
              change(index, { kind: LEG_KINDS.find((one) => one === next) ?? "other_fee" })
            }
          />
          {leg.kind === "conversion" ? (
            <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2">
              <Choice
                label="Into"
                id={`leg-to-${leg.key}`}
                value={leg.toCurrency}
                options={CURRENCIES.map((one) => ({ value: one, label: one }))}
                onChange={(next) => change(index, { toCurrency: next })}
              />
              <Field>
                <FieldLabel className="label">Came out</FieldLabel>
                <Input
                  inputMode="decimal"
                  value={leg.toAmount}
                  onValueChange={(next) => change(index, { toAmount: next })}
                  className="control tabular-nums"
                />
              </Field>
            </div>
          ) : (
            <Field>
              <FieldLabel className="label">Amount ({currencyAt(index)})</FieldLabel>
              <Input
                inputMode="decimal"
                value={leg.amount}
                onValueChange={(next) => change(index, { amount: next })}
                className="control tabular-nums"
              />
            </Field>
          )}
          <button
            type="button"
            className="btn btn-glass btn-small btn-round mb-1 !size-10"
            aria-label={`Remove leg ${index + 1}`}
            onClick={() => onChange(legs.filter((_one, at) => at !== index))}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn-glass btn-small self-start"
        onClick={() =>
          onChange([
            ...legs,
            {
              key: crypto.randomUUID(),
              kind: "platform_fee",
              currency: currencyAt(legs.length),
              amount: "",
              toCurrency: "PKR",
              toAmount: "",
            },
          ])
        }
      >
        <Icon name="plus" size={15} />
        Add a leg
      </button>
    </fieldset>
  );
}

export function VoidDialog({
  invoice,
  open,
  onClose,
}: {
  invoice: InvoicePage;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <MoneyDialog open={open} onClose={onClose}>
      <VoidForm invoice={invoice} onClose={onClose} />
    </MoneyDialog>
  );
}

function VoidForm({ invoice, onClose }: { invoice: InvoicePage; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => event.preventDefault()}>
      <DialogHeader
        title="Void this invoice"
        description={
          invoice.state === "draft"
            ? "The draft is kept, marked void. It never gets a number."
            : "It keeps its number. The ledger gets an entry that reverses it, and nothing is owed on it any more."
        }
      />
      <Field>
        <FieldLabel className="label">Why?</FieldLabel>
        <Input
          required
          maxLength={500}
          value={reason}
          onValueChange={(next) => setReason(next)}
          placeholder="Wrong amount"
          className="control"
        />
      </Field>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <SubmitButton
        className="btn btn-ink"
        onSubmit={async () => {
          setError(null);
          try {
            await client.invoice.void({ id: invoice.id, reason: reason.trim() });
            await queryClient.invalidateQueries();
            onClose();
          } catch {
            setError("Could not void it. Try again.");
          }
        }}
      >
        Void invoice
      </SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------
// The Inbox

/** Needs you, for owners and admins: invoices past their due date, each a way into the invoice. */
export function OverdueInvoices({ invoices }: { invoices: ReadonlyArray<Invoice> }) {
  if (invoices.length === 0) {
    return null;
  }
  return (
    <section aria-label="Overdue invoices" className="flex flex-col gap-2.5">
      <h2 className="m-0 px-2 text-[17px] font-semibold">Overdue invoices · {invoices.length}</h2>
      <ul className="glass glass-card m-0 list-none overflow-hidden p-0">
        {invoices.map((invoice, index) => (
          <li key={invoice.id} className={index > 0 ? "border-t border-line" : ""}>
            <Link
              to="/money/$invoiceId"
              params={{ invoiceId: invoice.id }}
              className="grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 text-ink no-underline transition-colors hover:bg-[rgb(var(--bw-hi-rgb)/0.45)]"
            >
              <span aria-hidden="true" className="size-2.5 rounded-full bg-accent" />
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-xs font-semibold text-muted">
                  {invoiceLabel(invoice)}
                  {invoice.project ? ` · ${invoice.project.name}` : ""}
                </span>
                <span className="truncate text-[15px] font-semibold">{invoice.company.name}</span>
                <span className="text-[13px] text-bad" suppressHydrationWarning>
                  Was due {invoice.dueOn ? formatDay(invoice.dueOn) : ""}. Chase it, or record the
                  payment.
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span
                  className="hidden text-[15px] font-semibold tabular-nums sm:inline"
                  suppressHydrationWarning
                >
                  {formatMoney(invoice.dueMinor, invoice.currency)}
                </span>
                <Icon name="chevron" size={16} color="var(--bw-muted)" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
