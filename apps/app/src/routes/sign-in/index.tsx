import { Button } from "@ui-sdk/react/button";
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import { CenteredCard } from "#/components/centered-card.tsx";
import { Icon } from "#/components/icons.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { portalInvoiceDestination } from "#/lib/portal-invoice-path.ts";
import { getMe } from "#/lib/session.ts";

export const Route = createFileRoute("/sign-in/")({
  validateSearch: z.object({ error: z.string().optional(), returnTo: z.string().optional() }),
  beforeLoad: async ({ search }) => {
    if (await getMe()) {
      throw redirect({ href: portalInvoiceDestination(search.returnTo)?.href ?? "/" });
    }
  },
  head: () => ({ meta: [{ title: "Sign in · Basewyse" }] }),
  component: SignIn,
});

function SignIn() {
  const { error: linkError, returnTo } = Route.useSearch();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    linkError ? "That link has expired or was already used." : null,
  );

  async function send(email: string) {
    setError(null);
    const result = await authClient.signIn.magicLink({
      email,
      callbackURL: portalInvoiceDestination(returnTo)?.href ?? "/",
    });
    if (result.error) {
      setError(
        result.error.status === 429
          ? "Too many tries. Wait a minute, then try again."
          : result.error.code === "INVALID_ORIGIN"
            ? // Opened at an address other than BETTER_AUTH_URL, such as 127.0.0.1 or an IP.
              `Basewyse is set up for another address. Open it there, or set BETTER_AUTH_URL to ${window.location.origin}.`
            : "We could not send the email. Try again.",
      );
      return;
    }
    setSentTo(email);
  }

  if (sentTo) {
    return (
      <CenteredCard>
        <div className="mb-5 grid size-12 place-items-center rounded-full bg-[var(--bw-glass-strong)] shadow-sm">
          <Icon name="mail" size={22} color="var(--bw-accent)" />
        </div>
        <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">
          Check your email
        </h1>
        <p className="mt-3 mb-8 text-[15px] leading-relaxed text-muted" role="status">
          We sent a sign-in link to <strong className="font-semibold text-ink">{sentTo}</strong>. It
          works once, for 15 minutes.
        </p>
        <Button className="btn btn-glass w-full" onClick={() => setSentTo(null)}>
          Use a different email
        </Button>
      </CenteredCard>
    );
  }

  return (
    <CenteredCard>
      <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">Sign in</h1>
      <p className="mt-2 mb-7 text-[15px] leading-relaxed text-muted">
        We will email you a link. No password to remember.
      </p>
      <form noValidate onSubmit={(event) => event.preventDefault()}>
        <Field name="email" invalid={error ? true : undefined}>
          <FieldLabel className="label">Email</FieldLabel>
          <Input
            className="control"
            type="email"
            required
            autoComplete="email"
            autoFocus
            placeholder="you@agency.com"
            onValueChange={() => setError(null)}
          />
          <FieldError className="field-error" match="valueMissing">
            Enter your email address.
          </FieldError>
          <FieldError className="field-error" match="typeMismatch">
            Enter an email address like you@agency.com.
          </FieldError>
          {error && (
            <FieldError className="field-error" match>
              {error}
            </FieldError>
          )}
        </Field>
        <SubmitButton
          onSubmit={(form) => send(String(new FormData(form).get("email") ?? "").trim())}
        >
          Email me a link
        </SubmitButton>
      </form>
    </CenteredCard>
  );
}
