// What every Finance page shares (docs/ux/README.md section 9, "Receivables and invoices",
// "Ledger and statements"): the thread with the dashboard's pages as siblings, money in each
// currency's own digits, the period picker, the form dialog and its fields, and the loading and
// error states. Tables follow the list rules: one line per row, mono figures right-aligned.
import { minorDigitsOf } from "@basewyse/db/currencies";
import type { Permission } from "@basewyse/db/permissions";
import { useQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";

import { DASHBOARDS } from "#/lib/dashboards.ts";
import { useKeys } from "#/lib/keys/index.ts";
import { orpc } from "#/lib/orpc.ts";
import { can, canAny } from "#/lib/session.ts";
import { Button } from "#/ui/button.tsx";
import { Scrim } from "#/ui/floating.tsx";
import { Glyph } from "#/ui/icons.tsx";
import type { GlyphName } from "#/ui/icons.tsx";
import { Keys } from "#/ui/kbd.tsx";
import { openPicker } from "#/ui/menu.tsx";
import type { PickerOption } from "#/ui/menu.tsx";
import { Thread } from "#/ui/thread.tsx";
import type { ThreadStepData } from "#/ui/thread.tsx";

// ---- Who may ------------------------------------------------------------------------------------

/** The signed-in member's Finance permissions: `may("ledger.post")`. */
export function useMay() {
  const { me } = useRouteContext({ from: "/_app" });
  return {
    me,
    may: (permission: Permission) => can(me, permission),
    mayAny: (permissions: ReadonlyArray<Permission>) => canAny(me, permissions),
  };
}

// ---- Money ------------------------------------------------------------------------------------

const formats = new Map<string, Intl.NumberFormat>();

/**
 * Minor units in their currency's own digits: `amount(480000, "USD")` is "$4,800.00", `whole`
 * drops the cents, `compact` shortens for legends ("$4.8k"), `plain` leaves the symbol off for
 * table cells under a currency heading ("4,800.00").
 */
export function amount(
  minor: number,
  currency: string,
  {
    whole = false,
    compact = false,
    plain = false,
  }: { whole?: boolean; compact?: boolean; plain?: boolean } = {},
): string {
  const digits = minorDigitsOf(currency);
  // Nothing is never "-$0": a negative zero, or a few cents rounded away, reads as zero.
  const exact = minor / 10 ** digits;
  const major = Math.abs(whole ? Math.round(exact) : exact) === 0 ? 0 : exact;
  if (compact && Math.abs(major) >= 1000) {
    const [value, suffix] =
      Math.abs(major) >= 1_000_000 ? [major / 1_000_000, "m"] : [major / 1000, "k"];
    const symbol = plain ? "" : (format(currency, 0, false).formatToParts(0)[0]?.value ?? "");
    const shown = Math.abs(value)
      .toFixed(Math.abs(value) >= 100 ? 0 : 1)
      .replace(/\.0$/, "");
    return `${value < 0 ? "-" : ""}${/^[A-Z]/.test(symbol) ? `${symbol} ` : symbol}${shown}${suffix}`;
  }
  return format(currency, whole ? 0 : digits, plain).format(major);
}

function format(currency: string, digits: number, plain: boolean) {
  const key = `${currency}:${digits}:${plain}`;
  let one = formats.get(key);
  if (!one) {
    try {
      const options: Intl.NumberFormatOptions = {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      };
      if (!plain) {
        options.style = "currency";
        options.currency = currency;
      }
      one = new Intl.NumberFormat("en-US", options);
    } catch {
      one = new Intl.NumberFormat("en-US", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
    }
    formats.set(key, one);
  }
  return one;
}

/** Sums kept apart by currency, joined: "$4,800 + €900", or `empty` when there is none. */
export function sums(
  rows: ReadonlyArray<{ currency: string; minor: number }>,
  { whole = true, empty = "" }: { whole?: boolean; empty?: string } = {},
) {
  const by = new Map<string, number>();
  for (const one of rows) {
    by.set(one.currency, (by.get(one.currency) ?? 0) + one.minor);
  }
  const shown = [...by]
    .filter(([, minor]) => minor !== 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, minor]) => amount(minor, currency, { whole }));
  return shown.length > 0 ? shown.join(" + ") : empty;
}

/** What someone typed as money, in minor units; null when it is not a number at or above zero. */
export function toMinor(text: string, currency: string): number | null {
  const cleaned = text.replaceAll(/[\s,]/g, "");
  if (cleaned === "" || !/^\d*\.?\d*$/.test(cleaned)) {
    return null;
  }
  const value = Number(cleaned);
  return Number.isFinite(value) ? Math.round(value * 10 ** minorDigitsOf(currency)) : null;
}

