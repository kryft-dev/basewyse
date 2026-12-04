// Chart of accounts templates (CONTEXT.md, Account): what a workspace's chart starts from. Each
// account has a code the app finds it by (the same codes `accountFor` opens on its own, so a
// seeded chart and the app agree), a colon path, and its kind. A workspace may rename, move,
// add and archive accounts afterwards; seeding again only adds what is missing.
//
// This file has no imports, so the web app, the API and the tests share it.

export interface ChartAccount {
  code: string;
  path: string;
  name: string;
  kind: "asset" | "liability" | "equity" | "income" | "expense";
  cash?: boolean;
  sensitive?: boolean;
  receiptRequired?: boolean;
  deductible?: boolean;
  description?: string;
}

const AGENCY: ReadonlyArray<ChartAccount> = [
  { code: "bank", path: "Assets:Bank", name: "Bank", kind: "asset", cash: true },
  { code: "cash", path: "Assets:Cash", name: "Cash", kind: "asset", cash: true },
  {
    code: "wallet",
    path: "Assets:Platform balances",
    name: "Platform balances",
    kind: "asset",
    cash: true,
    description: "Money held by a marketplace, PayPal, Wise or a similar wallet.",
  },
  {
    code: "withholding_receivable",
    path: "Assets:Tax:Withheld by clients",
    name: "Tax withheld by clients",
    kind: "asset",
    description: "Tax clients deducted at source, claimable against the agency's own tax.",
  },
  { code: "deposits", path: "Assets:Deposits", name: "Deposits", kind: "asset" },
  { code: "payable", path: "Liabilities:Payable", name: "Payable", kind: "liability" },
  {
    code: "advances",
    path: "Liabilities:Customer advances",
    name: "Customer advances",
    kind: "liability",
  },
  {
    code: "commission_payable",
    path: "Liabilities:Commission payable",
    name: "Commission payable",
    kind: "liability",
  },
  {
    code: "withholding_payable",
    path: "Liabilities:Tax:Withholding",
    name: "Withholding tax payable",
    kind: "liability",
  },
  {
    code: "capital",
    path: "Equity:Capital",
    name: "Capital",
    kind: "equity",
    sensitive: true,
  },
  { code: "draws", path: "Equity:Draws", name: "Draws", kind: "equity", sensitive: true },
  {
    code: "retained",
    path: "Equity:Retained earnings",
    name: "Retained earnings",
    kind: "equity",
    sensitive: true,
  },
  { code: "income", path: "Income:Services", name: "Services", kind: "income" },
  { code: "income_products", path: "Income:Products", name: "Products", kind: "income" },
  { code: "income_other", path: "Income:Other", name: "Other income", kind: "income" },
  {
    code: "fx",
    path: "Income:Exchange gains and losses",
    name: "Exchange gains and losses",
    kind: "income",
  },
  {
    code: "exp:hosting",
    path: "Expenses:Hosting",
    name: "Hosting",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "exp:domains",
    path: "Expenses:Domains",
    name: "Domains",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "exp:software",
    path: "Expenses:Software",
    name: "Software and subscriptions",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "fees_platform",
    path: "Expenses:Fees:Platform",
    name: "Platform fees",
    kind: "expense",
  },
  {
    code: "fees_transaction",
    path: "Expenses:Fees:Transaction",
    name: "Transaction fees",
    kind: "expense",
  },
  {
    code: "exp:regulatory",
    path: "Expenses:Fees:Regulatory",
    name: "Regulatory fees",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "exp:legal",
    path: "Expenses:Legal",
    name: "Legal and professional",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "exp:marketing",
    path: "Expenses:Marketing",
    name: "Marketing",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "exp:office",
    path: "Expenses:Office",
    name: "Office",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "commission",
    path: "Expenses:Sales commission",
    name: "Sales commission",
    kind: "expense",
  },
  {
    code: "exp:contractors",
    path: "Expenses:Contractors",
    name: "Contractors",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "exp:travel",
    path: "Expenses:Travel",
    name: "Travel",
    kind: "expense",
    receiptRequired: true,
  },
  {
    code: "exp:telecom",
    path: "Expenses:Telecom",
    name: "Telecom",
    kind: "expense",
    receiptRequired: true,
  },
  { code: "bad_debts", path: "Expenses:Bad debts", name: "Bad debts", kind: "expense" },
  {
    code: "exp:donations",
    path: "Expenses:Donations",
    name: "Donations",
    kind: "expense",
    receiptRequired: true,
    deductible: false,
    description: "Not a business expense for tax: kept out of tax claims.",
  },
  {
    code: "expenses",
    path: "Expenses:General",
    name: "General expenses",
    kind: "expense",
    receiptRequired: true,
  },
];

/** Pakistan adds the taxes its country pack posts to (packages/db/src/tax.ts). */
const PAKISTAN: ReadonlyArray<ChartAccount> = [
  ...AGENCY,
  {
    code: "advance_tax",
    path: "Assets:Tax:Advance",
    name: "Advance tax",
    kind: "asset",
    description: "Adjustable tax paid at source, such as on card payments abroad.",
  },
  {
    code: "tax:sales_tax",
    path: "Expenses:Tax:Sales tax",
    name: "Sales tax on services",
    kind: "expense",
  },
  {
    code: "tax:excise",
    path: "Expenses:Tax:Excise duty",
    name: "Federal excise duty",
    kind: "expense",
  },
];

export const CHART_TEMPLATES = {
  agency: { label: "Agency", accounts: AGENCY },
  agency_pk: { label: "Agency in Pakistan", accounts: PAKISTAN },
} as const;
export type ChartTemplate = keyof typeof CHART_TEMPLATES;

/** The kind a colon path's first part says: `Assets:…` is an asset, `Expenses:…` an expense. */
export function kindOfPath(path: string): ChartAccount["kind"] | null {
  const root = path.split(":")[0].trim().toLowerCase();
  if (["assets", "asset"].includes(root)) {
    return "asset";
  }
  if (["liabilities", "liability"].includes(root)) {
    return "liability";
  }
  if (["equity"].includes(root)) {
    return "equity";
  }
  if (["income", "revenue", "revenues"].includes(root)) {
    return "income";
  }
  if (["expenses", "expense"].includes(root)) {
    return "expense";
  }
  return null;
}
