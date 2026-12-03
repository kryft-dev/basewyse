import type { Auth } from "@basewyse/auth";
import type { createDatabase } from "@basewyse/db";

import type { Publisher } from "./realtime.ts";

/** What every procedure gets. The web app, the phone app and the public API all build it the same way. */
export interface ApiContext {
  /** The request's headers: Better Auth reads the session cookie or bearer token from them. */
  headers: Headers;
  auth: Auth;
  database: ReturnType<typeof createDatabase>;
  realtime: Publisher;
}
