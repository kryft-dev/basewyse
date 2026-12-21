import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { pgPolicy, pgRole } from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/**
 * The role every workspace query runs as. It is not a superuser and does not own the tables,
 * so row-level security always applies to it. Created by the first migration.
 */
export const appRole = pgRole("basewyse_app").existing();

/**
 * The role the app server connects as (docs/database-roles.md). Not a superuser and not the
 * owner, so it cannot change the schema or skip row-level security. Outside `withWorkspace` it
 * reaches only the sign-in tables Better Auth manages; workspace data it reaches only by switching
 * to `basewyse_app`. Created by migration 0003; the migrator gives it a password.
 */
export const serverRole = pgRole("basewyse_server").existing();

/** The workspace the current transaction is scoped to, set by `withWorkspace`. Null when unset, so nothing matches. */
export const currentWorkspaceId = sql`nullif(current_setting('app.workspace_id', true), '')::uuid`;

/** The usual policy for a workspace table: `basewyse_app` sees and writes only the current workspace's rows. */
export const inWorkspace = (name: string, workspaceId: AnyPgColumn) =>
  pgPolicy(name, {
    for: "all",
    to: appRole,
    using: sql`${workspaceId} = ${currentWorkspaceId}`,
    withCheck: sql`${workspaceId} = ${currentWorkspaceId}`,
  });

/**
 * Better Auth reads and writes its tables across workspaces (sign-in, creating a workspace, listing
 * someone's memberships), so the server role may reach every row of those tables, and only those.
 */
export const serverManages = (name: string) =>
  pgPolicy(name, { for: "all", to: serverRole, using: sql`true`, withCheck: sql`true` });

/**
 * The company a client member's transaction is scoped to, set by `withWorkspace` for client
 * members only. Null for everyone who does the work, so the client policies below let them by.
 * A client member with no company gets the nil uuid, which matches nothing.
 */
export const clientCompanyId = sql`nullif(current_setting('app.client_company_id', true), '')::uuid`;

/**
 * A second, restrictive policy for a workspace table: in a client member's transaction a row must
 * also pass `visible` (ADR 0003, clients reach projects through their company). It backs up the
 * API's own checks, so a query that forgets them still cannot hand a client another company's rows.
 */
export const forClients = (name: string, visible: SQL, writable: SQL = visible) =>
  pgPolicy(name, {
    as: "restrictive",
    for: "all",
    to: appRole,
    using: sql`(${clientCompanyId} is null or (${visible}))`,
    withCheck: sql`(${clientCompanyId} is null or (${writable}))`,
  });

/** A table client members never see: tasks, deals, the inner workings of the workspace. */
export const notForClients = (name: string) => forClients(name, sql`false`);

/**
 * The member a transaction is for, set by `withWorkspace` for everyone, clients included. Only an
 * identity: what it may see comes from the `app.scope.*` settings below, or for a client from
 * `app.client_company_id`.
 */
export const currentMembershipId = sql`nullif(current_setting('app.membership_id', true), '')::uuid`;

type ProgrammeArgument = AnyPgColumn | SQL | string | null;

/** Whether an active client membership can reach a company resource with this programme. */
export const clientProgrammeAllows = (
  member: ProgrammeArgument,
  company: ProgrammeArgument,
  programme: ProgrammeArgument,
) => sql<boolean>`client_programme_allows(${member}, ${company}, ${programme})`;

/** Applies the current programme of a project, including for its issued documents and invoices. */
export const clientProjectAllows = (
  member: ProgrammeArgument,
  company: ProgrammeArgument,
  project: ProgrammeArgument,
) => sql<boolean>`client_project_allows(${member}, ${company}, ${project})`;

export const clientResourceAllows = (
  company: AnyPgColumn,
  project: AnyPgColumn,
  programme: AnyPgColumn,
) => sql`case when ${project} is null
  then ${clientProgrammeAllows(currentMembershipId, company, programme)}
  else ${clientProjectAllows(currentMembershipId, company, project)}
end`;

/**
 * How far one area's rows reach in this transaction (`Visibility` in `../permissions.ts`): set by
 * `withWorkspace` from the member's roles for every request. Unset reads as an empty string, which
 * no policy accepts, so a transaction that forgets to set them sees nothing of the area.
 */
export const scopeOf = (
  area:
    | "projects"
    | "tasks"
    | "deals"
    | "money"
    | "ledger"
    | "equity"
    | "documents"
    | "records"
    | "party_tax"
    | "party_identity"
    | "audit"
    | "expenses"
    | "leads"
    | "outreach"
    | "commission"
    | "contacts",
) => sql.raw(`coalesce(current_setting('app.scope.${area}', true), '')`);

/**
 * A second, restrictive policy for a workspace table: in a team member's transaction a row must
 * also pass `visible`, which reads the `app.scope.*` settings (docs/database-roles.md, "Team
 * members"). It backs up the API's own checks, so a query that forgets them still cannot hand
 * someone money, or projects, tasks, deals and channels their roles do not reach. Client members
 * pass it: their own `forClients` policies hold them to their company instead, and those never
 * read these settings (ADR 0003). Checks that would read a table whose own policy reads back
 * (project and its members, task and its assignees, channel and its members) go through the
 * `staff_*` functions of migrations 0012 and 0014, which read past row-level security so the
 * policies cannot loop. `writable`, if given, is what a row they write must pass instead, for a
 * row that becomes theirs only afterwards.
 *
 * The policies keep the `_staff` names they had when only staff were narrowed.
 */
export const forStaff = (name: string, visible: SQL, writable: SQL = visible) =>
  pgPolicy(name, {
    as: "restrictive",
    for: "all",
    to: appRole,
    using: sql`(${clientCompanyId} is not null or (${visible}))`,
    withCheck: sql`(${clientCompanyId} is not null or (${writable}))`,
  });
