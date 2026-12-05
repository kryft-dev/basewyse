// The preset dashboards (docs/decisions/2026-12-05-dashboards-clients-and-agents.md). A dashboard
// is a name and its own sidebar of pages from any module. These presets are fixed in code for now;
// custom and shared dashboards, publishing to roles and widget home pages come with the dashboards
// backend. A dashboard never shows more than the viewer's roles allow: each page names the
// permissions that reach it, and a dashboard with no page the viewer may open is left out.
import type { IconName } from "#/components/icons.tsx";

export interface DashboardPage {
  label: string;
  icon: IconName;
  to: string;
  /** The page's tab, for pages that keep their sections in `?tab=`. */
  tab?: string;
  /** Any one of these lets the viewer open it; none means everyone on the team. */
  needs?: ReadonlyArray<string>;
  /** A live count beside it. */
  count?: "inbox" | "unread";
  /** Other paths whose pages belong under it, such as a task's page under My work. */
  holds?: ReadonlyArray<string>;
}

export interface Dashboard {
  key: string;
  name: string;
  icon: IconName;
  pages: ReadonlyArray<DashboardPage>;
}

const seeProjects = ["project.view.project"];
const seeClients = ["company.view.all"];
const seeDocuments = ["document.view.own", "proposal.create"];
const seeReports = ["reports.financial.view"];
const seeSales = ["deal.view.own", "lead.view.own"];

export const DASHBOARDS: ReadonlyArray<Dashboard> = [
  {
    key: "work",
    name: "Work",
    icon: "check",
    pages: [
      { label: "Inbox", icon: "inbox", to: "/inbox", count: "inbox" },
      { label: "My work", icon: "check", to: "/my-work", holds: ["/tasks"] },
      { label: "Clients", icon: "building", to: "/clients", needs: seeClients },
      { label: "Projects", icon: "projects", to: "/projects", needs: seeProjects },
      { label: "Channels", icon: "channels", to: "/channels", count: "unread" },
    ],
  },
  {
    key: "clients",
    name: "Clients",
    icon: "building",
    pages: [
      { label: "Clients", icon: "building", to: "/clients", needs: seeClients },
      { label: "Projects", icon: "projects", to: "/projects", needs: seeProjects },
      { label: "Documents", icon: "document", to: "/documents", needs: seeDocuments },
      { label: "Channels", icon: "channels", to: "/channels", count: "unread" },
    ],
  },
  {
    key: "sales",
    name: "Sales",
    icon: "pipeline",
    pages: [
      { label: "Overview", icon: "chart", to: "/sales", tab: "overview", needs: seeSales },
      { label: "Board", icon: "pipeline", to: "/sales", tab: "board", needs: ["deal.view.own"] },
      { label: "Leads", icon: "person", to: "/sales", tab: "leads", needs: ["lead.view.own"] },
      { label: "Outreach", icon: "send", to: "/sales", tab: "outreach", needs: ["lead.view.own"] },
      { label: "Commission", icon: "money", to: "/sales", tab: "commission", needs: seeSales },
      { label: "Proposals", icon: "document", to: "/documents", needs: seeDocuments },
    ],
  },
  {
    key: "finance",
    name: "Finance",
    icon: "money",
    pages: [
      { label: "Overview", icon: "chart", to: "/finance", tab: "overview", needs: seeReports },
      {
        label: "Invoices",
        icon: "document",
        to: "/finance",
        tab: "invoices",
        needs: ["invoice.view.project"],
      },
      {
        label: "Receivables",
        icon: "money",
        to: "/finance",
        tab: "receivables",
        needs: seeReports,
      },
      {
        label: "Expenses",
        icon: "receipt",
        to: "/finance",
        tab: "spending",
        needs: ["expense.submit.own", "expense.view.own", "ledger.view"],
      },
      { label: "Statements", icon: "chart", to: "/finance", tab: "statements", needs: seeReports },
      {
        label: "Ledger",
        icon: "records",
        to: "/finance",
        tab: "ledger",
        needs: ["ledger.view", "ledger.accounts.manage", "period.close"],
      },
    ],
  },
  {
    key: "production",
    name: "Production",
    icon: "film",
    pages: [
      { label: "Production", icon: "film", to: "/production", needs: ["production.view.project"] },
      { label: "Projects", icon: "projects", to: "/projects", needs: seeProjects },
      { label: "Clients", icon: "building", to: "/clients", needs: seeClients },
    ],
  },
  {
    key: "records",
    name: "Contracts & records",
    icon: "document",
    pages: [
      { label: "Documents", icon: "document", to: "/documents", needs: seeDocuments },
      // Policies are for everyone to read and acknowledge; the rest of Records needs records.view.
      { label: "Records", icon: "records", to: "/records" },
    ],
  },
  {
    key: "admin",
    name: "Admin",
    icon: "settings",
    pages: [
      {
        label: "People",
        icon: "people",
        to: "/people",
        needs: ["people.view", "people.invite.staff", "people.invite.client"],
      },
      // Everyone sees the roles; the page says who may change them.
      { label: "Settings", icon: "settings", to: "/settings" },
    ],
  },
];

/** The dashboards the viewer may use, each with only the pages their roles reach. */
export function dashboardsFor(permissions: ReadonlyArray<string>): Array<Dashboard> {
  const may = (page: DashboardPage) =>
    !page.needs || page.needs.some((need) => permissions.includes(need));
  return DASHBOARDS.flatMap((one) => {
    const pages = one.pages.filter(may);
    return pages.length > 0 ? [{ ...one, pages }] : [];
  });
}

/** Whether a page is the one open at this path and tab. */
export function isCurrent(page: DashboardPage, pathname: string, tab: string | undefined) {
  const under = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const onPath = under(page.to) || (page.holds ?? []).some(under);
  if (!onPath) {
    return false;
  }
  if (!page.tab) {
    return true;
  }
  // A tabbed page's first tab is also what shows with no tab in the address.
  return (tab ?? "overview") === page.tab;
}

/** The dashboard that holds the open page: the chosen one if it does, else the first that does. */
export function dashboardForPath(
  dashboards: ReadonlyArray<Dashboard>,
  chosen: string | null,
  pathname: string,
  tab: string | undefined,
): Dashboard | undefined {
  const holds = (one: Dashboard) => one.pages.some((page) => isCurrent(page, pathname, tab));
  const mine = dashboards.find((one) => one.key === chosen);
  if (mine && holds(mine)) {
    return mine;
  }
  return dashboards.find(holds) ?? mine ?? dashboards[0];
}
