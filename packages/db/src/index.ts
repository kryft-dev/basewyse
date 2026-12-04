import { sql as rawSql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { schema } from "./schema/index.ts";

export { schema };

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
 * Who a workspace transaction is for, beyond the workspace. A client member's transaction is
 * scoped to their company, so row-level security also hides every other company's projects,
 * channels and invoices, and all tasks, deals and the ledger's workings (ADR 0003).
 */
export interface Scope {
  /** The client member's company. Null or missing for everyone who does the work. */
  clientCompanyId?: string | null;
  /** Whether the caller is a client member: one with no company sees nothing of any company. */
  client?: boolean;
  /**
   * A staff member's membership: someone who does the work but is neither an owner nor an admin.
   * Their transaction then sees no money, and only the projects, tasks, deals and channels that
   * are theirs (docs/database-roles.md). Null or missing for owners, admins and clients.
   */
  staffMembershipId?: string | null;
}

/**
 * Runs `fn` in a transaction scoped to one workspace. Inside it the connection acts as the
 * `basewyse_app` role with `app.workspace_id` set, so row-level security hides every other
 * workspace's rows even if a query forgets its `workspace_id` filter. For a client member,
 * `app.client_company_id` narrows it further to their company, and for a staff member
 * `app.staff_membership_id` narrows it to what is theirs.
 */
export function withWorkspace<T>(
  db: Database,
  workspaceId: string,
  fn: (tx: Transaction) => Promise<T>,
  scope: Scope = {},
): Promise<T> {
  const company = scope.client ? (scope.clientCompanyId ?? NO_COMPANY) : "";
  const staff = scope.client ? "" : (scope.staffMembershipId ?? "");
  return db.transaction(async (tx) => {
    await tx.execute(
      rawSql`select set_config('app.workspace_id', ${workspaceId}, true), set_config('app.client_company_id', ${company}, true), set_config('app.staff_membership_id', ${staff}, true)`,
    );
    await tx.execute(rawSql`set local role basewyse_app`);
    return fn(tx);
  });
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
