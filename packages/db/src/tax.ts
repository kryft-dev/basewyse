// Tax as data (CONTEXT.md, Tax pack): what one country's rules mean for an agency's ledger, kept
// as data so a change in the law is a change here, not in code. Pakistan's pack ships first.
//
// NOT TAX ADVICE. Rates change every year with the Finance Act and differ by who is paid and what
// for. These are starting points for an agency to check with its own accountant, dated so it is
// clear how old they are. A workspace can always enter the amount actually withheld or paid.
//
// This file has no imports, so the web app, the phone app, the API and the tests share it.

/** Whether a party is on the tax authority's active taxpayer list, which sets the rate. */
export const FILER_STATUSES = ["filer", "non_filer"] as const;
export type FilerStatus = (typeof FILER_STATUSES)[number];

export interface WithholdingRule {
  code: string;
  label: string;
  /** The law it comes from, as people there call it. */
  section: string;
  /** Percent, as a decimal string, by the payee's filer status. */
  rates: Record<FilerStatus, string>;
}

export interface FeeTax {
  code: string;
  label: string;
  /** Percent of the fee it is charged on. */
  rate: string;
  /** The chart account it posts to (packages/db/src/charts.ts). */
  account: string;
  /** An asset claimable later, or an expense that is simply a cost. */
  claimable: boolean;
}

export interface CalendarDuty {
  key: string;
  label: string;
  /** Every month on `day` (of the month after the one it is for), or every year on a date. */
  when:
    | { every: "month"; day: number }
    | { every: "quarter"; day: number }
    | { every: "year"; month: number; day: number };
}

export interface TaxPack {
  country: string;
  label: string;
  currency: string;
  /** The day these rates were last checked against the law. */
  checkedOn: string;
  notice: string;
  /** Withholding the agency deducts when it pays someone, by what it pays for. */
  withholding: ReadonlyArray<WithholdingRule>;
  /** Taxes charged on the agency's own card and bank fees. */
  feeTaxes: ReadonlyArray<FeeTax>;
  /** Cash payments above this are refused as a business expense: a warning, not a block. */
  cashLimit: { currency: string; minor: number; note: string };
  /** Tax withheld must be deposited by this day of the next month, against a challan. */
  depositDay: number;
  calendar: ReadonlyArray<CalendarDuty>;
}

const PAKISTAN: TaxPack = {
  country: "PK",
  label: "Pakistan",
  currency: "PKR",
  checkedOn: "2026-07-01",
  notice:
    "Not tax advice. Rates follow the Income Tax Ordinance 2001 and provincial sales tax laws as amended by the yearly Finance Act; check them with your tax adviser before relying on them.",
  withholding: [
    {
      code: "wht_services",
      label: "Services",
      section: "Section 153(1)(b)",
      rates: { filer: "10", non_filer: "20" },
    },
    {
      code: "wht_goods",
      label: "Goods",
      section: "Section 153(1)(a)",
      rates: { filer: "5.5", non_filer: "11" },
    },
    {
      code: "wht_contracts",
      label: "Contracts",
      section: "Section 153(1)(c)",
      rates: { filer: "7.5", non_filer: "15" },
    },
    {
      code: "wht_rent",
      label: "Rent",
      section: "Section 155",
      rates: { filer: "15", non_filer: "30" },
    },
  ],
  feeTaxes: [
    {
      code: "card_advance_tax",
      label: "Advance tax on card payments abroad",
      rate: "5",
      account: "advance_tax",
      claimable: true,
    },
    {
      code: "sales_tax",
      label: "Provincial sales tax on bank and card fees",
      rate: "15",
      account: "tax:sales_tax",
      claimable: false,
    },
    {
      code: "excise",
      label: "Federal excise duty",
      rate: "16",
      account: "tax:excise",
      claimable: false,
    },
  ],
  cashLimit: {
    currency: "PKR",
    minor: 25_000_000,
    note: "Expenses above PKR 250,000 paid other than through a bank are not deductible (Section 21(l)). Many agencies keep a lower limit of their own.",
  },
  depositDay: 15,
  calendar: [
    {
      key: "wht_deposit",
      label: "Deposit tax withheld last month",
      when: { every: "month", day: 15 },
    },
    {
      key: "wht_statement",
      label: "File the withholding statement for last quarter",
      when: { every: "quarter", day: 20 },
    },
    {
      key: "sales_tax_return",
      label: "File the sales tax return for last month, if registered",
      when: { every: "month", day: 18 },
    },
    {
      key: "return_aop",
      label: "File the income tax return of a partnership or person",
      when: { every: "year", month: 9, day: 30 },
    },
    {
      key: "return_company",
      label: "File the income tax return of a company",
      when: { every: "year", month: 12, day: 31 },
    },
  ],
};

export const TAX_PACKS = { PK: PAKISTAN } as const satisfies Readonly<Record<string, TaxPack>>;
export type TaxCountry = keyof typeof TAX_PACKS;

const PACKS = new Map<string, TaxPack>(Object.entries(TAX_PACKS));

export const taxPackOf = (country: string | null | undefined): TaxPack | null =>
  (country ? PACKS.get(country) : undefined) ?? null;

/** `percent` of an amount in minor units, rounded half away from zero. */
export function percentOf(amountMinor: number, percent: string): number {
  const [whole, fraction = ""] = percent.split(".");
  const scaled = Number(whole) * 10_000 + Number(fraction.padEnd(4, "0").slice(0, 4));
  return Math.round((amountMinor * scaled) / 1_000_000);
}

/** The duties falling due from `from` for `months` months, each with the day it is due. */
export function dutiesDue(pack: TaxPack, from: string, months: number) {
  const start = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  const due: Array<{ key: string; label: string; dueOn: string }> = [];
  for (let step = 0; step < months; step += 1) {
    const at = new Date(start);
    at.setUTCMonth(start.getUTCMonth() + step);
    const year = at.getUTCFullYear();
    const month = at.getUTCMonth() + 1;
    for (const duty of pack.calendar) {
      const { when } = duty;
      const fits =
        when.every === "month" ||
        (when.every === "quarter" && [1, 4, 7, 10].includes(month)) ||
        (when.every === "year" && when.month === month);
      if (!fits) {
        continue;
      }
      const dueOn = `${year}-${String(month).padStart(2, "0")}-${String(when.day).padStart(2, "0")}`;
      if (dueOn >= from) {
        due.push({ key: duty.key, label: duty.label, dueOn });
      }
    }
  }
  return due.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}
