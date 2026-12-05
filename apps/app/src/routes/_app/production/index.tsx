import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { Icon } from "#/components/icons.tsx";
import { formatFullDay } from "#/components/money.tsx";
import {
  asFormat,
  asKind,
  Card,
  downloadAsset,
  formatBytes,
  formatWords,
  Pill,
  stageWords,
} from "#/components/production.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/_app/production/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(orpc.production.list.queryOptions()),
  head: () => ({ meta: [{ title: "Production · Basewyse" }] }),
  component: ProductionPage,
});

function ProductionPage() {
  const { me } = Route.useRouteContext();
  const productions = useQuery(orpc.production.list.queryOptions());
  const [adding, setAdding] = useState(false);
  const list = productions.data ?? [];
  const mayStart = can(me, "project.create");

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-[34px] font-bold tracking-[-0.03em]">Production</h1>
        <span className="glass ml-2 inline-flex h-10 items-center rounded-[16px] px-4 text-sm font-semibold">
          {list.filter((one) => one.stage !== "delivered").length} in progress
        </span>
        <LiveBadge />
        {mayStart && !adding && (
          <button type="button" className="btn btn-accent" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} />
            New production
          </button>
        )}
      </header>

      {adding && <NewProduction onDone={() => setAdding(false)} />}

      <section aria-label="Productions" className="glass glass-card overflow-hidden">
        {list.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="m-0 text-[17px] font-semibold">No productions yet</p>
            <p className="mt-1.5 mb-0 text-[15px] text-muted">
              A production is a project that makes video: its brief, deliverables, assets, renders
              and approvals.
            </p>
          </div>
        ) : (
          <ul className="m-0 list-none p-0">
            {list.map((one, index) => (
              <li key={one.projectId} className={index === 0 ? "" : "border-t border-line"}>
                <Link
                  to="/production/$projectId"
                  params={{ projectId: one.projectId }}
                  className="flex flex-wrap items-center gap-3 px-6 py-4 text-ink no-underline hover:bg-surface/40"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center gap-2 text-[16px] font-semibold">
                      {one.name}
                      {one.nda && (
                        <span title="Under NDA" className="inline-flex text-muted">
                          <Icon name="lock" size={15} />
                        </span>
                      )}
                    </span>
                    <span className="text-[13px] text-muted">
                      {[
                        one.company?.name ?? "Internal",
                        one.endClient && `for ${one.endClient}`,
                        formatWords[one.format],
                        one.dueOn && `due ${formatFullDay(one.dueOn)}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <Pill
                    tone={
                      one.stage === "delivered"
                        ? "good"
                        : one.stage === "approval"
                          ? "wait"
                          : "plain"
                    }
                  >
                    {stageWords[one.stage]}
                  </Pill>
                  <Icon name="chevron" size={16} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Library manages={can(me, "asset.library.manage")} />
    </>
  );
}

function NewProduction({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const companies = useQuery(orpc.company.list.queryOptions());
  const [error, setError] = useState<string | null>(null);
  return (
    <form className="glass glass-card flex flex-col gap-4 p-6" onSubmit={(e) => e.preventDefault()}>
      <h2 className="m-0 text-[20px] font-bold tracking-[-0.02em]">New production</h2>
      <div className="grid gap-4 md:grid-cols-3">
        <label className="flex flex-col">
          <span className="label">Name</span>
          <input
            name="name"
            required
            maxLength={120}
            className="control"
            placeholder="Spring launch reel"
          />
        </label>
        <label className="flex flex-col">
          <span className="label">For</span>
          <select name="companyId" className="control">
            <option value="">Ourselves</option>
            {(companies.data ?? []).map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col">
          <span className="label">Format</span>
          <select name="format" className="control" defaultValue="reel">
            {Object.entries(formatWords).map(([key, words]) => (
              <option key={key} value={key}>
                {words}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-[15px]">
        <input type="checkbox" name="nda" className="size-4 accent-[var(--bw-ink)]" />
        Under NDA: its files are seen only by the people on it
      </label>
      {error && (
        <p role="alert" className="field-error m-0">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-glass" onClick={onDone}>
          Cancel
        </button>
        <SubmitButton
          className="btn btn-ink"
          onSubmit={async (form) => {
            const data = new FormData(form);
            try {
              const { projectId } = await client.production.create({
                name: String(data.get("name")),
                companyId: String(data.get("companyId") || "") || null,
                format: asFormat(String(data.get("format"))),
                nda: data.get("nda") === "on",
              });
              await navigate({ to: "/production/$projectId", params: { projectId } });
            } catch (error_) {
              setError(error_ instanceof Error ? error_.message : "Could not start it.");
            }
          }}
        >
          Start it
        </SubmitButton>
      </div>
    </form>
  );
}

/** The shared library: music, sound, fonts and footage every production may use, with licences. */
function Library({ manages }: { manages: boolean }) {
  const queryClient = useQueryClient();
  const library = useQuery(orpc.asset.list.queryOptions({ input: {} }));
  const picked = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const list = library.data ?? [];
  return (
    <Card
      title="Shared library"
      aside={<span className="text-[13px] text-muted">{list.length} files</span>}
    >
      {list.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">
          Music, sound effects, fonts and stock footage live here, each with its licence.
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {list.map((one, index) => (
            <li
              key={one.id}
              className={`flex flex-wrap items-center gap-3 py-3 ${index === 0 ? "" : "border-t border-line"}`}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[15px] font-semibold">{one.name}</span>
                <span className="text-[13px] text-muted">
                  {[
                    one.kind,
                    one.licence || "No licence recorded",
                    one.source,
                    formatBytes(one.sizeBytes),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {one.attribution && (
                  <span className="text-[13px] text-muted">Credit: {one.attribution}</span>
                )}
              </span>
              {one.expired ? (
                <Pill tone="bad">Licence ended</Pill>
              ) : one.expiresOn ? (
                <Pill tone="wait">Until {formatFullDay(one.expiresOn)}</Pill>
              ) : (
                <Pill tone="good">Licensed</Pill>
              )}
              <button
                type="button"
                className="btn btn-glass btn-small"
                onClick={() => void downloadAsset(one.id, one.fileName)}
              >
                <Icon name="download" size={15} />
                Download
              </button>
            </li>
          ))}
        </ul>
      )}
      {manages && (
        <form
          className="grid gap-3 border-t border-line pt-4 md:grid-cols-4"
          onSubmit={(e) => e.preventDefault()}
        >
          <label className="flex flex-col md:col-span-2">
            <span className="label">File</span>
            <input ref={picked} type="file" className="control pt-3" />
          </label>
          <label className="flex flex-col">
            <span className="label">Kind</span>
            <select name="kind" className="control" defaultValue="music">
              {["music", "sfx", "font", "video", "image", "audio", "document", "other"].map(
                (kind) => (
                  <option key={kind} value={kind}>
                    {kind}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className="flex flex-col">
            <span className="label">Licence ends</span>
            <input type="date" name="expiresOn" className="control" />
          </label>
          <label className="flex flex-col md:col-span-2">
            <span className="label">Licence</span>
            <input name="licence" className="control" placeholder="Royalty-free, commercial use" />
          </label>
          <label className="flex flex-col">
            <span className="label">Source</span>
            <input name="source" className="control" placeholder="Where it came from" />
          </label>
          <label className="flex flex-col">
            <span className="label">Credit</span>
            <input name="attribution" className="control" placeholder="As the licence asks" />
          </label>
          {error && (
            <p role="alert" className="field-error m-0 md:col-span-4">
              {error}
            </p>
          )}
          <div className="flex justify-end md:col-span-4">
            <SubmitButton
              className="btn btn-ink"
              onSubmit={async (form) => {
                setError(null);
                const file = picked.current?.files?.[0];
                if (!file) {
                  setError("Choose a file first.");
                  return;
                }
                const data = new FormData(form);
                await client.asset.upload({
                  file,
                  kind: asKind(String(data.get("kind"))),
                  licence: String(data.get("licence") ?? ""),
                  source: String(data.get("source") ?? ""),
                  attribution: String(data.get("attribution") ?? ""),
                  expiresOn: String(data.get("expiresOn") || "") || null,
                });
                form.reset();
                await queryClient.invalidateQueries();
              }}
            >
              Add to the library
            </SubmitButton>
          </div>
        </form>
      )}
    </Card>
  );
}
