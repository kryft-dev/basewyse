import { ORPCError } from "@orpc/client";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { Button } from "@ui-sdk/react/button";
import { useRef, useState } from "react";

import { CenteredCard } from "#/components/centered-card.tsx";
import { BrandMark } from "#/components/portal-shell.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { client } from "#/lib/orpc.ts";
import { getMe } from "#/lib/session.ts";

type Workspace = Awaited<ReturnType<typeof client.workspace.list>>[number];

async function landing(workspaces: Array<Workspace>, activeId: string | null | undefined) {
  const [first] = workspaces;
  if (!first) {
    return "/welcome";
  }
  const active = workspaces.find((workspace) => workspace.id === activeId);
  if (!active) {
    await client.workspace.setActive({ workspaceId: first.id });
  }
  return (active ?? first).client ? "/portal" : "/inbox";
}

export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const me = await getMe();
    if (!me) {
      throw redirect({ to: "/sign-in" });
    }
    const invitations = await client.invitation.pending();
    if (invitations.length) {
      return { me, invitations };
    }
    throw redirect({ to: await landing(await client.workspace.list(), me.activeWorkspaceId) });
  },
  headers: () => ({ "Cache-Control": "private, no-store" }),
  head: () => ({ meta: [{ title: "Your invitations · Basewyse" }] }),
  component: Invitations,
  errorComponent: EntryError,
});

function EntryError() {
  return (
    <CenteredCard>
      <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">
        Couldn’t load your account
      </h1>
      <p className="mt-3 mb-6 text-[15px] leading-relaxed text-muted">
        Check your connection and try again.
      </p>
      <Button className="btn btn-accent w-full" onClick={() => window.location.reload()}>
        Try again
      </Button>
    </CenteredCard>
  );
}

function Invitations() {
  const { me, invitations } = Route.useRouteContext();
  const acting = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ action: string; message: string } | null>(null);
  const [unavailable, setUnavailable] = useState<Array<string>>([]);

  async function act(action: string, run: () => Promise<void>) {
    if (acting.current) {
      return;
    }
    acting.current = true;
    setBusy(action);
    setError(null);
    try {
      await run();
    } catch (error_) {
      if (action === "continue" || action === "sign-out") {
        setError({ action, message: "Something went wrong. Try again." });
      } else if (error_ instanceof ORPCError && error_.code === "NOT_FOUND") {
        setUnavailable((previous) => [...previous, action]);
        setError({
          action,
          message: "That invitation is no longer available. Ask the sender for a new one.",
        });
      } else {
        setError({ action, message: "Couldn’t confirm that invitation. Try accepting it again." });
      }
      acting.current = false;
      setBusy(null);
    }
  }

  const accept = (id: string) =>
    act(id, async () => {
      const accepted = await client.invitation.accept({ id });
      // The next workspace must load with a fresh query cache.
      window.location.replace(accepted.client ? "/portal" : "/inbox");
    });

  const skip = () =>
    act("continue", async () => {
      const account = await getMe();
      if (!account) {
        window.location.replace("/sign-in");
        return;
      }
      const workspaces = await client.workspace.list();
      window.location.replace(await landing(workspaces, account.activeWorkspaceId));
    });

  const signOut = () =>
    act("sign-out", async () => {
      const result = await authClient.signOut();
      if (result.error) {
        throw new Error("Sign-out failed.");
      }
      window.location.replace("/sign-in");
    });

  return (
    <CenteredCard>
      <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">
        Your invitations
      </h1>
      <p className="mt-3 mb-6 text-[15px] leading-relaxed text-muted">
        Signed in as <strong className="font-semibold text-ink">{me.user.email}</strong>.
      </p>
      {error && (
        <p role="alert" className="field-error mb-4">
          {error.message}
        </p>
      )}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {invitations.map((invite) => (
          <li key={invite.id} className="glass rounded-[20px] p-4">
            <div className="mb-4 flex items-center gap-3">
              <BrandMark brand={invite.workspace} />
              <div className="min-w-0">
                <h2 className="m-0 text-[17px] leading-tight font-semibold break-words">
                  {invite.workspace.name}
                </h2>
                <p className="mt-1 mb-0 text-sm break-words text-muted">
                  {invite.client
                    ? invite.company
                      ? `Client portal for ${invite.company}`
                      : "Client portal"
                    : invite.roles.length
                      ? `Team · ${invite.roles.join(", ")}`
                      : "Team"}
                </p>
              </div>
            </div>
            <Button
              className="btn btn-accent w-full"
              disabled={(busy !== null && busy !== invite.id) || unavailable.includes(invite.id)}
              pendingAnnouncement="Joining"
              onClick={() => accept(invite.id)}
            >
              <span data-show="pending" className="spinner" aria-hidden="true" />
              {error?.action === invite.id && !unavailable.includes(invite.id)
                ? "Try accepting again"
                : "Accept invitation"}
            </Button>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-col gap-2">
        <Button
          className="btn btn-glass w-full"
          disabled={busy !== null && busy !== "continue"}
          onClick={skip}
        >
          Continue without accepting
        </Button>
        <Button
          className="btn w-full text-muted hover:text-ink"
          disabled={busy !== null && busy !== "sign-out"}
          onClick={signOut}
        >
          Sign out
        </Button>
      </div>
    </CenteredCard>
  );
}