/** Minor units as a person would type them back: "4800", "12.5". */
export const toMajorText = (minor: number, currency: string) =>
  String(minor / 10 ** minorDigitsOf(currency));

/** The workspace's books: base and reporting currency, whether anything is posted. */
export function useBooks() {
  const settings = useQuery(orpc.finance.settings.queryOptions());
  return {
    base: settings.data?.baseCurrency ?? "USD",
    reporting: settings.data?.reportingCurrency ?? settings.data?.baseCurrency ?? "USD",
    settings: settings.data,
  };
}

// ---- Accounts ---------------------------------------------------------------------------------

/** The kinds in chart order, as the first part of an account's stored path names them. */
export const ACCOUNT_KINDS: ReadonlyArray<string> = [
  "Assets",
  "Liabilities",
  "Equity",
  "Income",
  "Expenses",
];

/** An account's levels, top first: "Assets:Receivable:Summit" is ["Assets", "Receivable", "Summit"]. */
export const accountLevels = (path: string): ReadonlyArray<string> => path.split(":");

/**
 * An account as one line of text, for toasts, picker labels, aria and plain cells: its levels
 * joined by a chevron ("Assets › Receivable › Summit Travel Collective"). The API keeps each
 * account's place as a ledger-cli colon path; the UI never shows the colons.
 */
export const accountLabel = (path: string) => accountLevels(path).join(" › ");

/**
 * An account inline, as a breadcrumb: each level with a small chevron between, the parents muted
 * and the account's own name in full ink. When space is tight the parents truncate first.
 */
export function AccountPath({ path, wrap = false }: { path: string; wrap?: boolean }) {
  const levels = accountLevels(path);
  const parents = levels.slice(0, -1).map((level, index) => (
    <span key={index}>
      {level}
      <Glyph name="chevronRight" size={10} className="ml-1 inline align-[-1px]" />
    </span>
  ));
  if (wrap) {
    // A roomy place (the entry peek) lets the line break between levels instead.
    return (
      <span>
        {levels.slice(0, -1).map((level, index) => (
          <span key={index} className="text-faint">
            {level}
            <Glyph name="chevronRight" size={10} className="mx-1 inline align-[-1px]" />
          </span>
        ))}
        <span className="text-ink">{levels.at(-1)}</span>
      </span>
    );
  }
  // On one line the parents give way first, down to an ellipsis, before the name truncates.
  return (
    <span className="inline-flex max-w-full min-w-0 items-baseline gap-1 align-bottom">
      {parents.length > 0 && <span className="min-w-0 truncate text-faint">{parents}</span>}
      <span className="max-w-full shrink-0 truncate text-ink">{levels.at(-1)}</span>
    </span>
  );
}

/** An account option from `accountOptions` shown in a field: `<ChoiceField render={accountChoice}>`. */
export const accountChoice = (option: PickerOption<string>) => (
  <AccountPath path={(option.keywords ?? [option.label]).join(":")} />
);

/** Where an account's kind comes in the chart: assets first, expenses last. */
function kindOrder(path: string) {
  const at = ACCOUNT_KINDS.indexOf(accountLevels(path)[0]);
  return at < 0 ? ACCOUNT_KINDS.length : at;
}

/** Accounts as picker options in chart order, each as its breadcrumb, searchable by any level. */
export function accountOptions(
  accounts: ReadonlyArray<{ id: string; path: string }>,
): Array<PickerOption<string>> {
  return [...accounts]
    .sort((a, b) => kindOrder(a.path) - kindOrder(b.path) || a.path.localeCompare(b.path))
    .map((one) => ({
      value: one.id,
      label: accountLabel(one.path),
      keywords: accountLevels(one.path),
    }));
}

/** Currencies to offer in a picker: the common ones, the workspace's own first. */
export const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "AED", "CAD", "AUD", "INR", "SAR"] as const;

// ---- Days -------------------------------------------------------------------------------------

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const DAY_YEAR = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const MONTH_YEAR = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** Today as the server keeps days: `YYYY-MM-DD`, UTC. */
export const todayIso = () => new Date().toISOString().slice(0, 10);

/** A `YYYY-MM-DD` day: "6 Dec", or "6 Dec 2025" in another year. */
export function shortDay(day: string | null | undefined): string {
  if (!day) {
    return "";
  }
  const date = new Date(`${day}T00:00:00Z`);
  return day.slice(0, 4) === todayIso().slice(0, 4) ? DAY.format(date) : DAY_YEAR.format(date);
}

