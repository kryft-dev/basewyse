// Charts for the finance dashboard: plain SVG, rounded everywhere (ADR 0013), labelled for
// screen readers, and readable without colour alone (values are written beside the marks).
import { formatMoney } from "./deals.tsx";

// Monochrome (docs/decisions/2026-12-05-glass-mono-look.md): income is ink, expenses a lighter ink.
const INCOME = "var(--bw-ink)";
const EXPENSE = "rgb(var(--bw-fg-rgb) / 0.3)";
const TARGET = "rgb(var(--bw-fg-rgb) / 0.35)";

const short = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString(undefined, { month: "short", timeZone: "UTC" });

/** A compact amount for axis labels: 1.2M, 340k. */
function compact(minor: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, {
      notation: "compact",
      maximumFractionDigits: 1,
      style: "currency",
      currency,
    }).format(minor / 100);
  } catch {
    return String(Math.round(minor / 100));
  }
}

/** Income and expenses side by side for each month, with the profit written under. */
export function MonthBars({
  months,
  currency,
}: {
  months: ReadonlyArray<{
    month: string;
    incomeMinor: number;
    expensesMinor: number;
    profitMinor: number;
  }>;
  currency: string;
}) {
  const width = 720;
  const height = 220;
  const top = 16;
  const bottom = 40;
  const max = Math.max(1, ...months.flatMap((one) => [one.incomeMinor, one.expensesMinor]));
  const slot = width / Math.max(1, months.length);
  const bar = Math.min(18, slot / 3);
  const scale = (value: number) => (Math.max(0, value) / max) * (height - top - bottom);
  const label = months
    .map(
      (one) =>
        `${short(one.month)}: income ${formatMoney(one.incomeMinor, currency)}, expenses ${formatMoney(one.expensesMinor, currency)}`,
    )
    .join("; ");
  return (
    <figure className="m-0 flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Income and expenses by month. ${label}`}
        className="h-auto w-full"
      >
        {[0.25, 0.5, 0.75, 1].map((step) => (
          <line
            key={step}
            x1={0}
            x2={width}
            y1={height - bottom - step * (height - top - bottom)}
            y2={height - bottom - step * (height - top - bottom)}
            stroke="rgb(var(--bw-fg-rgb) / 0.07)"
            strokeDasharray="3 5"
          />
        ))}
        <text x={4} y={top + 2} fontSize={11} fill="rgb(var(--bw-fg-rgb) / 0.55)">
          {compact(max, currency)}
        </text>
        {months.map((one, index) => {
          const x = index * slot + slot / 2;
          const inHeight = scale(one.incomeMinor);
          const outHeight = scale(one.expensesMinor);
          return (
            <g key={one.month}>
              <rect
                x={x - bar - 2}
                y={height - bottom - inHeight}
                width={bar}
                height={Math.max(inHeight, 2)}
                rx={Math.min(6, bar / 2)}
                fill={INCOME}
              />
              <rect
                x={x + 2}
                y={height - bottom - outHeight}
                width={bar}
                height={Math.max(outHeight, 2)}
                rx={Math.min(6, bar / 2)}
                fill={EXPENSE}
              />
              <text
                x={x}
                y={height - bottom + 16}
                fontSize={11}
                textAnchor="middle"
                fill="rgb(var(--bw-fg-rgb) / 0.6)"
              >
                {short(one.month)}
              </text>
              <text
                x={x}
                y={height - bottom + 31}
                fontSize={10}
                textAnchor="middle"
                fontWeight={600}
                fill={one.profitMinor < 0 ? "var(--bw-bad-ink)" : "var(--bw-good-ink)"}
              >
                {one.profitMinor === 0 ? "" : compact(one.profitMinor, currency)}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap gap-4 px-1 text-[13px] text-muted">
        <Key color={INCOME} label="Income" />
        <Key color={EXPENSE} label="Expenses" />
        <span>Profit under each month</span>
      </figcaption>
    </figure>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className="inline-block size-2.5 rounded-full"
        style={{ background: color }}
      />
      {label}
    </span>
  );
}

/** Gross revenue so far this year against the target's even pace, month by month, cumulative. */
export function TargetChart({
  months,
  targetMinor,
  currency,
  upTo,
}: {
  /** The last month with actuals to draw, 0 for January. */
  upTo: number;
  months: ReadonlyArray<number>;
  targetMinor: number | null;
  currency: string;
}) {
  const width = 720;
  const height = 200;
  const pad = 24;
  const cumulative: Array<number> = [];
  for (const one of months) {
    cumulative.push((cumulative.at(-1) ?? 0) + one);
  }
  const max = Math.max(1, targetMinor ?? 0, ...cumulative);
  const x = (index: number) => pad + (index / 11) * (width - pad * 2);
  const y = (value: number) => height - pad - (value / max) * (height - pad * 2);
  const now = Math.min(11, Math.max(0, upTo));
  const actual = cumulative
    .slice(0, now + 1)
    .map((value, index) => `${x(index)},${y(value)}`)
    .join(" ");
  return (
    <figure className="m-0 flex flex-col gap-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Gross revenue so far: ${formatMoney(cumulative[now] ?? 0, currency)}${targetMinor ? ` of a ${formatMoney(targetMinor, currency)} target` : ""}.`}
        className="h-auto w-full"
      >
        {targetMinor !== null && (
          <line
            x1={x(0)}
            y1={y(targetMinor / 12)}
            x2={x(11)}
            y2={y(targetMinor)}
            stroke={TARGET}
            strokeWidth={2}
            strokeDasharray="6 6"
            strokeLinecap="round"
          />
        )}
        <polyline
          points={actual}
          fill="none"
          stroke={INCOME}
          strokeWidth={4}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {cumulative.slice(0, now + 1).map((value, index) => (
          <circle
            key={index}
            cx={x(index)}
            cy={y(value)}
            r={4.5}
            fill="var(--bw-surface)"
            stroke={INCOME}
            strokeWidth={2.5}
          />
        ))}
        {Array.from({ length: 12 }, (_one, index) => (
          <text
            key={index}
            x={x(index)}
            y={height - 4}
            fontSize={11}
            textAnchor="middle"
            fill="rgb(var(--bw-fg-rgb) / 0.55)"
          >
            {new Date(Date.UTC(2000, index, 1)).toLocaleString(undefined, {
              month: "narrow",
              timeZone: "UTC",
            })}
          </text>
        ))}
      </svg>
      <figcaption className="flex flex-wrap gap-4 px-1 text-[13px] text-muted">
        <Key color={INCOME} label="Gross revenue, cumulative" />
        {targetMinor !== null && <Key color={TARGET} label="Even pace to the target" />}
      </figcaption>
    </figure>
  );
}

/** One rounded bar split into parts, each labelled with its value. */
export function SplitBar({
  parts,
  currency,
  label,
}: {
  parts: ReadonlyArray<{ label: string; minor: number; color: string }>;
  currency: string;
  label: string;
}) {
  const total = parts.reduce((sum, one) => sum + Math.max(0, one.minor), 0);
  return (
    <figure className="m-0 flex flex-col gap-3">
      <div
        role="img"
        aria-label={`${label}: ${parts.map((one) => `${one.label} ${formatMoney(one.minor, currency)}`).join(", ")}`}
        className="flex h-5 w-full overflow-hidden rounded-full bg-[rgb(var(--bw-fg-rgb)/0.06)]"
      >
        {total > 0 &&
          parts
            .filter((one) => one.minor > 0)
            .map((one) => (
              <span
                key={one.label}
                style={{ width: `${(one.minor / total) * 100}%`, background: one.color }}
                className="h-full first:rounded-l-full last:rounded-r-full"
              />
            ))}
      </div>
      <figcaption className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-5">
        {parts.map((one) => (
          <span key={one.label} className="flex flex-col">
            <span className="inline-flex items-center gap-1.5 text-muted">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-full"
                style={{ background: one.color }}
              />
              {one.label}
            </span>
            <span className="font-semibold tabular-nums" suppressHydrationWarning>
              {formatMoney(one.minor, currency)}
            </span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Receivables aging, from not yet due to the oldest: status colours, from good through waiting to bad. */
export const AGING_COLORS = [
  "rgb(var(--bw-good-rgb))",
  "rgb(var(--bw-wait-rgb))",
  "color-mix(in oklab, rgb(var(--bw-wait-rgb)), rgb(var(--bw-bad-rgb)))",
  "rgb(var(--bw-bad-rgb))",
  "var(--bw-bad-ink)",
] as const;
