import type { Auth } from "@basewyse/auth";
import type { createDatabase } from "@basewyse/db";

import type { AccessCache } from "./access.ts";
import type { Limiter } from "./limits.ts";
import type { Publisher } from "./realtime.ts";
import type { FileStore } from "./storage.ts";

/** An invite to send: its link is `<instance>/invite?token=<token>` (docs/api.md). */
export interface InvitationMail {
  email: string;
  token: string;
  workspaceName: string;
  invitedByName: string;
  /** The names of the roles the invite gives. */
  roles: Array<string>;
  /** For a client: the company they will see the portal for. */
  companyName: string | null;
  expiresAt: Date;
}

/**
 * A reminder to a client about an invoice still owed (`invoice.remind`). The portal link is
 * scoped to the invoice’s workspace.
 */
export interface InvoiceReminderMail {
  workspaceId: string;
  to: Array<string>;
  invoiceId: string;
  /** INV-0042 */
  label: string;
  workspaceName: string;
  companyName: string;
  currency: string;
  /** Still owed, in minor units of `currency`. */
  dueMinor: number;
  dueOn: string | null;
  sentByName: string;
}

/** What every procedure gets. The web app, the phone app and the public API all build it the same way. */
export interface ApiContext {
  /** The request's headers: Better Auth reads the session cookie or bearer token from them. */
  headers: Headers;
  auth: Auth;
  database: ReturnType<typeof createDatabase>;
  realtime: Publisher;
  /** Email the API sends itself. Sign-in links go through Better Auth instead. */
  mail: {
    sendInvitation: (mail: InvitationMail) => Promise<void>;
    sendInvoiceReminder: (mail: InvoiceReminderMail) => Promise<void>;
  };
  /** Caps on what callers can make the instance do over and over, such as emailing invites. */
  limiter: Limiter;
  /**
   * The caller's address, as the HTTP entry point worked it out (`clientAddress` in http.ts).
   * Calls made before signing in are rate-limited by it. Missing when not known.
   */
  clientAddress?: string;
  /**
   * Members' permissions, cached between calls (Valkey in the app). Without it every call reads
   * them from the database.
   */
  accessCache?: AccessCache;
  /** Where uploaded files' bytes go (storage.ts). Without it, the folder in FILES_DIR. */
  files?: FileStore;
}
