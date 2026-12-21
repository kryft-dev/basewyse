// What members may do (docs/adr/0014-roles-and-permissions.md, CONTEXT.md: Permission, Role).
//
// A permission is named `area.action[.scope]`. Scopes are own, project, company and all, and a
// wider one implies every narrower one: `deal.view.all` also grants `deal.view.own`. A role is a
// named set of permissions stored per workspace; a member holds any number of roles and may do
// what any of them allows. There are no deny rules. The owner flag on a membership grants every
// permission a team member can hold.
//
// This file has no imports, so the web app, the phone app, the API and the migrations share it.

/** Scopes, narrowest first. A permission ending in one of them covers the ones before it. */
export const SCOPES = ["own", "project", "company", "all"] as const;
export type Scope = (typeof SCOPES)[number];

/**
 * The areas permissions are grouped by on screen. `soon` areas belong to modules not built yet:
 * their names are reserved so presets can carry them and later modules only add code.
 */
export const AREAS = [
  { key: "workspace", label: "Workspace" },
  { key: "people", label: "People and roles" },
  { key: "companies", label: "Companies" },
  { key: "sales", label: "Sales" },
  { key: "work", label: "Projects and tasks" },
  { key: "chat", label: "Chat" },
  { key: "money", label: "Invoices and payments" },
  { key: "ledger", label: "Ledger and reports" },
  { key: "expenses", label: "Expenses" },
  { key: "earnings", label: "Pay and commission" },
  { key: "documents", label: "Contracts and records" },
  { key: "outreach", label: "Outreach" },
  { key: "production", label: "Production" },
  { key: "portal", label: "Client portal" },
] as const;
export type Area = (typeof AREAS)[number]["key"];

interface Definition {
  area: Area;
  label: string;
  /** Not used by any code yet: reserved for a module still to come. */
  reserved?: true;
  /** Only owners have it: no role can hold it. */
  ownerOnly?: true;
}

/**
 * Every permission, in the order the role editor shows them. Client roles hold only `portal.*`
 * ones, and team roles never do.
 */
