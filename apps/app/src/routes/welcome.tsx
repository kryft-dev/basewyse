import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { CenteredCard } from "#/components/centered-card.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client } from "#/lib/orpc.ts";
import { getMe } from "#/lib/session.ts";

// Sign up (CONTEXT.md): a new workspace with the signed-in person as its first owner.
export const Route = createFileRoute("/welcome")({
  beforeLoad: async () => {
    const me = await getMe();
    if (!me) {
      throw redirect({ to: "/sign-in" });
    }
    return { me };
  },
  head: () => ({ meta: [{ title: "Set up your workspace · Basewyse" }] }),
  component: Welcome,
});

function Welcome() {
  const { me } = Route.useRouteContext();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const suggestedName = me.user.email.startsWith(me.user.name) ? "" : me.user.name;

  async function create(form: HTMLFormElement) {
    const data = new FormData(form);
    setError(null);
    try {
      await client.setName({ name: String(data.get("name")) });
      await client.workspace.create({ name: String(data.get("workspace")) });
      await navigate({ to: "/inbox" });
    } catch {
      setError("We could not create the workspace. Try again.");
    }
  }

  return (
    <CenteredCard>
      <h1 className="m-0 text-[30px] leading-tight font-bold tracking-[-0.03em]">
        Set up your workspace
      </h1>
      <p className="mt-2 mb-7 text-[15px] leading-relaxed text-muted">
        One workspace for your agency. You can invite your team after.
      </p>
      <form noValidate onSubmit={(event) => event.preventDefault()} className="flex flex-col gap-5">
        <Field name="name">
          <FieldLabel className="label">Your name</FieldLabel>
          <Input
            className="control"
            required
            autoComplete="name"
            defaultValue={suggestedName}
            maxLength={80}
          />
          <FieldError className="field-error" match="valueMissing">
            Enter your name.
          </FieldError>
        </Field>
        <Field name="workspace" invalid={error ? true : undefined}>
          <FieldLabel className="label">Agency name</FieldLabel>
          <Input
            className="control"
            required
            autoComplete="organization"
            placeholder="Harbor Studio"
            maxLength={80}
            onValueChange={() => setError(null)}
          />
          <FieldError className="field-error" match="valueMissing">
            Enter the name of your agency.
          </FieldError>
          {error && (
            <FieldError className="field-error" match>
              {error}
            </FieldError>
          )}
        </Field>
        <SubmitButton className="btn btn-accent mt-1 w-full" onSubmit={create}>
          Create workspace
        </SubmitButton>
      </form>
    </CenteredCard>
  );
}
