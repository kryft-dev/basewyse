// /finance opens the dashboard's first page, Receivables. Links from before the dashboard was
// split into pages (/finance?tab=ledger, pins, the sales dashboard's "targets") land where that
// tab now lives.
import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

const TABS = {
  overview: "/finance/overview",
  invoices: "/finance/invoices",
  statements: "/finance/statements",
  receivables: "/finance/receivables",
  spending: "/finance/spending",
  routes: "/finance/overview?view=fees",
  people: "/finance/overview?view=people",
  targets: "/finance/overview",
  ledger: "/finance/ledger",
} as const;

export const Route = createFileRoute("/_app/finance/")({
  validateSearch: z.object({ tab: z.string().optional() }),
  beforeLoad: ({ search }) => {
    const href =
      Object.entries(TABS).find(([tab]) => tab === search.tab)?.[1] ?? "/finance/receivables";
    throw redirect({ href, replace: true });
  },
});