const DEFINITIONS = {
  // Workspace
  "workspace.settings": { area: "workspace", label: "Change the name, logo and colours" },
  "workspace.billing": { area: "workspace", label: "Manage the plan and licence", reserved: true },
  "workspace.export": { area: "workspace", label: "Export everything", reserved: true },
  "workspace.delete": {
    area: "workspace",
    label: "Delete the workspace",
    reserved: true,
    ownerOnly: true,
  },
  "audit.view": { area: "workspace", label: "Read the audit log" },
  "integrations.manage": {
    area: "workspace",
    label: "Set up email, payments, storage and API tokens",
    reserved: true,
  },

  // People and roles
  "people.view": { area: "people", label: "See everyone, with their email and roles" },
  "people.invite.staff": { area: "people", label: "Invite team members" },
  "people.invite.client": { area: "people", label: "Invite client members" },
  "people.remove": { area: "people", label: "Remove members" },
  "roles.manage": { area: "people", label: "Change roles and who holds them" },

  // Companies
  "company.view.all": { area: "companies", label: "See every company" },
  "company.manage.all": { area: "companies", label: "Add and change companies" },
  "contact.view.all": { area: "companies", label: "See contacts" },
  "contact.manage": { area: "companies", label: "Add and change contacts" },
  "party.tax.view": { area: "companies", label: "See parties' tax numbers" },
  "party.tax.manage": { area: "companies", label: "Record parties' tax numbers" },
  "party.identity.view": {
    area: "companies",
    label: "See parties' identity numbers, such as passports",
  },
  "party.identity.manage": { area: "companies", label: "Record parties' identity numbers" },

  // Sales
  "deal.view.own": { area: "sales", label: "See the deals they own" },
  "deal.view.all": { area: "sales", label: "See every deal" },
  "deal.manage.own": { area: "sales", label: "Add and move the deals they own" },
  "deal.manage.all": { area: "sales", label: "Add and move every deal" },
  "deal.win": { area: "sales", label: "Win deals" },
  "deal.lose": { area: "sales", label: "Lose deals" },
  "deal.reassign": { area: "sales", label: "Give a deal to someone else" },
  "pipeline.configure": {
    area: "sales",
    label: "Change stages, sources and reasons",
    reserved: true,
  },
  "proposal.create": { area: "sales", label: "Write proposals" },
  "proposal.send": { area: "sales", label: "Send proposals" },
  "sales.reports.view.own": { area: "sales", label: "See their own sales figures" },
  "sales.reports.view.all": {
    area: "sales",
    label: "See everyone's sales figures",
  },
  "targets.manage": { area: "sales", label: "Set revenue targets" },

  // Projects and tasks
  "project.view.project": { area: "work", label: "See the projects they are on" },
  "project.view.all": { area: "work", label: "See every project" },
  "project.create": { area: "work", label: "Start projects" },
  "project.manage.project": { area: "work", label: "Run the projects they manage" },
  "project.manage.all": { area: "work", label: "Run every project" },
  "project.budget.view": { area: "work", label: "See budgets, costs and margin", reserved: true },
  "milestone.manage": { area: "work", label: "Change milestones", reserved: true },
  "task.view.own": { area: "work", label: "See their own tasks" },
  "task.view.project": { area: "work", label: "See the tasks of their projects" },
  "task.view.all": { area: "work", label: "See every task" },
  "task.manage.own": { area: "work", label: "Add, claim and finish their own tasks" },
  "task.manage.project": { area: "work", label: "Work on the tasks of their projects" },
  "task.manage.all": { area: "work", label: "Work on every task" },
  "task.assign": { area: "work", label: "Put tasks on other people" },
  "task.client_visible": { area: "work", label: "Show tasks in the portal" },
  "time.log.own": { area: "work", label: "Log their own time", reserved: true },
  "time.view.project": { area: "work", label: "See time on their projects", reserved: true },
  "time.view.all": { area: "work", label: "See everyone's time", reserved: true },
  "time.approve": { area: "work", label: "Approve time", reserved: true },
  "file.view.project": { area: "work", label: "See the files of their projects", reserved: true },
  "file.view.all": { area: "work", label: "See every file", reserved: true },
  "file.upload": { area: "work", label: "Upload files", reserved: true },
  "file.share_client": { area: "work", label: "Share files with clients", reserved: true },

  // Chat
  "channel.create": { area: "chat", label: "Start channels" },
  "channel.manage": { area: "chat", label: "Rename and archive channels", reserved: true },
  "message.moderate": { area: "chat", label: "Remove other people's messages", reserved: true },

  // Invoices and payments
  "invoice.view.project": { area: "money", label: "See the invoices of their projects" },
  "invoice.view.all": { area: "money", label: "See every invoice and the money figures" },
  "invoice.create": { area: "money", label: "Write draft invoices" },
  "invoice.send": { area: "money", label: "Send invoices" },
  "invoice.void": { area: "money", label: "Void invoices" },
  "payment.record": { area: "money", label: "Record payments" },
  "payment.fees.record": {
    area: "money",
    label: "Record fees, conversions and withholding",
  },
  "receivable.writeoff": { area: "money", label: "Write off what is owed" },

  // Ledger and reports
  "ledger.view": { area: "ledger", label: "Read the ledger" },
  "ledger.view.equity": { area: "ledger", label: "Read partner capital, draws and pay" },
  "ledger.post": { area: "ledger", label: "Post and reverse journal entries" },
  "ledger.accounts.manage": {
    area: "ledger",
    label: "Set up the books and change the chart of accounts",
  },
  "fx.rates.manage": { area: "ledger", label: "Set exchange rates" },
  "tax.manage": {
    area: "ledger",
    label: "Manage tax: the country pack, deposits and the tax calendar",
  },
  "period.close": { area: "ledger", label: "Close a month" },
  "period.reopen": {
    area: "ledger",
    label: "Reopen a closed month",
    ownerOnly: true,
  },
  "reports.financial.view": { area: "ledger", label: "Read financial reports" },
  "reports.export": { area: "ledger", label: "Export reports" },
  "budget.manage": { area: "ledger", label: "Set budgets", reserved: true },
  "funds.manage": { area: "ledger", label: "Manage funds and reserves", reserved: true },

  // Expenses
  "expense.submit.own": { area: "expenses", label: "Claim their own expenses" },
  "expense.view.own": { area: "expenses", label: "See their own expenses" },
  "expense.view.project": {
    area: "expenses",
    label: "See the expenses of their projects",
  },
  "expense.view.all": { area: "expenses", label: "See every expense" },
  "expense.approve": {
    area: "expenses",
    label: "Approve other people's claims",
  },
  "expense.pay": { area: "expenses", label: "Pay approved claims" },
  "vendor_bill.manage": { area: "expenses", label: "Manage vendor bills" },

  // Pay and commission
  "earnings.view.own": { area: "earnings", label: "See their own earnings", reserved: true },
  "earnings.view.all": { area: "earnings", label: "See everyone's earnings", reserved: true },
  "payrule.manage": { area: "earnings", label: "Set pay rules" },
  "commission.view.own": { area: "earnings", label: "See their own commission" },
  "commission.view.all": { area: "earnings", label: "See everyone's commission" },
  "commission.approve": { area: "earnings", label: "Approve commission", reserved: true },
  "payout.record": { area: "earnings", label: "Record payouts", reserved: true },

  // Contracts and records
  "document.view.own": {
    area: "documents",
    label: "See the documents they made, and those of their deals",
  },
  "document.view.project": {
    area: "documents",
    label: "See the documents of their projects",
  },
  "document.view.all": { area: "documents", label: "See every document" },
  "document.create": { area: "documents", label: "Draft documents" },
  "document.send": { area: "documents", label: "Send documents to sign" },
  "document.void": { area: "documents", label: "Void documents" },
  "document.sign_on_behalf": {
    area: "documents",
    label: "Sign for the agency",
  },
  "document.review": {
    area: "documents",
    label: "Mark documents green, yellow or red before they go out",
  },
  "template.manage": { area: "documents", label: "Change templates" },
  "records.view": { area: "documents", label: "See the company records" },
  "records.manage": { area: "documents", label: "Change the company records" },

  // Outreach
  "lead.view.own": { area: "outreach", label: "See their own leads" },
  "lead.view.all": { area: "outreach", label: "See every lead" },
  "lead.manage.own": { area: "outreach", label: "Work their own leads" },
  "lead.manage.all": { area: "outreach", label: "Work every lead" },
  "lead.assign": { area: "outreach", label: "Hand leads out" },
  "outreach.log.own": { area: "outreach", label: "Log their own touches" },
  "outreach.view.own": { area: "outreach", label: "See their own touches" },
  "outreach.view.all": { area: "outreach", label: "See everyone's touches" },

  // Production
  "production.view.project": {
    area: "production",
    label: "See the productions they are on",
  },
  "production.view.all": { area: "production", label: "See every production" },
  "production.manage": {
    area: "production",
    label: "Set up productions: format, deliverables, stages and NDA",
  },
  "brandkit.manage": { area: "production", label: "Change brand kits" },
  "asset.upload": { area: "production", label: "Upload assets to the productions they see" },
  "asset.library.manage": {
    area: "production",
    label: "Keep the shared asset library and its licences",
  },
  "render.run": {
    area: "production",
    label: "Report render runs, with their machines, minutes and costs",
  },
  "approval.request": { area: "production", label: "Ask someone for an approval" },
  "approval.decide": {
    area: "production",
    label: "Approve or reject internal steps they are named on",
  },

  // Client portal: the only permissions a client role can hold.
  "portal.projects": { area: "portal", label: "See their company's projects" },
  "portal.invoices.view": { area: "portal", label: "See their company's sent invoices" },
  "portal.channel": { area: "portal", label: "Talk in the client channel" },
  "portal.files.view": { area: "portal", label: "See shared files", reserved: true },
  "portal.files.upload": { area: "portal", label: "Upload files", reserved: true },
  "portal.tasks": { area: "portal", label: "See tasks shown to them" },
  "portal.approvals": {
    area: "portal",
    label: "Approve or reject previews they are asked to",
  },
  "portal.invoices.pay": { area: "portal", label: "Pay invoices", reserved: true },
  "portal.documents.view": { area: "portal", label: "See documents sent to their company" },
  "portal.documents.sign": { area: "portal", label: "Sign documents for their company" },
  "portal.people.invite": {
    area: "portal",
    label: "Invite colleagues from their company",
    reserved: true,
  },
  "portal.quotes.view": { area: "portal", label: "See quotes and work orders", reserved: true },
} as const satisfies Record<string, Definition>;

