import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Button } from "@ui-sdk/react/button";
import { ORPCError } from "@orpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { BrandMark } from "#/components/portal-shell.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { accentStyle } from "#/lib/brand.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { RolesSection } from "#/components/roles.tsx";
import { can } from "#/lib/session.ts";

// Settings: the workspace's name, logo and colour for workspace.settings, and the roles, which
// everyone on the team can read and roles.manage can change.
export const Route = createFileRoute("/_app/settings")({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(orpc.workspace.brand.queryOptions()),
      context.queryClient.ensureQueryData(orpc.role.list.queryOptions()),
    ]),
  head: () => ({ meta: [{ title: "Settings · Basewyse" }] }),
  component: SettingsPage,
});

/** An uploaded logo is kept in the workspace until file storage exists, so it stays small. */
const MAX_UPLOAD = 250 * 1024;
const BASEWYSE_ACCENT = "#f2542d";

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error ?? new Error("Could not read it")));
    reader.readAsDataURL(file);
  });
}

function SettingsPage() {
  const { me } = Route.useRouteContext();
  const brand = useQuery(orpc.workspace.brand.queryOptions());
  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Settings</h1>
        <LiveBadge />
      </header>
      {brand.data && can(me, "workspace.settings") && (
        <SettingsForm key={brand.data.id} saved={brand.data} />
      )}
      <RolesSection canManage={can(me, "roles.manage")} />
    </>
  );
}

function SettingsForm({
  saved,
}: {
  saved: { name: string; logo: string | null; accentColor: string | null };
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(saved.name);
  const [logo, setLogo] = useState<string | null>(saved.logo);
  const [logoUrl, setLogoUrl] = useState(saved.logo?.startsWith("data:") ? "" : (saved.logo ?? ""));
  const [accent, setAccent] = useState<string | null>(saved.accentColor);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const preview = { name: name.trim() || saved.name, logo, accentColor: accent };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <form
          className="glass glass-card flex flex-col gap-5 p-6"
          aria-labelledby="workspace-heading"
          onSubmit={(event) => event.preventDefault()}
        >
          <div className="flex flex-col gap-1">
            <h2 id="workspace-heading" className="m-0 text-[20px] font-bold tracking-[-0.02em]">
              Workspace
            </h2>
            <p className="m-0 text-[14px] text-muted">
              Your clients see the name, logo and accent colour in their portal.
            </p>
          </div>
          <Field>
            <FieldLabel className="label">Name</FieldLabel>
            <Input
              required
              maxLength={80}
              value={name}
              onValueChange={(value) => setName(value)}
              className="control"
            />
          </Field>

          <div className="flex flex-col gap-2">
            <span className="label !mb-0">Logo</span>
            <div className="flex flex-wrap items-center gap-3">
              <BrandMark brand={preview} size={48} />
              <label className="btn btn-glass btn-small cursor-pointer">
                Upload an image
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    setError(null);
                    if (!file) {
                      return;
                    }
                    if (file.size > MAX_UPLOAD) {
                      setError("That image is too big: keep it under 250 KB.");
                      return;
                    }
                    readAsDataUrl(file).then(
                      (url) => {
                        setLogo(url);
                        setLogoUrl("");
                      },
                      () => setError("Could not read that image."),
                    );
                  }}
                />
              </label>
              {logo && (
                <Button
                  className="btn btn-glass btn-small"
                  onClick={() => {
                    setLogo(null);
                    setLogoUrl("");
                  }}
                >
                  Remove logo
                </Button>
              )}
            </div>
            <Field>
              <FieldLabel className="sr-only">Logo address</FieldLabel>
              <Input
                type="url"
                value={logoUrl}
                onValueChange={(value) => {
                  setLogoUrl(value);
                  setLogo(value.trim() || null);
                }}
                placeholder="Or an image address: https://example.com/logo.png"
                className="control"
              />
            </Field>
            <p className="m-0 text-[13px] text-muted">
              PNG, JPEG or WebP, square works best. Uploads up to 250 KB.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <span className="label !mb-0" id="accent-label">
              Accent colour
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="color"
                aria-labelledby="accent-label"
                value={accent ?? BASEWYSE_ACCENT}
                onChange={(event) => setAccent(event.currentTarget.value)}
                className="h-11 w-16 cursor-pointer rounded-[16px] border border-[var(--bw-glass-border)] bg-white p-1"
              />
              <Input
                aria-label="Accent colour as #rrggbb"
                value={accent ?? ""}
                onValueChange={(value) => setAccent(value.trim() || null)}
                placeholder={BASEWYSE_ACCENT}
                className="control !w-[150px]"
              />
              {accent && (
                <Button className="btn btn-glass btn-small" onClick={() => setAccent(null)}>
                  Use Basewyse’s
                </Button>
              )}
            </div>
            <p className="m-0 text-[13px] text-muted">
              Buttons put dark text on it, so pick one light enough to read that on.
            </p>
          </div>

          {error && (
            <p role="alert" className="field-error m-0">
              {error}
            </p>
          )}
          {done && !error && (
            <p role="status" className="m-0 text-[14px] font-medium text-[#1E7A4F]">
              Saved.
            </p>
          )}
          <div className="flex justify-end">
            <SubmitButton
              className="btn btn-accent"
              onSubmit={async () => {
                setError(null);
                setDone(false);
                try {
                  await client.workspace.update({
                    name: name.trim(),
                    logo,
                    accentColor: accent,
                  });
                  setDone(true);
                  await queryClient.invalidateQueries();
                } catch (error_) {
                  setError(
                    error_ instanceof ORPCError && error_.code === "BAD_REQUEST"
                      ? error_.message.includes("accent") || error_.message.includes("colour")
                        ? "That accent colour is too dark for the dark text on buttons, or not #rrggbb."
                        : "Check the logo: an https address, or a PNG, JPEG or WebP upload."
                      : "Could not save. Try again.",
                  );
                }
              }}
            >
              Save settings
            </SubmitButton>
          </div>
        </form>

        <section
          aria-label="How the portal looks"
          className="glass glass-card flex flex-col gap-4 self-start overflow-hidden p-5"
          style={accentStyle(accent)}
        >
          <span className="text-[13px] font-semibold text-muted">How clients see it</span>
          <div className="flex items-center gap-3 rounded-[22px] bg-white/70 p-2.5">
            <BrandMark brand={preview} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[15px] font-bold">{preview.name}</span>
              <span className="truncate text-[12px] text-muted">For Oro Coffee</span>
            </span>
          </div>
          <span className="btn btn-accent pointer-events-none w-fit">A button</span>
          <span className="inline-flex h-6 w-fit items-center rounded-full bg-[rgb(242_84_45/0.14)] px-2.5 text-xs font-semibold text-accent-ink">
            Overdue
          </span>
        </section>
      </div>
    </>
  );
}
