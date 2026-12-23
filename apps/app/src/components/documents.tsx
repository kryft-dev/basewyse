// Pieces the Documents, Records and portal pages share: status pills, the review flag, the
// fill-in form for a template's fields, and the PDF preview.
import { DOCUMENT_STATUS_LABELS, TEMPLATE_KIND_LABELS } from "@basewyse/db/documents";
import type {
  DocumentStatus,
  FieldDefinition,
  MoneyValue,
  ReviewFlag,
  TemplateKind,
} from "@basewyse/db/documents";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode, RefObject } from "react";

import { toMajorText, toMinor } from "#/components/deals.tsx";
import { Choice, CURRENCIES } from "#/components/money.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { orpc } from "#/lib/orpc.ts";

const statusTones: Record<DocumentStatus, string> = {
  draft: "bg-[rgb(20_20_22/0.07)] text-ink",
  in_review: "bg-[rgb(232_170_20/0.18)] text-[#7A5600]",
  sent: "bg-[rgb(46_110_230/0.14)] text-[#1D4FB0]",
  partly_signed: "bg-[rgb(46_110_230/0.14)] text-[#1D4FB0]",
  executed: "bg-[rgb(43_163_107/0.16)] text-[#1E7A4F]",
  superseded: "bg-[rgb(20_20_22/0.07)] text-muted",
  void: "bg-[rgb(20_20_22/0.07)] text-muted line-through",
  expired: "bg-[rgb(20_20_22/0.07)] text-muted",
};

