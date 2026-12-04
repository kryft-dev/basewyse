// Who may hold the realtime socket (ADR 0008, docs/api.md). Checked at the handshake, and again
// while the socket is open, so signing out or leaving a workspace also ends its events.
import type { Auth } from "@basewyse/auth";

import type { ApiContext } from "./context.ts";
import { fromAllowedOrigin } from "./http.ts";
import { findMembership, isClient } from "./procedures.ts";

export type SocketAccess =
  | { ok: true; workspaceId: string; membershipId: string; client: boolean }
  | { ok: false; status: 401 | 403 | 409; message: string };

export async function authorizeSocket(options: {
  headers: Headers;
  auth: Auth;
  database: ApiContext["database"];
  trustedOrigins: ReadonlyArray<string>;
  /** The workspace an open socket is in. Omit at the handshake to use the session's active one. */
  workspaceId?: string;
}): Promise<SocketAccess> {
  const { headers, auth, database, trustedOrigins } = options;
  // Browsers send cookies with a socket handshake from any site, and the socket has no CORS to
  // stop another site reading it, so the origin has to be checked here.
  if (!fromAllowedOrigin(headers, trustedOrigins)) {
    return { ok: false, status: 403, message: "This socket was opened from another site." };
  }
  const result = await auth.api.getSession({ headers });
  if (!result) {
    return { ok: false, status: 401, message: "Sign in first." };
  }
  const workspaceId = options.workspaceId ?? result.session.activeOrganizationId;
  if (!workspaceId) {
    return { ok: false, status: 409, message: "Choose a workspace first." };
  }
  const member = await findMembership(database, workspaceId, result.user.id);
  if (!member) {
    return { ok: false, status: 403, message: "You are not a member of this workspace." };
  }
  return { ok: true, workspaceId, membershipId: member.id, client: isClient(member.role) };
}
