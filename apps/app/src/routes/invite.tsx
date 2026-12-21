import { Button } from "@ui-sdk/react/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import { CenteredCard } from "#/components/centered-card.tsx";
import { BrandMark } from "#/components/portal-shell.tsx";
import { accentStyle } from "#/lib/brand.ts";

/** What `/api/auth/invitation/preview` answers (docs/api.md). */
const Preview = z.object({
  email: z.string(),
  /** A client invite, for `company`. */
  client: z.boolean(),
  /** The names of the roles it gives. */
  roles: z.array(z.string()),
  state: z.enum(["pending", "accepted", "canceled", "expired"]),
  company: z.string().nullable(),
  workspace: z.object({
    name: z.string(),
    logo: z.string().nullable(),
    accentColor: z.string().nullable(),
  }),
});
type Preview = z.infer<typeof Preview>;

async function preview(token: string): Promise<Preview | null> {
  const response = await fetch(`/api/auth/invitation/preview?token=${encodeURIComponent(token)}`);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Preview failed: ${response.status}`);
  }
  return Preview.parse(await response.json());
}

/**
 * Where an invite email's link lands (CONTEXT.md, Invite). It says what the invite is for and
 * accepts it only when the person presses the button, so a mail scanner that opens links cannot
 * spend it. Accepting signs them in, creating their user if needed.
 */
export const Route = createFileRoute("/invite")({
  validateSearch: z.object({ token: z.string().optional() }),
  head: () => ({ meta: [{ title: "Your invite · Basewyse" }] }),
  ssr: false,
  component: InvitePage,
});

/** "CEO", "CEO and CFO", "Developer, Designer and Editor". */
const listed = (names: ReadonlyArray<string>) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

function InvitePage() {
  const { token } = Route.useSearch();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => (token ? preview(token) : Promise.resolve(null)),
    retry: false,
  });

  if (invite.isPending) {
    return (
      <CenteredCard>
        <div role="status" className="flex items-center gap-3">
          <span className="spinner text-accent" aria-hidden="true" />
          <span className="text-[17px] font-semibold">Opening your invite…</span>
        </div>
      </CenteredCard>
    );
  }

  const data = invite.data;
  if (!data || data.state !== "pending") {
    const words =
      data?.state === "expired"
        ? "This invite has expired. Ask whoever sent it for a new one."
        : data?.state === "accepted"
          ? "This invite was already accepted. Sign in with the same email address."
          : "This invite link is not valid any more. Ask whoever sent it for a new one.";
    return (
      <CenteredCard>
        <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">
          This invite cannot be used
        </h1>
        <p className="mt-3 mb-8 text-[15px] leading-relaxed text-muted">{words}</p>
        <Button className="btn btn-accent w-full" onClick={() => navigate({ to: "/sign-in" })}>
          Go to sign in
        </Button>
      </CenteredCard>
    );
  }

  const as = data.client
    ? `to follow ${data.company ?? "your company"}'s projects, invoices and conversations with the team`
    : data.roles.length > 0
      ? `as ${listed(data.roles)}`
      : "";

  const accept = async () => {
    setError(null);
    const response = await fetch("/api/auth/invitation/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) {
      setError("We could not accept the invite. It may have just been used or cancelled.");
      void invite.refetch();
      return;
    }
    const joined = z.object({ client: z.boolean() }).parse(await response.json());
    window.location.replace(joined.client ? "/portal" : "/inbox");
  };

  return (
    <div style={accentStyle(data.workspace.accentColor)}>
      <CenteredCard>
        <div className="mb-6 flex items-center gap-3">
          <BrandMark brand={data.workspace} size={48} />
          <span className="text-[17px] font-semibold">{data.workspace.name}</span>
        </div>
        <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">
          Join {data.workspace.name}
        </h1>
        <p className="mt-3 mb-2 text-[15px] leading-relaxed text-muted">You are invited {as}.</p>
        <p className="mt-0 mb-8 text-[15px] leading-relaxed text-muted">
          Accepting signs you in as <span className="font-semibold text-ink">{data.email}</span>.
        </p>
        {error && (
          <p role="alert" className="field-error mt-0 mb-4">
            {error}
          </p>
        )}
        <Button className="btn btn-accent w-full" pendingAnnouncement="Joining" onClick={accept}>
          <span data-show="pending" className="spinner" aria-hidden="true" />
          Accept the invite
        </Button>
      </CenteredCard>
    </div>
  );
}