export type Permission = keyof typeof DEFINITIONS;

const KNOWN = new Set<string>(Object.keys(DEFINITIONS));

export const isPermission = (value: string): value is Permission => KNOWN.has(value);

const definitionOf = (key: Permission): Definition => DEFINITIONS[key];

export const PERMISSIONS: ReadonlyArray<{ key: Permission } & Definition> = Object.keys(
  DEFINITIONS,
).flatMap((key) => (isPermission(key) ? [{ key, ...definitionOf(key) }] : []));

/** A portal permission: the only kind a client role holds, and one a team role never does. */
export const isPortalPermission = (permission: string) => permission.startsWith("portal.");

/** Every permission a team role may hold: not portal ones, not owner-only ones. */
export const TEAM_PERMISSIONS: ReadonlyArray<Permission> = PERMISSIONS.flatMap((one) =>
  !isPortalPermission(one.key) && !one.ownerOnly ? [one.key] : [],
);

/** Every permission a client role may hold. */
export const CLIENT_PERMISSIONS: ReadonlyArray<Permission> = PERMISSIONS.flatMap((one) =>
  isPortalPermission(one.key) ? [one.key] : [],
);

/** Every permission an owner has: all a team member can hold, and the owner-only ones. */
export const OWNER_PERMISSIONS: ReadonlyArray<Permission> = PERMISSIONS.flatMap((one) =>
  !isPortalPermission(one.key) ? [one.key] : [],
);

