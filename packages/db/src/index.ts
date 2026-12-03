import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { schema } from "./schema/index.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is not set");
}

// Plain Postgres over TCP, so Neon and a self-hosted Postgres run the same code.
export const sql = postgres(url);
export const db = drizzle(sql, { schema });
