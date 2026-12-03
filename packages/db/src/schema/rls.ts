import { sql } from "drizzle-orm";
import { pgRole } from "drizzle-orm/pg-core";

/**
 * The role every workspace query runs as. It is not a superuser and does not own the tables,
 * so row-level security always applies to it. Created by the first migration.
 */
export const appRole = pgRole("basewyse_app").existing();

/** The workspace the current transaction is scoped to, set by `withWorkspace`. Null when unset, so nothing matches. */
export const currentWorkspaceId = sql`nullif(current_setting('app.workspace_id', true), '')::uuid`;