function split(permission: string): { base: string; scope: number } {
  const dot = permission.lastIndexOf(".");
  const last = permission.slice(dot + 1);
  const scope = (SCOPES as ReadonlyArray<string>).indexOf(last);
  return scope === -1 ? { base: permission, scope: -1 } : { base: permission.slice(0, dot), scope };
}

/** Whether holding `held` grants `wanted`: the same permission, or the same with a wider scope. */
export function implies(held: string, wanted: string): boolean {
  if (held === wanted || (held === "contact.manage" && wanted === "contact.view.all")) {
    return true;
  }
  const a = split(held);
  const b = split(wanted);
  return a.scope !== -1 && b.scope !== -1 && a.base === b.base && a.scope >= b.scope;
}

/**
 * The permissions that grant `wanted`: itself and its wider scopes. The database asks whether a
 * member holds any of these (`member_holds` in migration 0014).
 */
export function grantersOf(wanted: Permission): Array<Permission> {
  return PERMISSIONS.flatMap((one) => (implies(one.key, wanted) ? [one.key] : []));
}

/** What one member holds, as the API works it out for each request. */
export interface Access {
  /** The owner flag: every team permission, whatever their roles say. */
  owner: boolean;
  /** A client member: only portal permissions count, and only for their own company (ADR 0003). */
  client: boolean;
  /** The union of their roles' permissions, as stored. */
  permissions: ReadonlyArray<string>;
}

/** Whether a member may do `wanted`. Clients never get a team permission, nor team members a portal one. */
export function can(access: Access, wanted: Permission): boolean {
  if (isPortalPermission(wanted) !== access.client) {
    return false;
  }
  if (access.owner && !access.client) {
    return true;
  }
  if (isPermission(wanted) && definitionOf(wanted).ownerOnly) {
    return false;
  }
  return access.permissions.some((held) => implies(held, wanted));
}

/** Every catalogue permission a member may do, wider scopes expanded into the narrower ones. */
export function effective(access: Access): Array<Permission> {
  return PERMISSIONS.flatMap((one) => (can(access, one.key) ? [one.key] : []));
}

/**
 * How far each area's rows reach for one member, as row-level security reads it (`withWorkspace`
 * sets one `app.scope.<area>` per key). Worked out from the permissions on every request, so a
 * changed role takes effect on the next call.
 */
