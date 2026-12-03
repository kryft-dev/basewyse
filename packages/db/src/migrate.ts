// Applies pending migrations, then exits. The Docker image runs this before the app starts;
// an advisory lock keeps two containers starting at once from racing each other.
//
// It connects as the owner of the tables (MIGRATION_DATABASE_URL, or DATABASE_URL when that is
// unset), never as the role the app server uses. With APP_DATABASE_PASSWORD set it also lets
// the server role, basewyse_server, sign in with that password (docs/database-roles.md).
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const LOCK_ID = 727_001;

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("Set MIGRATION_DATABASE_URL (or DATABASE_URL) to the database owner's address.");
  process.exit(1);
}
const serverPassword = process.env.APP_DATABASE_PASSWORD;
if (!serverPassword && process.env.REQUIRE_APP_DATABASE_PASSWORD) {
  console.error(
    "APP_DATABASE_PASSWORD is not set. The app connects to Postgres as basewyse_server with it " +
      "(docs/database-roles.md). Add one to .env, letters and digits only (`openssl rand -hex 32`), " +
      "and start again.",
  );
  process.exit(1);
}

const migrationsFolder =
  process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL("../migrations", import.meta.url));
const client = postgres(url, { max: 1, onnotice: () => {} });

try {
  await client`select pg_advisory_lock(${LOCK_ID})`;
  await migrate(drizzle({ client }), { migrationsFolder });
  if (serverPassword) {
    // ALTER ROLE takes no bind parameters, so let Postgres quote the password itself.
    const [{ statement }] = await client<Array<{ statement: string }>>`
      select format('ALTER ROLE basewyse_server WITH LOGIN PASSWORD %L', ${serverPassword}::text) as statement`;
    await client.unsafe(statement);
    process.stdout.write("basewyse_server can sign in with APP_DATABASE_PASSWORD\n");
  }
  await client`select pg_advisory_unlock(${LOCK_ID})`;
  process.stdout.write("Migrations applied\n");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.end();
}
