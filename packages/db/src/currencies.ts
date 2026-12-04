// Currencies and exchange rates (docs/adr/0001-double-entry-ledger-under-the-money-documents.md,
// amended for base currency). Amounts are integer minor units; a rate is how many units of the
// workspace's base currency one unit of another currency is worth, as a decimal string, so it is
// never rounded on the way in. Converting is exact integer arithmetic, rounded once, half away
// from zero.
//
// This file has no imports, so the web app, the phone app, the API and the tests share it.

/** An ISO 4217 code: three capital letters. */
export const CURRENCY_CODE = /^[A-Z]{3}$/;

/** Currencies offered first in pickers. Any ISO code is accepted. */
export const COMMON_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "PKR",
  "AED",
  "CAD",
  "AUD",
  "INR",
  "SAR",
] as const;

const digitsCache = new Map<string, number>();

/**
 * ISO 4217's exponents where they are not 2. Browsers' number formatting follows CLDR instead,
 * which shows some currencies (PKR among them) without decimals; the books follow ISO, so PKR
 * keeps its paisa as ledger-cli journals write them.
 */
const NOT_TWO = new Map<string, number>(
  Object.entries({
    BIF: 0,
    CLP: 0,
    DJF: 0,
    GNF: 0,
    ISK: 0,
    JPY: 0,
    KMF: 0,
    KRW: 0,
    PYG: 0,
    RWF: 0,
    UGX: 0,
    UYI: 0,
    VND: 0,
    VUV: 0,
    XAF: 0,
    XOF: 0,
    XPF: 0,
    BHD: 3,
    IQD: 3,
    JOD: 3,
    KWD: 3,
    LYD: 3,
    OMR: 3,
    TND: 3,
    CLF: 4,
    UYW: 4,
  }),
);

function lookUpDigits(currency: string): number {
  return NOT_TWO.get(currency) ?? 2;
}

/** How many minor units a currency has after the point: 2 for USD and PKR, 0 for JPY, 3 for KWD. */
export function minorDigitsOf(currency: string): number {
  const known = digitsCache.get(currency);
  if (known !== undefined) {
    return known;
  }
  const digits = lookUpDigits(currency);
  digitsCache.set(currency, digits);
  return digits;
}

/** A rate as typed: a positive decimal with up to ten places. */
export const RATE_PATTERN = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,10})?$/;

const RATE_SCALE = 10n ** 10n;

/** A decimal rate as an integer scaled by 10^10. */
function scaled(rate: string): bigint {
  const [whole, fraction = ""] = rate.split(".");
  return BigInt(whole) * RATE_SCALE + BigInt(fraction.padEnd(10, "0").slice(0, 10));
}

/** a / b rounded half away from zero, in integers. */
function divideRounded(a: bigint, b: bigint): bigint {
  const negative = a < 0n !== b < 0n;
  const x = a < 0n ? -a : a;
  const y = b < 0n ? -b : b;
  const q = (x * 2n + y) / (2n * y);
  return negative ? -q : q;
}

/**
 * `amountMinor` of `currency` in the base currency's minor units, at `rate` base per one unit.
 * Exact until the one rounding at the end.
 */
export function toBase(amountMinor: number, currency: string, base: string, rate: string): number {
  if (currency === base) {
    return amountMinor;
  }
  const from = minorDigitsOf(currency);
  const to = minorDigitsOf(base);
  const numerator = BigInt(amountMinor) * scaled(rate) * 10n ** BigInt(to);
  const denominator = 10n ** BigInt(from) * RATE_SCALE;
  return Number(divideRounded(numerator, denominator));
}

/**
 * `part` of a whole whose value is `whole` (in some unit) and worth `value` (in another), rounded:
 * value × part / whole. For settling part of an invoice at the base value it was booked at.
 */
export function proportion(value: number, part: number, whole: number): number {
  if (whole === 0) {
    return 0;
  }
  return Number(divideRounded(BigInt(value) * BigInt(part), BigInt(whole)));
}

/**
 * The rate two amounts imply, base per one unit of `currency`, to ten places: how a conversion's
 * rate is shown when it was recorded as the exact amount settled (ledger-cli's `@@`).
 */
export function impliedRate(
  amountMinor: number,
  currency: string,
  baseMinor: number,
  base: string,
): string {
  if (amountMinor === 0) {
    return "0";
  }
  const from = minorDigitsOf(currency);
  const to = minorDigitsOf(base);
  const numerator = BigInt(Math.abs(baseMinor)) * 10n ** BigInt(from) * RATE_SCALE;
  const denominator = BigInt(Math.abs(amountMinor)) * 10n ** BigInt(to);
  const value = divideRounded(numerator, denominator);
  const whole = value / RATE_SCALE;
  const fraction = (value % RATE_SCALE).toString().padStart(10, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

/** Minor units as a plain decimal, "1234.50", for exports and journals. */
export function minorToDecimal(amountMinor: number, currency: string): string {
  const digits = minorDigitsOf(currency);
  const negative = amountMinor < 0;
  const text = String(Math.abs(amountMinor)).padStart(digits + 1, "0");
  const whole = digits === 0 ? text : text.slice(0, -digits);
  const fraction = digits === 0 ? "" : `.${text.slice(-digits)}`;
  return `${negative ? "-" : ""}${whole}${fraction}`;
}

/**
 * A decimal as typed ("1,234.5", "-3015.87") in minor units, or null if it is not one or has more
 * places than the currency.
 */
export function decimalToMinor(text: string, currency: string): number | null {
  const clean = text.replaceAll(",", "").replaceAll("_", "").trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(clean);
  if (!match) {
    return null;
  }
  const digits = minorDigitsOf(currency);
  const fraction = match[3] ?? "";
  if (fraction.replace(/0+$/, "").length > digits) {
    return null;
  }
  const value = Number(
    BigInt(match[2]) * 10n ** BigInt(digits) +
      BigInt(fraction.padEnd(digits, "0").slice(0, digits) || "0"),
  );
  if (!Number.isSafeInteger(value)) {
    return null;
  }
  return match[1] === "-" ? -value : value;
}