export interface Visibility {
  /** Projects: none, the ones they are on (`member`), or every one. */
  projects: "none" | "member" | "all";
  /** Tasks: none, their own, also their projects' (`project`), or every one. */
  tasks: "none" | "own" | "project" | "all";
  /** Deals: none, the ones they own, or every one. */
  deals: "none" | "own" | "all";
  /** Invoices and payments: none, their projects' (`project`), or every one. */
  money: "none" | "project" | "all";
  /** The whole ledger: journal entries, accounts and balances. */
  ledger: "none" | "all";
  /** Sensitive ledger accounts: partner capital, draws and pay. */
  equity: "none" | "all";
  /** Documents: none, the ones they made or whose deal they own, also their projects', or every one. */
  documents: "none" | "own" | "project" | "all";
  /** The agency's records: legal profile, statutory files, resolutions. */
  records: "none" | "all";
  /** Parties' tax numbers in the restricted field. */
  partyTax: "none" | "all";
  /** Parties' identity numbers in the restricted field. */
  partyIdentity: "none" | "all";
  /** The audit log. */
  audit: "none" | "all";
  /** Expense claims: none, their own, also their projects', or every one; bills and subscriptions with all. */
  expenses: "none" | "own" | "project" | "all";
  /** Leads: none, the ones they are given, or every one. */
  leads: "none" | "own" | "all";
  /** Outreach touches: none, their own and those on their leads and deals, or every one. */
  outreach: "none" | "own" | "all";
  /** Commission: none, their own, or everyone's. */
  commission: "none" | "own" | "all";
  /** Company contacts: read-only with all, writable with manage. */
  contacts: "none" | "all" | "manage";
}

/** What a transaction run by the server itself sees: everything in the workspace. */
export const SEES_EVERYTHING: Visibility = {
  projects: "all",
  tasks: "all",
  deals: "all",
  money: "all",
  ledger: "all",
  equity: "all",
  documents: "all",
  records: "all",
  partyTax: "all",
  partyIdentity: "all",
  audit: "all",
  expenses: "all",
  leads: "all",
  outreach: "all",
  commission: "all",
  contacts: "manage",
};

/** What a transaction sees with no permission at all. */
export const SEES_NOTHING: Visibility = {
  projects: "none",
  tasks: "none",
  deals: "none",
  money: "none",
  ledger: "none",
  equity: "none",
  documents: "none",
  records: "none",
  partyTax: "none",
  partyIdentity: "none",
  audit: "none",
  expenses: "none",
  leads: "none",
  outreach: "none",
  commission: "none",
  contacts: "none",
};

/** The visibility a member's permissions give them. Clients get none: their own policies apply instead. */
export function visibilityOf(access: Access): Visibility {
  if (access.client) {
    return SEES_NOTHING;
  }
  const has = (permission: Permission) => can(access, permission);
  return {
    projects: has("project.view.all") ? "all" : has("project.view.project") ? "member" : "none",
    tasks: has("task.view.all")
      ? "all"
      : has("task.view.project")
        ? "project"
        : has("task.view.own")
          ? "own"
          : "none",
    deals: has("deal.view.all") ? "all" : has("deal.view.own") ? "own" : "none",
    money: has("invoice.view.all") ? "all" : has("invoice.view.project") ? "project" : "none",
    ledger: has("ledger.view") ? "all" : "none",
    equity: has("ledger.view.equity") ? "all" : "none",
    documents: has("document.view.all")
      ? "all"
      : has("document.view.project")
        ? "project"
        : has("document.view.own")
          ? "own"
          : "none",
    records: has("records.view") ? "all" : "none",
    partyTax: has("party.tax.view") ? "all" : "none",
    partyIdentity: has("party.identity.view") ? "all" : "none",
    audit: has("audit.view") ? "all" : "none",
    expenses: has("expense.view.all")
      ? "all"
      : has("expense.view.project")
        ? "project"
        : has("expense.view.own") || has("expense.submit.own")
          ? "own"
          : "none",
    leads: has("lead.view.all") ? "all" : has("lead.view.own") ? "own" : "none",
    outreach: has("outreach.view.all") ? "all" : has("outreach.view.own") ? "own" : "none",
    commission: has("commission.view.all") ? "all" : has("commission.view.own") ? "own" : "none",
    contacts: has("contact.manage") ? "manage" : has("contact.view.all") ? "all" : "none",
  };
}