/** "6 Dec 2026". */
export const fullDay = (day: string) => DAY_YEAR.format(new Date(`${day}T00:00:00Z`));

/** "2026-12" → "December 2026". */
export const monthName = (month: string) => MONTH_YEAR.format(new Date(`${month}-01T00:00:00Z`));

/** A day `days` away from `day` (today by default). */
export function addDays(days: number, day = todayIso()) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

// ---- The thread ---------------------------------------------------------------------------------

const FINANCE = DASHBOARDS.find((one) => one.key === "finance");

/** Finance › <page>, each step's menu listing the dashboard's other pages the member may open. */
export function FinanceThread({
  page,
  tail,
}: {
  /** The id of the dashboard page: "receivables", "ledger". */
  page: string;
  /** Steps after the page, such as the invoice open now. */
  tail?: ReadonlyArray<ThreadStepData>;
}) {
  const { me } = useMay();
  const pages = (FINANCE?.pages ?? []).filter(
    (one) => !one.needs || one.needs.some((need) => me.membership?.permissions.includes(need)),
  );
  const here = FINANCE?.pages.find((one) => one.id === page);
  const siblings = pages.map((one) => ({
    id: one.id,
    label: one.label,
    href: one.to,
    icon: <Glyph name={one.icon} />,
    current: one.id === page,
  }));
  const steps: Array<ThreadStepData> = [
    { label: "Finance", icon: <Glyph name="overview" />, href: pages[0]?.to, siblings },
  ];
  if (here) {
    steps.push({
      label: here.label,
      icon: <Glyph name={here.icon} />,
      href: tail?.length ? here.to : undefined,
      current: !tail?.length,
      siblings: tail?.length ? undefined : siblings,
    });
  }
  steps.push(...(tail ?? []));
  return <Thread steps={steps} />;
}

// ---- States ------------------------------------------------------------------------------------

/** The first load of a table: quiet bars where rows will be, never a spinner. */
export function TableSkeleton({ rows = 8, figure = false }: { rows?: number; figure?: boolean }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="px-[22px] pt-4">
      {figure && (
        <div className="mb-6 flex flex-col gap-2.5">
          <span className="h-9 w-48 rounded-[10px] bg-tint" />
          <span className="h-3 w-64 rounded-full bg-hover" />
        </div>
      )}
      {Array.from({ length: rows }, (_one, index) => (
        <div key={index} className="flex h-[38px] items-center gap-3">
          <span className="h-3 w-14 rounded-full bg-hover" />
          <span
            className="h-3 rounded-full bg-tint"
            style={{ width: `${26 + ((index * 19) % 34)}%` }}
          />
          <span className="ml-auto h-3 w-20 rounded-full bg-hover" />
        </div>
      ))}
    </div>
  );
}

/** What the server said, or `fallback`. */
export function messageOf(error: unknown, fallback: string) {
  return error instanceof Error && error.message && !/^(fetch|network)/i.test(error.message)
    ? error.message
    : fallback;
}

// ---- The period picker -----------------------------------------------------------------------------

export interface Period {
  from: string;
  to: string;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The periods a statement offers, ending today or at the end of the last whole one. */
export function periodPresets(today = todayIso()) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const q = Math.floor(m / 3) * 3;
  return [
    { id: "month", label: "This month", from: iso(new Date(Date.UTC(y, m, 1))), to: today },
    {
      id: "last-month",
      label: "Last month",
      from: iso(new Date(Date.UTC(y, m - 1, 1))),
      to: iso(new Date(Date.UTC(y, m, 0))),
    },
    { id: "quarter", label: "This quarter", from: iso(new Date(Date.UTC(y, q, 1))), to: today },
    {
      id: "last-quarter",
      label: "Last quarter",
      from: iso(new Date(Date.UTC(y, q - 3, 1))),
      to: iso(new Date(Date.UTC(y, q, 0))),
    },
    { id: "year", label: "This year", from: `${y}-01-01`, to: today },
    { id: "last-year", label: "Last year", from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
  ] as const;
}

/** The period of the same length just before `period`, for the comparison column. */
export function previousPeriod(period: Period): Period {
  const from = Date.parse(`${period.from}T00:00:00Z`);
  const to = Date.parse(`${period.to}T00:00:00Z`);
  const fromDate = new Date(from);
  const toDate = new Date(to);
  // A run of whole months compares with the same run of months before it.
  const wholeMonths =
    fromDate.getUTCDate() === 1 &&
    (new Date(to + 86_400_000).getUTCDate() === 1 || period.to === todayIso());
  if (wholeMonths) {
    const months =
      (toDate.getUTCFullYear() - fromDate.getUTCFullYear()) * 12 +
      toDate.getUTCMonth() -
      fromDate.getUTCMonth() +
      1;
    const start = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth() - months, 1));
    const sameDay = new Date(
      Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth() - months, toDate.getUTCDate()),
    );
    const endOfMonth = new Date(Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), 0));
    return { from: iso(start), to: iso(sameDay < endOfMonth ? sameDay : endOfMonth) };
  }
  const days = Math.round((to - from) / 86_400_000) + 1;
  return { from: iso(new Date(from - days * 86_400_000)), to: iso(new Date(from - 86_400_000)) };
}

