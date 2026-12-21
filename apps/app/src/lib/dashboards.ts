// The preset dashboards (docs/decisions/2026-12-05-dashboards-clients-and-agents.md, spec section
// 4). A dashboard is a name, a light (the field's colour) and an ordered sidebar of pages. Inbox and
// My work sit above every dashboard and are personal. Presets are fixed in code until the
// dashboards backend comes; a page shows only to those whose permissions reach it, and a dashboard
// with no page left for the viewer is left out.
//
// Adding a page: add it to a dashboard's `pages` (or PERSONAL/OTHER below), give it the paths it
// holds, and, if the spec gives it one, its G key. Which dashboard a route belongs to is derived
// from `holds`; a route can say so itself with `staticData: { dashboard: "finance" }`.
import type { GlyphName } from "#/ui/icons.tsx";

export type DashboardKey = "work" | "finance" | "sales" | "production";
/** The field's light: a dashboard's colour, or neutral on personal pages. */
export type FieldKey = DashboardKey | "neutral";

export interface NavPage {
  id: string;
  label: string;
  icon: GlyphName;
  /** The path it opens. */
  to: string;
  /** Its `?tab=` for pages that keep sections in one route. */
  tab?: string;
  /** Any one of these permissions shows it; none means every team member. */
  needs?: ReadonlyArray<string>;
  /** Path prefixes whose pages count as this one (a deal's page under Pipeline). */
  holds?: ReadonlyArray<string>;
  /** G then this letter goes here. */
  go?: string;
  /** Words ⌘K also matches. */
  keywords?: ReadonlyArray<string>;
}

export interface Dashboard {
  key: DashboardKey;
  name: string;
  icon: GlyphName;
  pages: ReadonlyArray<NavPage>;
}

const seeDocuments = ["document.view.own", "proposal.create"];
const seeReports = ["reports.financial.view"];

/** Above every dashboard, never moving. */
export const PERSONAL_PAGES: ReadonlyArray<NavPage> = [
  { id: "inbox", label: "Inbox", icon: "inbox", to: "/inbox", go: "i" },
  { id: "my-work", label: "My work", icon: "myWork", to: "/my-work", go: "m", keywords: ["tasks"] },
];

/** Reached from the profile menu and ⌘K, outside the dashboards. */
export const OTHER_PAGES: ReadonlyArray<NavPage> = [
  {
    id: "people",
    label: "People",
    icon: "people",
    to: "/people",
    needs: ["people.view", "people.invite.staff", "people.invite.client"],
    keywords: ["team", "invite", "members"],
  },
  // Policies are for everyone to read and acknowledge; the rest of Records needs records.view.
  {
    id: "records",
    label: "Records",
    icon: "records",
    to: "/records",
    keywords: ["policies", "contracts"],
  },
  // Everyone sees the roles; the page says who may change them.
  {
    id: "settings",
    label: "Settings",
    icon: "settings",
    to: "/settings",
    keywords: ["roles", "workspace"],
  },
];