export function DocumentStatusPill({ status }: { status: DocumentStatus }) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap ${statusTones[status]}`}
    >
      {DOCUMENT_STATUS_LABELS[status]}
    </span>
  );
}

const flagColours: Record<ReviewFlag, string> = {
  green: "#2BA36B",
  yellow: "#E8AA14",
  red: "#E5484D",
};

/** The review flag as a dot with its word, or nothing. */
export function ReviewFlagBadge({ flag }: { flag: ReviewFlag | null }) {
  if (!flag) {
    return null;
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold capitalize">
      <span
        aria-hidden="true"
        className="size-2.5 rounded-full"
        style={{ background: flagColours[flag] }}
      />
      {flag}
    </span>
  );
}

export const kindLabel = (kind: TemplateKind) => TEMPLATE_KIND_LABELS[kind];

/** The value of one field as the form edits it: money as text in major units. */
export type DraftValue = string | { amount: string; currency: string };
export type DraftValues = Record<string, DraftValue>;

/** Filled values as the form edits them. */
export function toDraft(
  fields: ReadonlyArray<FieldDefinition>,
  values: Record<string, string | MoneyValue>,
) {
  return Object.fromEntries(
    fields.flatMap((field): Array<[string, DraftValue]> => {
      const value = values[field.key];
      if (field.kind === "money") {
        return [
          [
            field.key,
            value && typeof value === "object"
              ? { amount: toMajorText(value.amountMinor, value.currency), currency: value.currency }
              : { amount: "", currency: "USD" },
          ],
        ];
      }
      return field.kind === "company_fact"
        ? []
        : [[field.key, typeof value === "string" ? value : ""]];
    }),
  );
}

/** The form's values as the API takes them, or the label of a money field that is not a number. */
export function fromDraft(
  fields: ReadonlyArray<FieldDefinition>,
  draft: DraftValues,
): { values: Record<string, string | MoneyValue | null> } | { error: string } {
  const values: Record<string, string | MoneyValue | null> = {};
  for (const field of fields) {
    const value = draft[field.key];
    if (field.kind === "company_fact" || value === undefined) {
      continue;
    }
    if (typeof value === "object") {
      if (!value.amount.trim()) {
        values[field.key] = null;
        continue;
      }
      const minor = toMinor(value.amount, value.currency);
      if (minor === null) {
        return { error: `${field.label}: write the amount as a number, such as 12,000.50.` };
      }
      values[field.key] = { amountMinor: minor, currency: value.currency };
    } else {
      values[field.key] = value.trim() === "" ? null : value;
    }
  }
  return { values };
}

/**
 * One input per field, by its kind: text, rich text (Typst markup), a date, money with its
 * currency, a party from the workspace's companies, or a company fact shown as Records has it.
 */
export function FieldsForm({
  fields,
  draft,
  onChange,
  facts,
  disabled = false,
}: {
  fields: ReadonlyArray<FieldDefinition>;
  draft: DraftValues;
  onChange: (next: DraftValues) => void;
  facts?: Record<string, string>;
  disabled?: boolean;
}) {
  const parties = useQuery(orpc.party.list.queryOptions({ input: {} }));
  const set = (key: string, value: DraftValue) => onChange({ ...draft, [key]: value });
  if (fields.length === 0) {
    return <p className="m-0 text-[15px] text-muted">This document has no fields to fill in.</p>;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {fields.map((field) => {
        const value = draft[field.key];
        const label = `${field.label}${field.required ? "" : " (optional)"}`;
        const help = field.help ? (
          <span className="mt-1 block text-[13px] text-muted">{field.help}</span>
        ) : null;
        switch (field.kind) {
          case "rich_text":
            return (
              <Field key={field.key} className="md:col-span-2">
                <FieldLabel className="label">{label}</FieldLabel>
                <Textarea
                  rows={5}
                  disabled={disabled}
                  value={typeof value === "string" ? value : ""}
                  onValueChange={(next) => set(field.key, next)}
                  placeholder="Paragraphs, *bold*, _italic_, and lines starting with - for a list."
                  className="control !h-auto min-h-[132px] resize-y py-3 leading-relaxed"
                />
                {help}
              </Field>
            );
          case "date":
            return (
              <Field key={field.key}>
                <FieldLabel className="label">{label}</FieldLabel>
                <Input
                  type="date"
                  disabled={disabled}
                  value={typeof value === "string" ? value : ""}
                  onValueChange={(next) => set(field.key, next)}
                  className="control"
                />
                {help}
              </Field>
            );
          case "money": {
            const money = typeof value === "object" ? value : { amount: "", currency: "USD" };
            return (
              <div key={field.key} className="grid grid-cols-[minmax(0,1fr)_110px] items-end gap-2">
                <Field>
                  <FieldLabel className="label">{label}</FieldLabel>
                  <Input
                    inputMode="decimal"
                    disabled={disabled}
                    value={money.amount}
                    onValueChange={(next) => set(field.key, { ...money, amount: next })}
                    placeholder="0"
                    className="control tabular-nums"
                  />
                </Field>
                <Choice
                  label="Currency"
                  id={`currency-${field.key}`}
                  value={money.currency}
                  options={CURRENCIES.map((one) => ({ value: one, label: one }))}
                  onChange={(next) => set(field.key, { ...money, currency: next })}
                />
                {help && <div className="col-span-2 -mt-1">{help}</div>}
              </div>
            );
          }
          case "party":
            return (
              <div key={field.key}>
                <Choice
                  label={label}
                  id={`party-${field.key}`}
                  value={typeof value === "string" ? value : ""}
                  placeholder="Choose a party"
                  options={(parties.data ?? []).map((one) => ({
                    value: one.id,
                    label: one.countryName ? `${one.name} · ${one.countryName}` : one.name,
                  }))}
                  onChange={(next) => set(field.key, next)}
                />
                {help}
              </div>
            );
          case "company_fact":
            return (
              <div key={field.key}>
                <span className="label">{field.label}</span>
                <p className="m-0 flex min-h-12 items-center rounded-[var(--bw-radius-control)] bg-[rgb(20_20_22/0.04)] px-4 text-[15px] text-muted">
                  {facts?.[field.fact ?? field.key] || "From Records → Legal profile"}
                </p>
              </div>
            );
          default:
            return (
              <Field key={field.key}>
                <FieldLabel className="label">{label}</FieldLabel>
                <Input
                  disabled={disabled}
                  value={typeof value === "string" ? value : ""}
                  onValueChange={(next) => set(field.key, next)}
                  className="control"
                />
                {help}
              </Field>
            );
        }
      })}
    </div>
  );
}

/** A PDF in a rounded frame, from a short-lived document link (docs/api.md, Document links). */
export function PdfFrame({ path, title }: { path: string | undefined; title: string }) {
  return (
    <div className="glass glass-card flex min-h-[520px] flex-col overflow-hidden p-2">
      {path ? (
        <iframe
          title={title}
          src={path}
          referrerPolicy="no-referrer"
          className="min-h-[640px] w-full flex-1 rounded-[22px] border-0 bg-white"
        />
      ) : (
        <div className="grid flex-1 place-items-center text-[15px] text-muted">
          Rendering the PDF…
        </div>
      )}
    </div>
  );
}

/** A hash shortened for reading, with the whole of it on hover. */
export function Hash({ value }: { value: string }) {
  return (
    <code
      title={value}
      className="rounded-[10px] bg-[rgb(20_20_22/0.05)] px-2 py-0.5 font-mono text-[12px] text-muted"
    >
      {value.slice(0, 12)}…{value.slice(-6)}
    </code>
  );
}

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
export const formatWhen = (date: Date) => when.format(date);

/** Typed name and consent: the signature, with the time and address the server records. */
export function SignForm({
  title,
  onSign,
  onCancel,
}: {
  title: string;
  onSign: (typedName: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  return (
    <form
      aria-label={title}
      className="glass glass-card flex flex-col gap-4 p-6"
      onSubmit={(event) => event.preventDefault()}
    >
      <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">{title}</h2>
      <Field>
        <FieldLabel className="label">Type your full name</FieldLabel>
        <Input
          required
          maxLength={120}
          value={name}
          onValueChange={(next) => setName(next)}
          className="control font-serif text-[18px] italic"
          placeholder="Your name"
        />
      </Field>
      <label className="flex cursor-pointer items-start gap-3 text-[15px]">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          className="mt-1 size-5 flex-none accent-[var(--bw-ink)]"
        />
        <span>
          I agree to sign this document electronically, and that my typed name is my signature. The
          time and the address I sign from are recorded with it.
        </span>
      </label>
      <div className="flex items-center justify-end gap-3">
        {onCancel && (
          <button type="button" className="btn btn-glass" onClick={onCancel}>
            Cancel
          </button>
        )}
        <SubmitButton
          className="btn btn-accent"
          disabled={!consent || name.trim().length < 2}
          onSubmit={() => onSign(name.trim())}
        >
          Sign
        </SubmitButton>
      </div>
    </form>
  );
}

/** A button that runs an action outside a form, and stays pending while it runs. */
export function ActionButton({
  children,
  onClick,
  className = "btn btn-glass",
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => Promise<void>;
  className?: string;
  disabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={disabled || pending}
      aria-busy={pending}
      onClick={() => {
        setPending(true);
        void onClick().finally(() => setPending(false));
      }}
    >
      {pending && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function DocumentCard({
  title,
  children,
  aside,
  headingRef,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <section aria-label={title} className="glass glass-card flex flex-col gap-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className="m-0 mr-auto text-[20px] font-bold tracking-[-0.02em]"
        >
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