/** "1 Jan – 6 Dec 2026", or "As of 6 Dec 2026". */
export function periodWords(period: { from?: string | null; to: string }) {
  if (!period.from) {
    return `As of ${fullDay(period.to)}`;
  }
  const preset = periodPresets().find(
    (one) => one.from === period.from && one.to === period.to,
  )?.label;
  const range = `${shortDay(period.from)} – ${fullDay(period.to)}`;
  return preset ? `${preset} · ${range}` : range;
}

/**
 * The period picker: a capsule saying the period; it opens the presets and "Custom…", which asks
 * for the two days. `asOf` pickers ask for one day.
 */
export function PeriodButton({
  value,
  onChange,
  asOf = false,
  keys = "shift+p",
}: {
  value: Period;
  onChange: (period: Period) => void;
  asOf?: boolean;
  keys?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const customRef = useRef<{ open: () => void }>(null);
  const presets = periodPresets();
  const open = () => {
    if (!ref.current) {
      return;
    }
    const options: Array<PickerOption<string>> = [
      ...(asOf
        ? [
            { value: "today", label: "Today", hint: shortDay(todayIso()) },
            ...presets
              .filter((one) => one.id === "last-month" || one.id === "last-year")
              .map((one) => ({
                value: one.id,
                label: `End of ${one.label.toLowerCase()}`,
                hint: shortDay(one.to),
              })),
          ]
        : presets.map((one) => ({ value: one.id, label: one.label, hint: shortDay(one.from) }))),
      { value: "custom", label: asOf ? "Another day…" : "Custom…" },
    ];
    openPicker({
      anchor: ref.current,
      title: asOf ? "As of" : "Period",
      options,
      onSelect: (id) => {
        if (id === "custom") {
          requestAnimationFrame(() => customRef.current?.open());
          return;
        }
        if (id === "today") {
          onChange({ from: value.from, to: todayIso() });
          return;
        }
        const preset = presets.find((one) => one.id === id);
        if (preset) {
          onChange(asOf ? { from: value.from, to: preset.to } : preset);
        }
      },
    });
  };
  useKeys([
    {
      id: "finance.period",
      keys,
      title: asOf ? "Change the day" : "Change the period",
      group: "View",
      icon: <Glyph name="clock" size={14} />,
      run: open,
    },
  ]);
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={open}
        className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border-0 bg-glass-strong px-3 font-[inherit] text-sm whitespace-nowrap text-ink shadow-[inset_0_0_0_1px_var(--color-line)] hover:bg-hover"
      >
        <Glyph name="clock" size={14} />
        <span suppressHydrationWarning>
          {asOf ? `As of ${fullDay(value.to)}` : periodWords(value)}
        </span>
        <span className="max-md:hidden">
          <Keys combo={keys} />
        </span>
      </button>
      <CustomPeriod ref={customRef} value={value} asOf={asOf} onChange={onChange} />
    </>
  );
}

const CustomPeriod = forwardRef<
  { open: () => void },
  { value: Period; asOf: boolean; onChange: (period: Period) => void }
>(function CustomPeriod({ value, asOf, onChange }, ref) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from);
  const [to, setTo] = useState(value.to);
  useImperativeHandle(ref, () => ({
    open: () => {
      setFrom(value.from);
      setTo(value.to);
      setOpen(true);
    },
  }));
  if (!open) {
    return null;
  }
  return (
    <FormDialog
      title={asOf ? "As of which day" : "Custom period"}
      onClose={() => setOpen(false)}
      submit="Show"
      onSubmit={() => {
        if (!asOf && from > to) {
          return "The period starts after it ends.";
        }
        onChange({ from: asOf ? value.from : from, to });
        setOpen(false);
        return null;
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        {!asOf && <TextField label="From" type="date" value={from} onChange={setFrom} required />}
        <TextField label={asOf ? "Day" : "To"} type="date" value={to} onChange={setTo} required />
      </div>
    </FormDialog>
  );
});