// ---------------------------------------------------------------------------------------------
// Preset roles, seeded into every new workspace. A workspace may change their permissions; a
// preset can be put back as it was here.

export interface PresetRole {
  /** Stable across renames: how the app and migrations find the preset in a workspace. */
  key: string;
  name: string;
  description: string;
  client: boolean;
  permissions: ReadonlyArray<Permission>;
}

/** Everything a team role may hold except `left`. */
const allBut = (...left: Array<Permission>) =>
  TEAM_PERMISSIONS.filter((permission) => !left.includes(permission));

/** What everyone who does the work gets: their own tasks, channels, expenses and earnings. */
const EVERYONE: Array<Permission> = [
  "task.view.own",
  "task.manage.own",
  "channel.create",
  "expense.submit.own",
  "expense.view.own",
  "earnings.view.own",
  "commission.view.own",
  "time.log.own",
];

/** A delivery role's day: the projects they are on and their tasks. */
const DELIVERY: Array<Permission> = [
  ...EVERYONE,
  "company.view.all",
  "project.view.project",
  "project.manage.project",
  "task.view.project",
  "task.manage.project",
  "task.assign",
  "file.view.project",
  "file.upload",
];

/** Money's daily work, without approving or closing anything. */
const BOOKS: Array<Permission> = [
  "invoice.view.all",
  "invoice.create",
  "invoice.send",
  "payment.record",
  "payment.fees.record",
  "ledger.view",
  "ledger.post",
  "fx.rates.manage",
  "tax.manage",
  "reports.financial.view",
  "reports.export",
  "expense.view.all",
  "expense.pay",
  "vendor_bill.manage",
  "earnings.view.all",
  "payout.record",
];

