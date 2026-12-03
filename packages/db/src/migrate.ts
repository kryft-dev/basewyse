// Applies pending migrations, then exits. The Docker image runs this before the app starts;
// an advisory lock keeps two containers starting at once from racing each other.
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const LOCK_ID = 727_001;

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const migrationsFolder =
  process.env.MIGRATIONS_DIR ?? fileURLToPath(new URL("../migrations", import.meta.url));
const client = postgres(url, { max: 1, onnotice: () => {} });

try {
  await client`select pg_advisory_lock(${LOCK_ID})`;
  await migrate(drizzle({ client }), { migrationsFolder });
  await client`select pg_advisory_unlock(${LOCK_ID})`;
  process.stdout.write("Migrations applied\n");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.end();
}
