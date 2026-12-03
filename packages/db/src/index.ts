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

/**
 * Runs `fn` in a transaction scoped to one workspace. Inside it the connection acts as the
 * `basewyse_app` role with `app.workspace_id` set, so row-level security hides every other
 * workspace's rows even if a query forgets its `workspace_id` filter.
 */
export function withWorkspace<T>(
  db: Database,
  workspaceId: string,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(rawSql`select set_config('app.workspace_id', ${workspaceId}, true)`);
    await tx.execute(rawSql`set local role basewyse_app`);
    return fn(tx);
  });
}

export function createDatabase(url: string) {
  const { client, db } = connect(url);
  return {
    db,
    client,
    withWorkspace: <T>(workspaceId: string, fn: (tx: Transaction) => Promise<T>) =>
      withWorkspace(db, workspaceId, fn),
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