const DRAFT_PRESETS: ReadonlyArray<PresetRole> = [
  {
    key: "ceo",
    name: "CEO",
    description: "Runs the agency: everything except posting to the books and closing months.",
    client: false,
    permissions: allBut(
      "ledger.post",
      "ledger.accounts.manage",
      "fx.rates.manage",
      "tax.manage",
      "period.close",
      "payout.record",
      "expense.pay",
    ),
  },
  {
    key: "coo",
    name: "COO",
    description: "Runs the day to day: people, companies, projects and the pipeline.",
    client: false,
    permissions: [
      ...DELIVERY,
      "workspace.settings",
      "audit.view",
      "people.view",
      "people.invite.staff",
      "people.invite.client",
      "people.remove",
      "company.manage.all",
      "contact.view.all",
      "contact.manage",
      "party.tax.view",
      "party.identity.view",
      "party.identity.manage",
      "deal.view.all",
      "lead.view.all",
      "outreach.view.all",
      "project.view.all",
      "project.create",
      "project.manage.all",
      "project.budget.view",
      "milestone.manage",
      "task.view.all",
      "task.manage.all",
      "time.view.all",
      "time.approve",
      "file.view.all",
      "file.share_client",
      "channel.manage",
      "invoice.view.all",
      "document.view.all",
      "document.create",
      "document.send",
      "document.void",
      "document.review",
      "template.manage",
      "records.view",
      "records.manage",
      "expense.view.all",
      "expense.approve",
      "reports.financial.view",
      "production.view.all",
      "production.manage",
      "brandkit.manage",
      "asset.upload",
      "asset.library.manage",
      "approval.request",
      "approval.decide",
      "task.client_visible",
    ],
  },
  {
    key: "cto",
    name: "CTO",
    description: "Runs delivery and the tools: every project and task, and the team's invites.",
    client: false,
    permissions: [
      ...DELIVERY,
      "audit.view",
      "integrations.manage",
      "people.view",
      "people.invite.staff",
      "deal.view.all",
      "project.view.all",
      "project.create",
      "project.manage.all",
      "project.budget.view",
      "milestone.manage",
      "task.view.all",
      "task.manage.all",
      "time.view.all",
      "time.approve",
      "file.view.all",
      "channel.manage",
      "expense.approve",
      "production.view.all",
      "render.run",
      "approval.decide",
    ],
  },
  {
    key: "cfo",
    name: "CFO",
    description: "Owns the money: invoices, payments, the ledger, approvals and closing months.",
    client: false,
    permissions: [
      ...EVERYONE,
      ...BOOKS,
      "workspace.billing",
      "audit.view",
      "people.view",
      "company.view.all",
      "contact.view.all",
      "party.tax.view",
      "party.tax.manage",
      "party.identity.view",
      "deal.view.all",
      "sales.reports.view.all",
      "targets.manage",
      "project.view.all",
      "project.budget.view",
      "invoice.void",
      "receivable.writeoff",
      "ledger.view.equity",
      "ledger.accounts.manage",
      "period.close",
      "budget.manage",
      "funds.manage",
      "expense.approve",
      "payrule.manage",
      "commission.view.all",
      "commission.approve",
      "document.view.all",
    ],
  },
  {
    key: "bookkeeper",
    name: "Bookkeeper",
    description: "Keeps the books day to day. Approves nothing, closes nothing, sees no equity.",
    client: false,
    permissions: [
      ...EVERYONE,
      ...BOOKS,
      "people.view",
      "company.view.all",
      "party.tax.view",
      "party.tax.manage",
      "project.view.all",
      "project.budget.view",
    ],
  },
  {
    key: "accountant",
    name: "Accountant",
    description: "An outside accountant: reads the books and reports, changes nothing.",
    client: false,
    permissions: [
      "audit.view",
      "company.view.all",
      "party.tax.view",
      "invoice.view.all",
      "ledger.view",
      "ledger.view.equity",
      "reports.financial.view",
      "reports.export",
      "expense.view.all",
    ],
  },
  {
    key: "sales_lead",
    name: "Sales lead",
    description: "Runs the pipeline: every deal, winning and losing, and the sales team.",
    client: false,
    permissions: [
      ...EVERYONE,
      "people.view",
      "company.view.all",
      "company.manage.all",
      "contact.view.all",
      "contact.manage",
      "deal.view.all",
      "deal.manage.all",
      "deal.win",
      "deal.lose",
      "deal.reassign",
      "pipeline.configure",
      "proposal.create",
      "proposal.send",
      "sales.reports.view.all",
      "targets.manage",
      "lead.view.all",
      "lead.manage.all",
      "lead.assign",
      "outreach.log.own",
      "outreach.view.all",
      "project.view.project",
      "task.view.project",
      "invoice.view.all",
      "document.view.all",
      "document.create",
      "document.send",
      "commission.view.all",
    ],
  },
  {
    key: "sales_rep",
    name: "Sales rep",
    description: "Works their own leads and deals, up to the proposal.",
    client: false,
    permissions: [
      ...EVERYONE,
      "company.view.all",
      "contact.view.all",
      "deal.view.own",
      "deal.manage.own",
      "proposal.create",
      "document.view.own",
      "sales.reports.view.own",
      "lead.view.own",
      "lead.manage.own",
      "outreach.log.own",
      "outreach.view.own",
    ],
  },
  {
    key: "account_manager",
    name: "Account manager",
    description: "Looks after clients: their projects, deals, invoices and portal invites.",
    client: false,
    permissions: [
      ...DELIVERY,
      "people.view",
      "people.invite.client",
      "contact.view.all",
      "contact.manage",
      "deal.view.own",
      "deal.manage.own",
      "deal.lose",
      "proposal.create",
      "proposal.send",
      "project.budget.view",
      "milestone.manage",
      "file.share_client",
      "task.client_visible",
      "invoice.view.project",
      "invoice.create",
      "document.view.project",
      "document.create",
      "document.send",
    ],
  },
  {
    key: "project_manager",
    name: "Project manager",
    description: "Starts and runs projects, puts people on them and invites their clients.",
    client: false,
    permissions: [
      ...DELIVERY,
      "people.view",
      "people.invite.client",
      "project.create",
      "project.budget.view",
      "milestone.manage",
      "time.view.project",
      "time.approve",
      "file.share_client",
      "invoice.view.project",
      "document.view.project",
      "production.view.project",
      "production.manage",
      "asset.upload",
      "approval.request",
      "approval.decide",
      "task.client_visible",
    ],
  },
  {
    key: "developer",
    name: "Developer",
    description: "Works on the projects they are on.",
    client: false,
    permissions: [...DELIVERY],
  },
  {
    key: "designer",
    name: "Designer",
    description: "Works on the projects they are on, and keeps brand kits.",
    client: false,
    permissions: [
      ...DELIVERY,
      "production.view.project",
      "brandkit.manage",
      "asset.upload",
      "asset.library.manage",
    ],
  },
  {
    key: "editor",
    name: "Editor",
    description: "Works on the productions and projects they are on, and starts renders.",
    client: false,
    permissions: [...DELIVERY, "production.view.project", "asset.upload", "render.run"],
  },
  {
    key: "contractor",
    name: "Contractor",
    description: "An outside contractor: their projects' tasks, nothing of the wider workspace.",
    client: false,
    permissions: [
      "task.view.own",
      "task.manage.own",
      "project.view.project",
      "task.view.project",
      "task.manage.project",
      "time.log.own",
      "file.view.project",
      "file.upload",
      "expense.submit.own",
      "expense.view.own",
      "earnings.view.own",
    ],
  },
  {
    key: "observer",
    name: "Observer",
    description: "Reads the work and the pipeline, changes nothing.",
    client: false,
    permissions: [
      "people.view",
      "company.view.all",
      "contact.view.all",
      "deal.view.all",
      "project.view.all",
      "task.view.all",
      "reports.financial.view",
    ],
  },
  {
    key: "client_viewer",
    name: "Client viewer",
    description: "Sees their company's projects and invoices.",
    client: true,
    permissions: [
      "portal.projects",
      "portal.invoices.view",
      "portal.files.view",
      "portal.tasks",
      "portal.documents.view",
    ],
  },
  {
    key: "client_contributor",
    name: "Client contributor",
    description: "Also talks in the client channel and uploads files.",
    client: true,
    permissions: [
      "portal.projects",
      "portal.invoices.view",
      "portal.files.view",
      "portal.channel",
      "portal.files.upload",
      "portal.tasks",
      "portal.approvals",
      "portal.documents.view",
    ],
  },
  {
    key: "client_admin",
    name: "Client admin",
    description: "Also signs documents, pays invoices and invites colleagues.",
    client: true,
    permissions: [
      "portal.projects",
      "portal.invoices.view",
      "portal.files.view",
      "portal.channel",
      "portal.files.upload",
      "portal.tasks",
      "portal.approvals",
      "portal.invoices.pay",
      "portal.documents.view",
      "portal.documents.sign",
      "portal.people.invite",
    ],
  },
  {
    key: "agency_partner",
    name: "Agency partner",
    description:
      "Another agency sending work: a client admin who also sees quotes and work orders.",
    client: true,
    permissions: [
      "portal.projects",
      "portal.invoices.view",
      "portal.files.view",
      "portal.channel",
      "portal.files.upload",
      "portal.tasks",
      "portal.approvals",
      "portal.invoices.pay",
      "portal.documents.view",
      "portal.documents.sign",
      "portal.people.invite",
      "portal.quotes.view",
    ],
  },
];

const ORDER = new Map(PERMISSIONS.map((one, index) => [one.key, index]));

/** Every preset, each permission once, in the order the role editor shows them. */
export const PRESET_ROLES: ReadonlyArray<PresetRole> = DRAFT_PRESETS.map((one) => ({
  ...one,
  permissions: [...new Set(one.permissions)].sort(
    (a, b) => (ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0),
  ),
}));

/** A preset by its key. */
export function preset(key: string): PresetRole | undefined {
  return PRESET_ROLES.find((one) => one.key === key);
}

/** Whether a permission is still reserved for a module to come. */
export const isReserved = (permission: Permission) => definitionOf(permission).reserved === true;
