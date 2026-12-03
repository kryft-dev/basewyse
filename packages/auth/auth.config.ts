// Only for the Better Auth CLI: `vp run @basewyse/auth#schema` writes the auth tables to
// packages/db/src/schema/auth.generated.ts, which packages/db/src/schema/auth.ts is kept in step with.
import { createDatabase } from "@basewyse/db";
import { Redis } from "ioredis";

import { createAuth } from "./src/index.ts";

export const auth = createAuth({
  // Nothing connects: the CLI only reads the configuration.
  db: createDatabase("postgres://localhost/schema-only").db,
  redis: new Redis({ lazyConnect: true }),
  baseURL: "http://localhost:3000",
  secret: "schema-generation-only-not-a-secret",
  sendMagicLink: async () => {},
});