export const DASHBOARDS: ReadonlyArray<Dashboard> = [
  {
    key: "work",
    name: "Work",
    icon: "project",
    pages: [
      // The default home: a dashboard opens on its first page.
      {
        id: "this-week",
        label: "This week",
        icon: "week",
        to: "/this-week",
        go: "w",
        keywords: ["briefing", "monday", "check-in"],
      },
      {
        id: "clients",
        label: "Clients",
        icon: "client",
        to: "/clients",
        needs: ["company.view.all"],
        go: "c",
        keywords: ["companies", "customers"],
      },
      {
        id: "projects",
        label: "Projects",
        icon: "project",
        to: "/projects",
        needs: ["project.view.project"],
        go: "p",
      },
      {
        id: "documents",
        label: "Documents",
        icon: "document",
        to: "/documents",
        needs: seeDocuments,
        go: "d",
      },
      {
        id: "channels",
        label: "Channels",
        icon: "chat",
        to: "/channels",
        keywords: ["chat", "messages"],
      },
    ],
  },
  {
    key: "finance",
    name: "Finance",
    icon: "invoice",
    pages: [
      // The Finance home: what clients owe, by how late (docs/ux/README.md section 9).
      {
        id: "receivables",
        label: "Receivables",
        icon: "receivable",
        to: "/finance/receivables",
        needs: seeReports,
        go: "f",
        keywords: ["owed", "aging", "chase", "remind"],
      },
      {
        id: "invoices",
        label: "Invoices",
        icon: "invoice",
        to: "/finance/invoices",
        needs: ["invoice.view.project"],
        holds: ["/money"],
        keywords: ["bill a client", "drafts"],
      },
      {
        id: "expenses",
        label: "Expenses & bills",
        icon: "expense",
        to: "/finance/spending",
        needs: ["expense.submit.own", "expense.view.own", "ledger.view"],
        keywords: ["bills", "spending", "claims", "subscriptions", "reimburse"],
      },
      {
        id: "ledger",
        label: "Ledger",
        icon: "ledger",
        to: "/finance/ledger",
        needs: ["ledger.view", "ledger.accounts.manage", "period.close"],
        keywords: ["journal", "accounts", "trial balance", "close month", "exchange rates"],
      },
      {
        id: "statements",
        label: "Statements",
        icon: "statements",
        to: "/finance/statements",
        needs: seeReports,
        keywords: ["profit", "loss", "balance sheet", "cash flow", "tax"],
      },
      {
        id: "finance-overview",
        label: "Overview",
        icon: "overview",
        to: "/finance/overview",
        needs: seeReports,
        keywords: ["cash", "target", "fees", "fx", "payouts", "people costs"],
      },
    ],
  },
  {
    key: "sales",
    name: "Sales",
    icon: "pipeline",
    pages: [
      // The Sales home: open deals by stage (docs/ux/README.md section 9, canvas frame 08).
      {
        id: "pipeline",
        label: "Pipeline",
        icon: "pipeline",
        to: "/sales/pipeline",
        needs: ["deal.view.own"],
        holds: ["/deals", "/pipeline"],
        go: "s",
        keywords: ["deals", "board", "won", "lost"],
      },
      // A saved list view of the pipeline: the caller's own open deals by next-step date.
      {
        id: "next-steps",
        label: "My next steps",
        icon: "clock",
        to: "/sales/next-steps",
        needs: ["deal.view.own"],
        keywords: ["deals", "follow up", "due"],
      },
      {
        id: "leads",
        label: "Leads",
        icon: "lead",
        to: "/sales/leads",
        needs: ["lead.view.own"],
        keywords: ["prospects", "qualify", "briefs"],
      },
      {
        id: "outreach",
        label: "Outreach log",
        icon: "chat",
        to: "/sales/outreach",
        needs: ["outreach.view.own"],
        keywords: ["touches", "emails", "calls"],
      },
      {
        id: "forecast",
        label: "Forecast",
        icon: "overview",
        to: "/sales/forecast",
        needs: ["sales.reports.view.own"],
        keywords: ["target", "funnel", "conversion", "sources", "win rate", "overview"],
      },
      {
        id: "commission",
        label: "Commission",
        icon: "money",
        to: "/sales/commission",
        needs: ["commission.view.own"],
        keywords: ["pay rules", "earned", "statements"],
      },
      {
        id: "sales-setup",
        label: "Setup",
        icon: "settings",
        to: "/sales/setup",
        needs: ["pipeline.configure"],
        keywords: ["stages", "lost reasons", "sources", "qualification checks"],
      },
    ],
  },
  {
    key: "production",
    name: "Production",
    icon: "film",
    pages: [
      {
        id: "productions",
        label: "Productions",
        icon: "film",
        to: "/production",
        needs: ["production.view.project"],
        keywords: ["video", "shoots"],
      },
    ],
  },
];

/** Paths that keep the current dashboard's sidebar but light the field neutral. */
const PERSONAL_PATHS = [
  "/inbox",
  "/my-work",
  "/this-week",
  "/people",
  "/records",
  "/settings",
  "/ui",
];

