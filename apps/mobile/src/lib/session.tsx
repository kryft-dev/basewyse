import { ORPCError } from "@orpc/client";
import { parse, useLinkingURL } from "expo-linking";
import { createContext, use, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { createApi, describeError, isUnauthorized } from "./api";
import type { ApiClient, Me, PendingInvitation, Workspace } from "./api";
import { createAuth, SIGN_IN_CALLBACK } from "./auth";
import type { AuthClient } from "./auth";
import { loadInstance, saveInstance } from "./instance";

/**
 * Where the person is in sign-in, invitation review, or a workspace.
 */
export type SessionStatus =
  | "loading"
  | "signed-out"
  | "invitations"
  | "no-workspace"
  | "ready"
  | "unreachable";

interface Connection {
  instance: string;
  auth: AuthClient;
  api: ApiClient;
}

interface SessionValue {
  status: SessionStatus;
  instance: string | null;
  me: Me | null;
  workspace: Workspace | null;
  invitations: Array<PendingInvitation>;
  /** A client member in the active workspace, who gets the portal instead of the agency's tabs. */
  client: boolean;
  /**
   * Whether the member may do `permission` in the active workspace, to show only the tabs and
   * buttons they can use (docs/adr/0014-roles-and-permissions.md). The API checks again.
   */
  can: (permission: string) => boolean;
  /** Set while the app spends a sign-in link it was opened with. */
  verifying: boolean;
  /** Why the last sign-in link or load failed, in words a person can act on. */
  error: string | null;
  api: ApiClient | null;
  getCookie: () => Promise<string>;
  requestLink: (instance: string, email: string) => Promise<void>;
  acceptInvitation: (id: string) => Promise<void>;
  skipInvitations: () => Promise<void>;
  createWorkspace: (name: string) => Promise<void>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function useSession() {
  const value = use(SessionContext);
  if (!value) {
    throw new Error("useSession is used outside SessionProvider.");
  }
  return value;
}

/** A sign-in link the app was opened with: `basewyse://sign-in?token=…`. */
function signInToken(url: string | null): string | null {
  if (!url) {
    return null;
  }
  const parsed = parse(url);
  const place = `${parsed.hostname ?? ""}/${parsed.path ?? ""}`;
  const token = parsed.queryParams?.token;
  return place.includes("sign-in") && typeof token === "string" && token ? token : null;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [connection, setConnection] = useState<Connection | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [invitations, setInvitations] = useState<Array<PendingInvitation>>([]);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connectionRef = useRef<Connection | null>(null);
  // Invitation review happens once on startup or sign-in, before opening a workspace.
  const reviewedInvitations = useRef(false);
  const loadVersion = useRef(0);
  const spentTokens = useRef(new Set<string>());
  /** Set once a sign-in link takes over, so the start-up check cannot overwrite its result. */
  const linkTookOver = useRef(false);

  const connect = useCallback((instance: string) => {
    if (connectionRef.current?.instance === instance) {
      return connectionRef.current;
    }
    const auth = createAuth(instance);
    const next = { instance, auth, api: createApi(instance, auth) };
    connectionRef.current = next;
    reviewedInvitations.current = false;
    setConnection(next);
    return next;
  }, []);

  /** Asks the instance who is signed in and settles on a workspace. */
  const load = useCallback(async (current: Connection, acceptedWorkspaceId?: string) => {
    const version = ++loadVersion.current;
    const isCurrent = () => version === loadVersion.current && connectionRef.current === current;

    try {
      let who = await current.api.me();
      if (!reviewedInvitations.current) {
        const pending = await current.api.invitation.pending().catch((error_: unknown) => {
          if (error_ instanceof ORPCError && error_.code === "NOT_FOUND") {
            throw new ORPCError("NOT_FOUND", {
              cause: error_,
              message: "Ask your Basewyse administrator to update the server, then try again.",
            });
          }
          throw error_;
        });
        if (!isCurrent()) {
          return;
        }
        if (pending.length) {
          setMe(who);
          setWorkspace(null);
          setInvitations(pending);
          setError(null);
          setStatus("invitations");
          return;
        }
        reviewedInvitations.current = true;
      }
      const workspaces = await current.api.workspace.list();
      if (!isCurrent()) {
        return;
      }
      const active =
        workspaces.find((item) => item.id === (acceptedWorkspaceId ?? who.activeWorkspaceId)) ??
        workspaces[0] ??
        null;
      if (acceptedWorkspaceId && active?.id !== acceptedWorkspaceId) {
        throw new Error("Could not open the invited workspace.");
      }
      if (active && active.id !== who.activeWorkspaceId) {
        await current.api.workspace.setActive({ workspaceId: active.id });
        // `me` names the membership in the active workspace, which has just changed.
        who = await current.api.me();
      }
      if (!isCurrent()) {
        return;
      }
      setMe(who);
      setWorkspace(active);
      setInvitations([]);
      setError(null);
      setStatus(active ? "ready" : "no-workspace");
    } catch (error_) {
      if (!isCurrent()) {
        return;
      }
      if (acceptedWorkspaceId && !isUnauthorized(error_)) {
        // Keep the invitation screen available so the same accept can retry activation.
        throw error_;
      }
      setMe(null);
      setWorkspace(null);
      setInvitations([]);
      if (isUnauthorized(error_)) {
        reviewedInvitations.current = false;
        setStatus("signed-out");
      } else {
        setError(describeError(error_));
        setStatus("unreachable");
      }
    }
  }, []);

  const reload = useCallback(async () => {
    if (connectionRef.current) {
      await load(connectionRef.current);
    }
  }, [load]);

  // On start: reconnect to the instance this phone used last, if any.
  useEffect(() => {
    void loadInstance().then(async (instance) => {
      if (linkTookOver.current) {
        return;
      }
      if (!instance) {
        setStatus("signed-out");
        return;
      }
      const current = connect(instance);
      const cookie = await current.auth.getCookie();
      if (linkTookOver.current) {
        return;
      }
      if (!cookie) {
        setStatus("signed-out");
        return;
      }
      await load(current);
    });
  }, [connect, load]);

  // Sign-in links, whether they start the app cold or arrive while it is open.
  const url = useLinkingURL();
  useEffect(() => {
    const token = signInToken(url);
    if (!token || spentTokens.current.has(token)) {
      return;
    }
    spentTokens.current.add(token);
    linkTookOver.current = true;
    loadVersion.current++;
    void (async () => {
      const instance = connectionRef.current?.instance ?? (await loadInstance());
      if (!instance) {
        setError("Enter your Basewyse address and ask for a new link.");
        setStatus("signed-out");
        return;
      }
      const current = connect(instance);
      setVerifying(true);
      setError(null);
      // A spent or expired token makes the server redirect to its own error page, which the
      // phone may not be able to reach, so a thrown error means the same as an error result.
      const verified = await current.auth.magicLink
        .verify({ query: { token } })
        .then((result) => !result.error)
        .catch(() => false);
      if (!verified) {
        setVerifying(false);
        setError("That link has expired or was already used. Ask for a new one.");
        setStatus((previous) => (previous === "loading" ? "signed-out" : previous));
        return;
      }
      reviewedInvitations.current = false;
      await load(current);
      setVerifying(false);
    })();
  }, [url, connect, load]);

  const requestLink = useCallback(
    async (instance: string, email: string) => {
      const current = connect(instance);
      await saveInstance(instance);
      setError(null);
      const result = await current.auth.signIn.magicLink({ email, callbackURL: SIGN_IN_CALLBACK });
      if (result.error) {
        const { status } = result.error;
        throw new Error(
          status === 429
            ? "Too many tries. Wait a minute, then try again."
            : status
              ? "We could not send the email. Try again."
              : `Could not reach ${instance}. Check the address and your connection.`,
        );
      }
    },
    [connect],
  );

  const createWorkspace = useCallback(
    async (name: string) => {
      const current = connectionRef.current;
      if (!current) {
        return;
      }
      await current.api.workspace.create({ name });
      await load(current);
    },
    [load],
  );

  const skipInvitations = useCallback(async () => {
    const current = connectionRef.current;
    if (current) {
      reviewedInvitations.current = true;
      await load(current);
    }
  }, [load]);

  const acceptInvitation = useCallback(
    async (id: string) => {
      const current = connectionRef.current;
      if (current) {
        const version = loadVersion.current;
        const accepted = await current.api.invitation.accept({ id });
        if (connectionRef.current !== current || version !== loadVersion.current) {
          throw new Error("Sign-in changed while accepting the invitation.");
        }
        reviewedInvitations.current = true;
        await load(current, accepted.workspaceId);
      }
    },
    [load],
  );

  const signOut = useCallback(async () => {
    loadVersion.current++;
    const current = connectionRef.current;
    if (current) {
      // Clears the stored cookie even when the instance cannot be reached.
      await current.auth.signOut().catch(() => {});
    }
    setMe(null);
    setWorkspace(null);
    setInvitations([]);
    reviewedInvitations.current = false;
    setError(null);
    setStatus("signed-out");
  }, []);

  const getCookie = useCallback(
    async () => (connectionRef.current ? connectionRef.current.auth.getCookie() : ""),
    [],
  );

  return (
    <SessionContext
      value={{
        status,
        instance: connection?.instance ?? null,
        me,
        workspace,
        invitations,
        client: workspace?.client ?? false,
        can: (permission) => me?.membership?.permissions.includes(permission) ?? false,
        verifying,
        error,
        api: connection?.api ?? null,
        getCookie,
        requestLink,
        acceptInvitation,
        skipInvitations,
        createWorkspace,
        signOut,
        reload,
      }}
    >
      {children}
    </SessionContext>
  );
}
