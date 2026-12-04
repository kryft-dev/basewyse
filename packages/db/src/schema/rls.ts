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
export const forClients = (name: string, visible: SQL) =>
  pgPolicy(name, {
    as: "restrictive",
    for: "all",
    to: appRole,
    using: sql`(${clientCompanyId} is null or (${visible}))`,
    withCheck: sql`(${clientCompanyId} is null or (${visible}))`,
  });

/** A table client members never see: tasks, deals, the inner workings of the workspace. */
export const notForClients = (name: string) => forClients(name, sql`false`);

/**
 * The staff member a transaction is for, set by `withWorkspace` for staff only: members who do the
 * work but are neither owners nor admins. Null for owners, admins and client members, so the staff
 * policies below let them by (clients have their own).
 */
export const staffMembershipId = sql`nullif(current_setting('app.staff_membership_id', true), '')::uuid`;

/**
 * A second, restrictive policy for a workspace table: in a staff member's transaction a row must
 * also pass `visible`. It backs up the API's own checks (docs/api.md, "Who sees what"), so a query
 * that forgets them still cannot hand staff money, or projects, tasks, deals and channels that are
 * not theirs. Checks that would read a table whose own policy reads back (project and its members,
 * task and its assignees, channel and its members) go through the `staff_*` functions of migration
 * 0012, which read past row-level security so the policies cannot loop. `writable`, if given,
 * is what a row they write must pass instead, for a row that becomes theirs only afterwards.
 */
export const forStaff = (name: string, visible: SQL, writable: SQL = visible) =>
  pgPolicy(name, {
    as: "restrictive",
    for: "all",
    to: appRole,
    using: sql`(${staffMembershipId} is null or (${visible}))`,
    withCheck: sql`(${staffMembershipId} is null or (${writable}))`,
  });

/** A table staff never see: the money (CONTEXT.md, Money: only owners and admins handle it). */
export const notForStaff = (name: string) => forStaff(name, sql`false`);
