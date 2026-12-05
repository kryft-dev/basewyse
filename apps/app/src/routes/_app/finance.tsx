import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";

import { LiveBadge } from "#/components/app-shell.tsx";
import {
  LedgerPanel,
  OverviewPanel,
  PeoplePanel,
  ReceivablesPanel,
  RoutesPanel,
  SpendingPanel,
  StatementsPanel,
  TargetsPanel,
} from "#/components/finance.tsx";
import { InvoicesPanel } from "#/components/invoices-panel.tsx";

// The finance dashboard (CONTEXT.md: Ledger), which replaced the Money tab. Each tab shows to the
// members whose permissions reach it; the API checks again.
const TABS = [
  { key: "overview", label: "Overview", needs: ["reports.financial.view"] },
  { key: "invoices", label: "Invoices", needs: ["invoice.view.project"] },
  { key: "statements", label: "Statements", needs: ["reports.financial.view"] },
  { key: "receivables", label: "Receivables", needs: ["reports.financial.view"] },
  {
    key: "spending",
    label: "Expenses",
    needs: ["expense.submit.own", "expense.view.own", "ledger.view"],
  },
  { key: "routes", label: "Fees and FX", needs: ["reports.financial.view"] },
  { key: "people", label: "People", needs: ["reports.financial.view"] },
  { key: "targets", label: "Targets", needs: ["reports.financial.view"] },
  {
    key: "ledger",
    label: "Ledger",
    needs: ["ledger.view", "ledger.accounts.manage", "period.close"],
  },
] as const;
type Tab = (typeof TABS)[number]["key"];

export const Route = createFileRoute("/_app/finance")({
  validateSearch: z.object({
    tab: z
      .enum([
        "overview",
        "invoices",
        "statements",
        "receivables",
        "spending",
        "routes",
        "people",
        "targets",
        "ledger",
      ] satisfies Array<Tab>)
      .optional(),
  }),
  head: () => ({ meta: [{ title: "Finance · Basewyse" }] }),
  component: FinancePage,
});

function FinancePage() {
  const { me } = Route.useRouteContext();
  const permissions = me.membership?.permissions ?? [];
  const tabs = TABS.filter((one) => one.needs.some((need) => permissions.includes(need)));
  const search = Route.useSearch();
  const tab = tabs.find((one) => one.key === search.tab)?.key ?? tabs[0]?.key;
  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Finance</h1>
        <LiveBadge />
      </header>
      {tabs.length === 0 ? (
        <div className="glass glass-card px-6 py-14 text-center">
          <p className="m-0 text-[17px] font-semibold">
            Finance is for the people who handle money
          </p>
          <p className="mt-1.5 mb-0 text-[15px] text-muted">Ask an owner if you need to see it.</p>
        </div>
      ) : (
        <>
          <nav
            className="glass flex max-w-full self-start overflow-x-auto rounded-[14px] p-1 [scrollbar-width:none]"
            aria-label="Finance"
          >
            {tabs.map((one) => (
              <Link
                key={one.key}
                to="/finance"
                search={{ tab: one.key }}
                aria-current={tab === one.key ? "page" : undefined}
                className={`inline-flex h-9 flex-none items-center rounded-[14px] px-4 text-sm font-semibold no-underline ${tab === one.key ? "bg-surface text-ink shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.1)]" : "text-muted hover:text-ink"}`}
              >
                {one.label}
              </Link>
            ))}
          </nav>
          {tab === "overview" && <OverviewPanel permissions={permissions} />}
          {tab === "invoices" && <InvoicesPanel />}
          {tab === "statements" && <StatementsPanel permissions={permissions} />}
          {tab === "receivables" && <ReceivablesPanel permissions={permissions} />}
          {tab === "spending" && (
            <SpendingPanel permissions={permissions} me={me.membership?.id ?? ""} />
          )}
          {tab === "routes" && <RoutesPanel />}
          {tab === "people" && <PeoplePanel />}
          {tab === "targets" && <TargetsPanel permissions={permissions} />}
          {tab === "ledger" && <LedgerPanel permissions={permissions} />}
        </>
      )}
    </>
  );
}
