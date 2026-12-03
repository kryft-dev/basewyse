import { Button } from "@ui-sdk/react/button";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import { CenteredCard } from "#/components/centered-card.tsx";
import { authClient } from "#/lib/auth-client.ts";

/** The phone app's scheme. Only links the phone app asked for are handed to it. */
const PHONE_SCHEME = "basewyse://";

/**
 * Where the emailed link lands. The page, not the link itself, spends the one-time token, so
 * mail scanners that open links do not sign anyone in. A link the phone app asked for carries a
 * basewyse:// callback: the page passes the unspent token to the app, which verifies it itself
 * and keeps the session (docs/api.md).
 */
export const Route = createFileRoute("/sign-in/link")({
  validateSearch: z.object({ token: z.string().optional(), callbackURL: z.string().optional() }),
  head: () => ({ meta: [{ title: "Signing in · Basewyse" }] }),
  component: MagicLinkLanding,
});

function MagicLinkLanding() {
  const { token, callbackURL } = Route.useSearch();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(!token);
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) {
      return;
    }
    started.current = true;
    if (callbackURL?.startsWith(PHONE_SCHEME)) {
      const app = new URL(callbackURL);
      app.searchParams.set("token", token);
      window.location.replace(app.toString());
      return;
    }
    void authClient.magicLink.verify({ query: { token } }).then((result) => {
      if (result.error) {
        setFailed(true);
      } else {
        void navigate({ to: "/", replace: true });
      }
    });
  }, [token, callbackURL, navigate]);

  if (failed) {
    return (
      <CenteredCard>
        <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">
          This link has expired
        </h1>
        <p className="mt-3 mb-8 text-[15px] leading-relaxed text-muted">
          Sign-in links work once, for 15 minutes. Ask for a new one.
        </p>
        <Button className="btn btn-accent w-full" onClick={() => navigate({ to: "/sign-in" })}>
          Get a new link
        </Button>
      </CenteredCard>
    );
  }

  return (
    <CenteredCard>
      <div role="status" className="flex items-center gap-3">
        <span className="spinner text-accent" aria-hidden="true" />
        <span className="text-[17px] font-semibold">Signing you in…</span>
      </div>
    </CenteredCard>
  );
}