// ---- The form dialog and its fields -----------------------------------------------------------------

/**
 * A form floating over the page in strong glass: a title, the fields, and one primary button
 * that ⌘Enter also presses. Esc or a click outside cancels. `onSubmit` returns a reason to show
 * when it cannot go ahead, or a promise of one.
 */
export function FormDialog({
  title,
  sub,
  onClose,
  onSubmit,
  submit,
  tone = "primary",
  children,
  busy = false,
  wide = false,
}: {
  title: string;
  sub?: ReactNode;
  onClose: () => void;
  onSubmit: () => string | null | Promise<string | null>;
  /** The primary button's words: "Record payment". */
  submit: string;
  tone?: "primary" | "danger";
  children?: ReactNode;
  busy?: boolean;
  wide?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const titleId = useId();
  useEffect(() => {
    // The first field takes focus, so typing starts at once.
    const first = form.current?.querySelector<HTMLElement>(
      "input:not([type=hidden]):not([disabled]), textarea, button[data-field]",
    );
    (first ?? form.current?.querySelector<HTMLElement>("[data-dialog-cancel]"))?.focus();
  }, []);
  const go = async (event?: FormEvent) => {
    event?.preventDefault();
    if (working || busy) {
      return;
    }
    setError(null);
    setWorking(true);
    try {
      const problem = await onSubmit();
      if (problem) {
        setError(problem);
      }
    } catch (error_) {
      setError(messageOf(error_, "That didn't work. Try again."));
    } finally {
      setWorking(false);
    }
  };
  return (
    <Scrim onClose={onClose} label={title}>
      <form
        ref={form}
        className="bw-float bw-dialog"
        data-wide={wide ? "" : undefined}
        aria-labelledby={titleId}
        onSubmit={(event) => void go(event)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            void go(event);
          }
        }}
      >
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="m-0 text-lg leading-tight font-semibold tracking-[-0.015em]"
            >
              {title}
            </h2>
            {sub && <p className="mt-1 mb-0 text-sm text-muted">{sub}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel"
            data-dialog-cancel
            className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-muted hover:text-ink"
          >
            <Keys combo="escape" />
          </button>
        </header>
        {children && <div className="flex flex-col gap-3.5">{children}</div>}
        {error && (
          <p role="alert" className="m-0 text-sm text-bad">
            {error}
          </p>
        )}
        <footer className="flex items-center justify-end gap-2">
          <Button tone="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button tone={tone} submit keys="mod+enter" disabled={working || busy}>
            {working ? `${submit}…` : submit}
          </Button>
        </footer>
      </form>
    </Scrim>
  );
}

/** A labelled text, date or number field. */
export function TextField({
  label,
  value,
  onChange,
  hint,
  className = "",
  ...rest
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  className?: string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return (
    <label className={`flex min-w-0 flex-col gap-1.5 text-sm text-muted ${className}`}>
      {label}
      <input
        {...rest}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="bw-input"
      />
      {hint && <span className="text-xs text-faint">{hint}</span>}
    </label>
  );
}

/** A labelled choice from a short list: a field-shaped button opening a picker. */
export function ChoiceField<V extends string>({
  label,
  value,
  options,
  onChange,
  placeholder = "Choose…",
  render,
}: {
  label: string;
  value: V | null;
  options: ReadonlyArray<PickerOption<V>>;
  onChange: (value: V) => void;
  placeholder?: string;
  /** How the chosen option shows in the field, when not as its plain label. */
  render?: (option: PickerOption<V>) => ReactNode;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const current = options.find((one) => one.value === value);
  const open = () =>
    ref.current &&
    openPicker({
      anchor: ref.current,
      title: label,
      options,
      value,
      numbered: options.length <= 9,
      onSelect: onChange,
    });
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-sm text-muted">
      <span>{label}</span>
      <button
        ref={ref}
        type="button"
        data-field
        className="bw-input flex cursor-pointer items-center gap-2 text-left"
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            open();
          }
        }}
        aria-label={`${label}: ${current?.label ?? "none"}`}
      >
        {current?.icon}
        <span className={`min-w-0 flex-1 truncate ${current ? "text-ink" : "text-faint"}`}>
          {current ? (render ? render(current) : current.label) : placeholder}
        </span>
        <Glyph name="chevronUpDown" size={14} />
      </button>
    </div>
  );
}

/** A glyph for a Finance thing in a menu or command. */
export const icon = (name: GlyphName) => <Glyph name={name} size={14} />;