const may = (permissions: ReadonlyArray<string>) => (page: NavPage) =>
  !page.needs || page.needs.some((need) => permissions.includes(need));

/** The dashboards the viewer may use, each with only the pages their roles reach. */
export function dashboardsFor(permissions: ReadonlyArray<string>): Array<Dashboard> {
  return DASHBOARDS.flatMap((one) => {
    const pages = one.pages.filter(may(permissions));
    return pages.length > 0 ? [{ ...one, pages }] : [];
  });
}

export function otherPagesFor(permissions: ReadonlyArray<string>): Array<NavPage> {
  return OTHER_PAGES.filter(may(permissions));
}

/** The page's address with its tab. */
export const hrefOf = (page: NavPage) => (page.tab ? `${page.to}?tab=${page.tab}` : page.to);

const under = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(`${path}/`);

/** Whether `page` is the one open at this path and tab. */
export function isCurrentPage(page: NavPage, pathname: string, tab: string | undefined): boolean {
  if ((page.holds ?? []).some((path) => under(pathname, path))) {
    return true;
  }
  if (!under(pathname, page.to)) {
    return false;
  }
  // A held sub-path belongs to the page that holds it, not to its parent path's page.
  if (page.tab) {
    return pathname === page.to && tab === page.tab;
  }
  return true;
}

export interface Placement {
  /** The dashboard whose sidebar shows. */
  dashboard: Dashboard | undefined;
  /** The field's light. */
  field: FieldKey;
  /** The sidebar page that is open, if any. */
  page: NavPage | undefined;
}

/**
 * Where a location sits: its dashboard (the chosen one if it holds the page, else the first that
 * does, else the chosen one for personal pages), its light, and its page.
 */
export function placeLocation(
  dashboards: ReadonlyArray<Dashboard>,
  chosen: string | null,
  pathname: string,
  tab: string | undefined,
  declared?: DashboardKey | "personal",
): Placement {
  const mine = dashboards.find((one) => one.key === chosen) ?? dashboards[0];
  const personal = PERSONAL_PAGES.find((page) => isCurrentPage(page, pathname, tab));
  const other = OTHER_PAGES.find((page) => isCurrentPage(page, pathname, tab));
  if (
    declared === "personal" ||
    personal ||
    other ||
    PERSONAL_PATHS.some((path) => under(pathname, path))
  ) {
    // A personal page a dashboard lists (This week) still lights its row in that sidebar.
    const listed = mine?.pages.find((page) => isCurrentPage(page, pathname, tab));
    return { dashboard: mine, field: "neutral", page: personal ?? other ?? listed };
  }
  const holds = (one: Dashboard) => one.pages.find((page) => isCurrentPage(page, pathname, tab));
  const declaredOne = declared ? dashboards.find((one) => one.key === declared) : undefined;
  const pick =
    declaredOne ??
    (mine && holds(mine) ? mine : undefined) ??
    dashboards.find((one) => holds(one)) ??
    // A path no page holds by tab (the finance page with no tab): the dashboard whose pages share its path.
    dashboards.find((one) => one.pages.some((page) => under(pathname, page.to))) ??
    mine;
  return { dashboard: pick, field: pick?.key ?? "neutral", page: pick ? holds(pick) : undefined };
}

/** The G-key targets the viewer may use: personal pages and each dashboard's G page. */
export function goTargets(permissions: ReadonlyArray<string>): Array<NavPage> {
  return [...PERSONAL_PAGES, ...dashboardsFor(permissions).flatMap((one) => one.pages)].filter(
    (page, index, all) => page.go && all.findIndex((other) => other.go === page.go) === index,
  );
}

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Which dashboard this route belongs to, when its path does not say (see lib/dashboards.ts). */
    dashboard?: DashboardKey | "personal";
    /**
     * "bare": the page draws its own header (<PageHeader>) and edge-to-edge content. Without it the
     * shell gives a page built before the redesign a default header and padding.
     */
    pane?: "bare";
  }
}
