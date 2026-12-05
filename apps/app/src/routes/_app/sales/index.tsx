import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";

import { LiveBadge } from "#/components/app-shell.tsx";
import { BoardPanel } from "#/components/board.tsx";
import { LeadsPanel } from "#/components/leads.tsx";
import {
  CommissionPanel,
  OutreachPanel,
  SalesOverviewPanel,
  SetupPanel,
} from "#/components/sales-dashboard.tsx";
import { can } from "#/lib/session.ts";

// The sales dashboard (CONTEXT.md: Pipeline, Lead, Outreach log), which replaced the Pipeline.
// Each tab shows to the members whose permissions reach it; the API checks again.
const TABS = [
  { key: "overview", label: "Overview", needs: ["sales.reports.view.own"] },
  { key: "board", label: "Board", needs: ["deal.view.own"] },
  { key: "leads", label: "Leads", needs: ["lead.view.own"] },
  { key: "outreach", label: "Outreach", needs: ["outreach.view.own"] },
  { key: "commission", label: "Commission", needs: ["commission.view.own"] },
  { key: "setup", label: "Setup", needs: ["pipeline.configure"] },
] as const;
type Tab = (typeof TABS)[number]["key"];

export const Route = createFileRoute("/_app/sales/")({
  validateSearch: z.object({
    tab: z
      .enum(["overview", "board", "leads", "outreach", "commission", "setup"] satisfies Array<Tab>)
      .optional(),
  }),
  head: () => ({ meta: [{ title: "Sales · Basewyse" }] }),
  component: SalesPage,
});

function SalesPage() {
  const { me } = Route.useRouteContext();
  const permissions = me.membership?.permissions ?? [];
  const tabs = TABS.filter((one) => one.needs.some((need) => permissions.includes(need)));
  const search = Route.useSearch();
  const tab = tabs.find((one) => one.key === search.tab)?.key ?? tabs[0]?.key;
  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Sales</h1>
        <LiveBadge />
      </header>
      {tabs.length === 0 ? (
        <div className="glass glass-card px-6 py-14 text-center">
          <p className="m-0 text-[17px] font-semibold">Sales is for the people who sell</p>
          <p className="mt-1.5 mb-0 text-[15px] text-muted">Ask an owner if you need to see it.</p>
        </div>
      ) : (
        <>
          <nav
            className="glass flex max-w-full self-start overflow-x-auto rounded-[14px] p-1 [scrollbar-width:none]"
            aria-label="Sales"
          >
            {tabs.map((one) => (
              <Link
                key={one.key}
                to="/sales"
                search={{ tab: one.key }}
                aria-current={tab === one.key ? "page" : undefined}
                className={`inline-flex h-9 flex-none items-center rounded-[14px] px-4 text-sm font-semibold no-underline ${tab === one.key ? "bg-surface text-ink shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.1)]" : "text-muted hover:text-ink"}`}
              >
                {one.label}
              </Link>
            ))}
          </nav>
          {tab === "overview" && (
            <SalesOverviewPanel canSeeCommission={can(me, "commission.view.own")} />
          )}
          {tab === "board" && <BoardPanel me={me} />}
          {tab === "outreach" && <OutreachPanel />}
          {tab === "commission" && <CommissionPanel />}
          {tab === "setup" && <SetupPanel />}
          {tab === "leads" && (
            <LeadsPanel
              canAdd={can(me, "lead.manage.own")}
              canSeeAll={can(me, "lead.view.all")}
              canAssign={can(me, "lead.assign")}
            />
          )}
        </>
      )}
    </>
  );
}
