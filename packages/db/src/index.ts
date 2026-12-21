import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { SEES_EVERYTHING, SEES_NOTHING } from "./permissions.ts";
import type { Visibility } from "./permissions.ts";
import { schema } from "./schema/index.ts";

export { schema };
export type { Visibility };

function connect(url: string) {
  // Plain Postgres over TCP, so Neon and a self-hosted Postgres run the same code.
  const client = postgres(url, { max: Number(process.env.DATABASE_POOL_SIZE ?? 10) });
  return { client, db: drizzle({ client, schema }) };
}

export type Database = ReturnType<typeof connect>["db"];
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** A company id that matches no row: the scope of a client member who has no company. */
export const NO_COMPANY = "00000000-0000-0000-0000-000000000000";

/**
 * Who a workspace transaction is for, beyond the workspace. Row-level security reads it from
 * settings `withWorkspace` makes for the transaction alone (docs/database-roles.md).
 */
export interface Scope {
  /** The member it is for: `app.membership_id`. Only an identity, never a grant. */
  membershipId?: string | null;
  /**
   * A client member: their transaction is held to their company (`app.client_company_id`), and the
   * team's visibility settings do not apply to it (ADR 0003).
   */
  client?: boolean;
  /** The client member's company. A client with none gets NO_COMPANY, which matches nothing. */
  clientCompanyId?: string | null;
  /**
   * How far each area reaches for a team member, from their roles (`visibilityOf` in
   * permissions.ts). Missing means the server's own work, which sees the whole workspace.
   */
  visibility?: Visibility;
}

/**
 * Runs `fn` in a transaction scoped to one workspace. Inside it the connection acts as the
 * `basewyse_app` role with `app.workspace_id` set, so row-level security hides every other
 * workspace's rows even if a query forgets its `workspace_id` filter. For a client member,
 * `app.client_company_id` narrows it to their company; for a team member, the `app.scope.*`
 * settings narrow each area to what their roles reach.
 */
export function withWorkspace<T>(
  db: Database,
  workspaceId: string,
  fn: (tx: Transaction) => Promise<T>,
  scope: Scope = {},
): Promise<T> {
  return db.transaction(async (tx) => {
    await enterWorkspace(tx, workspaceId, scope);
    return fn(tx);
  });
}

/**
 * Turns a transaction already open into one scoped to a workspace, as `withWorkspace` does: sets
 * the settings row-level security reads, then acts as `basewyse_app` for the rest of it. For work
 * that starts as `basewyse_server` on Better Auth's tables and then touches workspace data.
 */
export async function enterWorkspace(tx: Transaction, workspaceId: string, scope: Scope = {}) {
  const company = scope.client ? (scope.clientCompanyId ?? NO_COMPANY) : "";
  const seen = scope.client ? SEES_NOTHING : (scope.visibility ?? SEES_EVERYTHING);
  await tx.execute(
    rawSql`select set_config('app.workspace_id', ${workspaceId}, true), set_config('app.client_company_id', ${company}, true), set_config('app.membership_id', ${scope.membershipId ?? ""}, true), set_config('app.scope.projects', ${seen.projects}, true), set_config('app.scope.tasks', ${seen.tasks}, true), set_config('app.scope.deals', ${seen.deals}, true), set_config('app.scope.money', ${seen.money}, true), set_config('app.scope.ledger', ${seen.ledger}, true), set_config('app.scope.equity', ${seen.equity}, true), set_config('app.scope.documents', ${seen.documents}, true), set_config('app.scope.records', ${seen.records}, true), set_config('app.scope.party_tax', ${seen.partyTax}, true), set_config('app.scope.party_identity', ${seen.partyIdentity}, true), set_config('app.scope.audit', ${seen.audit}, true), set_config('app.scope.expenses', ${seen.expenses}, true), set_config('app.scope.leads', ${seen.leads}, true), set_config('app.scope.outreach', ${seen.outreach}, true), set_config('app.scope.commission', ${seen.commission}, true), set_config('app.scope.contacts', ${seen.contacts}, true)`,
  );
  await tx.execute(rawSql`set local role basewyse_app`);
}

export function createDatabase(url: string) {
  const { client, db } = connect(url);
  return {
    db,
    client,
    withWorkspace: <T>(workspaceId: string, fn: (tx: Transaction) => Promise<T>, scope?: Scope) =>
      withWorkspace(db, workspaceId, fn, scope),
    close: () => client.end(),
  };
}

let shared: ReturnType<typeof createDatabase> | undefined;

/** The process-wide connection pool, from DATABASE_URL. */
export function getDatabase() {
  if (!shared) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL is not set");
    }
    shared = createDatabase(url);
  }
  return shared;
}
