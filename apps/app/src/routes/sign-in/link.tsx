import { isAndroid, isPhone, linkHandoff } from "@basewyse/auth/sign-in-link";
import type { LinkHandoff } from "@basewyse/auth/sign-in-link";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";

import { CenteredCard } from "#/components/centered-card.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { portalInvoiceDestination } from "#/lib/portal-invoice-path.ts";

/**
 * Where the emailed link lands. The page, not the link itself, spends the one-time token, so
 * mail scanners that open links do not sign anyone in. A link the phone app asked for carries a
 * basewyse:// callback: the page passes the unspent token to the app, which verifies it itself
 * and keeps the session (docs/api.md).
 *
 * The server-rendered page works before, and without, the page's script: a browser may block
 * an app opening when no one tapped anything, and an old browser may never run the script at
 * all, so the person always has a real button to tap.
 */
export const Route = createFileRoute("/sign-in/link")({
  validateSearch: z.object({
    token: z.string().optional(),
    callbackURL: z.string().optional(),
    // Better Auth's, when a web sign-in through the form failed.
    error: z.string().optional(),
    // The Android fallback when the phone app is not installed.
    app: z.literal("missing").optional(),
  }),
  head: () => ({ meta: [{ title: "Signing in · Basewyse" }] }),
  component: MagicLinkLanding,
});

function MagicLinkLanding() {
  const { token, callbackURL, error, app } = Route.useSearch();
  const handoff = linkHandoff(token, callbackURL);
  if (error || handoff.kind === "none") {
    return <Expired returnTo={portalInvoiceDestination(callbackURL)?.href} />;
  }
  if (handoff.kind === "phone") {
    return <OpenInApp handoff={handoff} missing={app === "missing"} />;
  }
  return <WebSignIn handoff={handoff} />;
}

const heading = "m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]";
const lead = "mt-3 mb-8 text-[15px] leading-relaxed text-muted";

/**
 * Spends the token in this browser through Better Auth's verify endpoint, which sets the
 * session cookie and redirects. Needs no script. A form, not a link, so scanners that follow
 * the page's links still cannot spend the token.
 */
function VerifyForm({
  handoff,
  label,
  className,
}: {
  handoff: Extract<LinkHandoff, { kind: "web" }>;
  label: string;
  className: string;
}) {
  const returnTo = portalInvoiceDestination(handoff.callbackURL)?.href;
  const fields = returnTo
    ? {
        ...handoff.fields,
        errorCallbackURL: `${handoff.fields.errorCallbackURL}?${new URLSearchParams({
          callbackURL: returnTo,
        })}`,
      }
    : handoff.fields;
  return (
    <form method="get" action={handoff.action} className="m-0">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button type="submit" className={className}>
        {label}
      </button>
    </form>
  );
}

/** Which device the page is on; "server" while rendering on the server and before hydrating. */
type Device = "server" | "android" | "phone" | "computer";
const neverChanges = () => () => {};
function readDevice(): Device {
  const agent = navigator.userAgent;
  if (!isPhone(agent, navigator.maxTouchPoints)) {
    return "computer";
  }
  return isAndroid(agent) ? "android" : "phone";
}

function OpenInApp({
  handoff,
  missing,
}: {
  handoff: Extract<LinkHandoff, { kind: "phone" }>;
  missing: boolean;
}) {
  const device = useSyncExternalStore(neverChanges, readDevice, (): Device => "server");
  const onComputer = device === "computer";
  let href = handoff.appURL;
  if (device === "android") {
    // Chrome opens the app from an intent:// link, and comes back here if it is not installed.
    const fallback = new URL(window.location.href);
    fallback.searchParams.set("app", "missing");
    href = handoff.intentURL(fallback.toString());
  }
  const started = useRef(false);

  useEffect(() => {
    if (missing || started.current || device === "server" || device === "computer") {
      return;
    }
    started.current = true;
    // The browser may block this, as no one tapped anything; the button below then does it.
    window.location.href = href;
  }, [device, href, missing]);

  if (missing || onComputer) {
    // The token is still unspent, so it can sign in to the web app here instead.
    const here = linkHandoff(handoff.token, "/");
    return (
      <CenteredCard>
        <h1 className={heading}>
          {missing ? "Get the Basewyse app first" : "Open this link on your phone"}
        </h1>
        <p className={lead}>
          {missing
            ? "This link signs in to the Basewyse phone app, which is not on this phone. Install it and ask for a new link from the app, or sign in on the web."
            : "This link signs in to the Basewyse app on your phone. Open the email there and tap the link. It works once, for 15 minutes."}
        </p>
        {here.kind === "web" ? (
          <VerifyForm
            handoff={here}
            label="Sign in on the web instead"
            className="btn btn-glass w-full"
          />
        ) : null}
      </CenteredCard>
    );
  }

  return (
    <CenteredCard>
      <h1 className={heading}>Open the Basewyse app</h1>
      <p className={lead}>Tap the button to finish signing in on this phone.</p>
      <a href={href} className="btn btn-accent w-full no-underline">
        Open the Basewyse app
      </a>
      <p className="mt-6 mb-0 text-[14px] leading-relaxed text-muted">
        Nothing happens? Open the email on the phone you asked for the link on, with the Basewyse
        app installed.
      </p>
    </CenteredCard>
  );
}

function WebSignIn({ handoff }: { handoff: Extract<LinkHandoff, { kind: "web" }> }) {
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    void authClient.magicLink.verify({ query: { token: handoff.token } }).then((result) => {
      // A spent or expired token answers with a redirect, which fetch follows to an HTML page
      // rather than an error, so only an answer with a session counts as signed in.
      if (result.error || !result.data?.token) {
        setFailed(true);
      } else {
        void navigate({ href: handoff.callbackURL, replace: true });
      }
    });
  }, [handoff, navigate]);

  if (failed) {
    return <Expired returnTo={portalInvoiceDestination(handoff.callbackURL)?.href} />;
  }

  return (
    <CenteredCard>
      <div role="status" className="flex items-center gap-3">
        <span className="spinner text-accent" aria-hidden="true" />
        <span className="text-[17px] font-semibold">Signing you in…</span>
      </div>
      {/* For a browser that never runs the script; it appears only if signing in takes a while. */}
      <div className="reveal-late mt-8">
        <VerifyForm handoff={handoff} label="Continue" className="btn btn-glass w-full" />
      </div>
    </CenteredCard>
  );
}

function Expired({ returnTo }: { returnTo?: string }) {
  return (
    <CenteredCard>
      <h1 className={heading}>This link has expired</h1>
      <p className={lead}>Sign-in links work once, for 15 minutes. Ask for a new one.</p>
      <Link to="/sign-in" search={{ returnTo }} className="btn btn-accent w-full no-underline">
        Get a new link
      </Link>
    </CenteredCard>
  );
}
