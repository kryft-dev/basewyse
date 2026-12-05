import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { LiveBadge } from "#/components/app-shell.tsx";
import { formatMoney } from "#/components/deals.tsx";
import { Icon } from "#/components/icons.tsx";
import { formatFullDay } from "#/components/money.tsx";
import {
  approvalWords,
  Card,
  downloadAsset,
  formatBytes,
  formatWords,
  Pill,
  runStatusWords,
  StageTrack,
} from "#/components/production.tsx";
import type { Stage } from "#/components/production.tsx";
import { SubmitButton } from "#/components/submit-button.tsx";
import { client, orpc } from "#/lib/orpc.ts";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/_app/production/$projectId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(
      orpc.production.get.queryOptions({ input: { projectId: params.projectId } }),
    ),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.name ?? "Production"} · Basewyse` }],
  }),
  component: ProductionPage,
  errorComponent: ProductionMissing,
});

const message = (error: unknown) => (error instanceof Error ? error.message : "That did not work.");

function ProductionPage() {
  const { projectId } = Route.useParams();
  const { me } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const page = useQuery(orpc.production.get.queryOptions({ input: { projectId } }));
  const [stageError, setStageError] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: (stage: Stage) => client.production.setStage({ projectId, stage }),
    onMutate: () => setStageError(null),
    onError: (error) => setStageError(message(error)),
    onSettled: () => queryClient.invalidateQueries(),
  });

  if (!page.data) {
    return null;
  }
  const production = page.data;

  return (
    <>
      <Link
        to="/production"
        className="btn btn-glass btn-small w-fit gap-1.5 pr-4 pl-3 text-ink no-underline"
      >
        <Icon name="back" size={16} />
        Production
      </Link>

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-sm font-semibold text-muted">
              {[
                production.company?.name ?? "Internal",
                production.endClient && `for ${production.endClient}`,
                formatWords[production.format],
                production.dueOn && `due ${formatFullDay(production.dueOn)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <h1 className="m-0 text-[34px] leading-tight font-bold tracking-[-0.03em] [overflow-wrap:anywhere]">
              {production.name}
            </h1>
          </div>
          {production.nda && (
            <span className="mb-1.5">
              <Pill tone="ink">
                <Icon name="lock" size={13} />
                NDA: files for its people only
              </Pill>
            </span>
          )}
          <span className="mb-1.5">
            <LiveBadge />
          </span>
          <Link
            to="/projects/$projectId"
            params={{ projectId }}
            className="btn btn-glass btn-small mb-1 ml-auto text-ink no-underline"
          >
            <Icon name="projects" size={15} />
            Tasks and chat
          </Link>
        </div>
        <StageTrack
          stage={production.stage}
          onPick={production.canManage ? (stage) => move.mutate(stage) : undefined}
        />
        {stageError && (
          <p role="alert" className="field-error m-0">
            {stageError}
          </p>
        )}
      </header>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Brief projectId={projectId} brief={production.brief} canManage={production.canManage} />
          <Deliverables
            projectId={projectId}
            deliverables={production.deliverables}
            canManage={production.canManage}
          />
          <Runs projectId={projectId} seesBudget={can(me, "project.budget.view")} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Approvals
            projectId={projectId}
            mayAsk={can(me, "approval.request")}
            companyId={production.company?.id ?? null}
          />
          {production.brandKit && <BrandKitCard kit={production.brandKit} />}
          <Assets projectId={projectId} mayUpload={can(me, "asset.upload")} nda={production.nda} />
        </div>
      </div>
    </>
  );
}

function Brief({
  projectId,
  brief,
  canManage,
}: {
  projectId: string;
  brief: string;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  return (
    <Card
      title="Brief"
      aside={
        canManage &&
        !editing && (
          <button
            type="button"
            className="btn btn-glass btn-small"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        )
      }
    >
      {editing ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => e.preventDefault()}>
          <textarea
            name="brief"
            defaultValue={brief}
            rows={8}
            className="control !h-auto py-3 leading-relaxed"
            aria-label="Brief"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-glass btn-small"
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
            <SubmitButton
              className="btn btn-ink btn-small"
              onSubmit={async (form) => {
                await client.production.update({
                  projectId,
                  brief: String(new FormData(form).get("brief") ?? ""),
                });
                setEditing(false);
                await queryClient.invalidateQueries();
              }}
            >
              Save
            </SubmitButton>
          </div>
        </form>
      ) : brief ? (
        <p className="m-0 text-[15px] leading-relaxed whitespace-pre-wrap">{brief}</p>
      ) : (
        <p className="m-0 text-[15px] text-muted">
          No brief yet: what it is for, and what it must say.
        </p>
      )}
    </Card>
  );
}

type Deliverable = {
  id: string;
  name: string;
  aspectRatio: string;
  width: number;
  height: number;
  fileName: string;
};

/** A frame drawn at the deliverable's own shape, so 9:16 and 16:9 read at a glance. */
function Frame({ ratio }: { ratio: string }) {
  const [w, h] = ratio.split(":").map(Number);
  const scale = 28 / Math.max(w, h);
  return (
    <span className="grid size-9 flex-none place-items-center" aria-hidden="true">
      <span
        className="rounded-[5px] border-2 border-ink/70"
        style={{ width: `${w * scale}px`, height: `${h * scale}px` }}
      />
    </span>
  );
}

function Deliverables({
  projectId,
  deliverables,
  canManage,
}: {
  projectId: string;
  deliverables: ReadonlyArray<Deliverable>;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  return (
    <Card
      title="Deliverables"
      aside={<span className="text-[13px] text-muted">{deliverables.length} variants</span>}
    >
      {deliverables.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">No deliverables yet.</p>
      ) : (
        <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2">
          {deliverables.map((one) => (
            <li
              key={one.id}
              className="flex items-center gap-3 rounded-[16px] bg-surface/55 px-3 py-2.5"
            >
              <Frame ratio={one.aspectRatio} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[15px] font-semibold">
                  {one.name} · {one.aspectRatio}
                </span>
                <span className="text-[13px] text-muted tabular-nums">
                  {one.width}×{one.height}
                </span>
                <span className="truncate font-mono text-[12px] text-muted" title={one.fileName}>
                  {one.fileName}
                </span>
              </span>
              {canManage && (
                <button
                  type="button"
                  aria-label={`Remove ${one.name}`}
                  className="btn btn-glass btn-small btn-round !size-8"
                  onClick={() =>
                    void client.production
                      .removeDeliverable({ id: one.id })
                      .then(() => queryClient.invalidateQueries())
                  }
                >
                  <Icon name="close" size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <form
          className="grid gap-3 border-t border-line pt-4 sm:grid-cols-5"
          onSubmit={(e) => e.preventDefault()}
        >
          <label className="flex flex-col sm:col-span-2">
            <span className="label">Name</span>
            <input name="name" required className="control" placeholder="Story" />
          </label>
          <label className="flex flex-col">
            <span className="label">Ratio</span>
            <input name="aspectRatio" required className="control" placeholder="9:16" />
          </label>
          <label className="flex flex-col">
            <span className="label">Width</span>
            <input
              name="width"
              type="number"
              required
              min={16}
              className="control"
              placeholder="1080"
            />
          </label>
          <label className="flex flex-col">
            <span className="label">Height</span>
            <input
              name="height"
              type="number"
              required
              min={16}
              className="control"
              placeholder="1920"
            />
          </label>
          {error && (
            <p role="alert" className="field-error m-0 sm:col-span-5">
              {error}
            </p>
          )}
          <div className="flex justify-end sm:col-span-5">
            <SubmitButton
              className="btn btn-ink btn-small"
              onSubmit={async (form) => {
                setError(null);
                const data = new FormData(form);
                try {
                  await client.production.addDeliverable({
                    projectId,
                    name: String(data.get("name")),
                    aspectRatio: String(data.get("aspectRatio")),
                    width: Number(data.get("width")),
                    height: Number(data.get("height")),
                  });
                  form.reset();
                  await queryClient.invalidateQueries();
                } catch (error_) {
                  setError(message(error_));
                }
              }}
            >
              Add deliverable
            </SubmitButton>
          </div>
        </form>
      )}
    </Card>
  );
}

function BrandKitCard({
  kit,
}: {
  kit: {
    companyId: string;
    companyName: string;
    colours: ReadonlyArray<{ name: string; hex: string }>;
    fonts: ReadonlyArray<{ name: string; use: string }>;
    dos: ReadonlyArray<string>;
    donts: ReadonlyArray<string>;
    notes: string;
    logo: { name: string; type: string } | null;
  };
}) {
  const logo = useQuery({
    queryKey: ["brand-kit-logo", kit.companyId, kit.logo?.name],
    queryFn: async () =>
      URL.createObjectURL(await client.brandKit.logo({ companyId: kit.companyId })),
    enabled: kit.logo !== null,
    staleTime: Infinity,
  });
  const empty =
    kit.colours.length + kit.fonts.length + kit.dos.length + kit.donts.length === 0 && !kit.logo;
  return (
    <Card title={`${kit.companyName} brand kit`}>
      {empty ? (
        <p className="m-0 text-[15px] text-muted">
          No brand kit yet. Someone with brandkit.manage can add colours, fonts and rules.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {logo.data && (
              <img
                src={logo.data}
                alt={`${kit.companyName} logo`}
                className="h-12 max-w-[140px] rounded-[12px] bg-surface/70 object-contain p-1.5"
              />
            )}
            {kit.colours.map((colour) => (
              <span key={colour.hex + colour.name} className="flex items-center gap-2">
                <span
                  className="size-9 rounded-full border border-white shadow-[0_2px_8px_rgb(var(--bw-fg-rgb)/0.15)]"
                  style={{ background: colour.hex }}
                />
                <span className="flex flex-col leading-tight">
                  <span className="text-[13px] font-semibold">{colour.name}</span>
                  <span className="font-mono text-[12px] text-muted">{colour.hex}</span>
                </span>
              </span>
            ))}
          </div>
          {kit.fonts.length > 0 && (
            <p className="m-0 text-[14px]">
              {kit.fonts
                .map((font) => `${font.name}${font.use ? ` (${font.use})` : ""}`)
                .join(" · ")}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {kit.dos.length > 0 && (
              <div className="rounded-[16px] bg-[rgb(var(--bw-good-rgb)/0.12)] px-4 py-3">
                <p className="m-0 mb-1 text-[13px] font-bold text-good">Do</p>
                <ul className="m-0 pl-4 text-[14px]">
                  {kit.dos.map((one) => (
                    <li key={one}>{one}</li>
                  ))}
                </ul>
              </div>
            )}
            {kit.donts.length > 0 && (
              <div className="rounded-[16px] bg-[rgb(var(--bw-bad-rgb)/0.1)] px-4 py-3">
                <p className="m-0 mb-1 text-[13px] font-bold text-bad">Don&apos;t</p>
                <ul className="m-0 pl-4 text-[14px]">
                  {kit.donts.map((one) => (
                    <li key={one}>{one}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function Assets({
  projectId,
  mayUpload,
  nda,
}: {
  projectId: string;
  mayUpload: boolean;
  nda: boolean;
}) {
  const queryClient = useQueryClient();
  const assets = useQuery(orpc.asset.list.queryOptions({ input: { projectId } }));
  const picked = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const list = assets.data ?? [];
  return (
    <Card title="Assets" aside={nda ? <Pill tone="ink">NDA</Pill> : undefined}>
      {list.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">No files yet: footage, voice-over, previews.</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {list.map((one, index) => (
            <li
              key={one.id}
              className={`flex flex-wrap items-center gap-2 py-2.5 ${index === 0 ? "" : "border-t border-line"}`}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[15px] font-semibold">{one.name}</span>
                <span className="text-[13px] text-muted">
                  {[
                    one.kind,
                    formatBytes(one.sizeBytes),
                    one.renderRunId && "from a render",
                    one.licence,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {one.sharedWithClient && <Pill tone="wait">Client sees it</Pill>}
              <button
                type="button"
                aria-label={`Download ${one.name}`}
                className="btn btn-glass btn-small btn-round !size-9"
                onClick={() => void downloadAsset(one.id, one.fileName)}
              >
                <Icon name="download" size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {mayUpload && (
        <form
          className="flex flex-wrap items-end gap-2 border-t border-line pt-4"
          onSubmit={(e) => e.preventDefault()}
        >
          <label className="flex min-w-[200px] flex-1 flex-col">
            <span className="label">Add a file</span>
            <input ref={picked} type="file" className="control pt-3" />
          </label>
          <label className="mb-3 flex items-center gap-2 text-[14px]">
            <input type="checkbox" name="shared" className="size-4 accent-[var(--bw-ink)]" />
            Show the client
          </label>
          {error && (
            <p role="alert" className="field-error m-0 w-full">
              {error}
            </p>
          )}
          <SubmitButton
            className="btn btn-ink btn-small mb-1"
            onSubmit={async (form) => {
              setError(null);
              const file = picked.current?.files?.[0];
              if (!file) {
                setError("Choose a file first.");
                return;
              }
              try {
                await client.asset.upload({
                  projectId,
                  file,
                  sharedWithClient: new FormData(form).get("shared") === "on",
                });
                form.reset();
                await queryClient.invalidateQueries();
              } catch (error_) {
                setError(message(error_));
              }
            }}
          >
            Upload
          </SubmitButton>
        </form>
      )}
    </Card>
  );
}

function Runs({ projectId, seesBudget }: { projectId: string; seesBudget: boolean }) {
  const runs = useQuery(orpc.renderRun.list.queryOptions({ input: { projectId } }));
  const margin = useQuery({
    ...orpc.production.margin.queryOptions({ input: { projectId } }),
    enabled: seesBudget,
  });
  const list = runs.data ?? [];
  return (
    <Card
      title="Render runs"
      aside={<span className="text-[13px] text-muted">Reported by the render runner</span>}
    >
      {list.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">
          No renders yet. The render runner reports each one here: its machine, minutes and cost.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left text-[14px]">
            <thead>
              <tr className="text-[12px] text-muted">
                <th className="pb-2 font-semibold">Run</th>
                <th className="pb-2 font-semibold">Machine</th>
                <th className="pb-2 pr-3 text-right font-semibold">Minutes</th>
                <th className="pb-2 pr-3 text-right font-semibold">Cost</th>
                <th className="pb-2 font-semibold">Outputs</th>
              </tr>
            </thead>
            <tbody>
              {list.map((run) => (
                <tr key={run.id} className="border-t border-line align-top">
                  <td className="py-2.5 pr-3">
                    <span className="flex flex-col gap-1">
                      <span className="font-semibold">
                        {run.kind === "final" ? "Final" : "Preview"}
                        {run.deliverable ? ` · ${run.deliverable.name}` : ""}
                      </span>
                      <span>
                        <Pill
                          tone={
                            run.status === "succeeded"
                              ? "good"
                              : run.status === "failed"
                                ? "bad"
                                : run.status === "cancelled"
                                  ? "plain"
                                  : "wait"
                          }
                        >
                          {runStatusWords[run.status]}
                        </Pill>
                      </span>
                    </span>
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="flex flex-col">
                      <span>
                        {[run.provider, run.machineType].filter(Boolean).join(" · ") || "—"}
                      </span>
                      <span className="text-[12px] text-muted">
                        {run.gpu ? "GPU" : "CPU"}
                        {run.agent ? ` · ${run.agent}` : ""}
                      </span>
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{run.minutes ?? "—"}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {run.costMinor !== null && run.currency ? (
                      <span className="flex flex-col items-end">
                        {formatMoney(run.costMinor, run.currency)}
                        <span className="text-[12px] text-muted">
                          {run.passThrough ? "billed on" : "our cost"}
                          {run.costPosted ? " · posted" : ""}
                        </span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="py-2.5">
                    <span className="flex flex-col gap-0.5">
                      {run.outputs.map((output) =>
                        output.url ? (
                          <a
                            key={output.name}
                            href={output.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="text-ink"
                          >
                            {output.name}
                          </a>
                        ) : (
                          <span key={output.name}>{output.name}</span>
                        ),
                      )}
                      {run.outputAssets.map((output) => (
                        <button
                          key={output.id}
                          type="button"
                          className="cursor-pointer border-0 bg-transparent p-0 text-left text-ink underline"
                          onClick={() => void downloadAsset(output.id, output.fileName)}
                        >
                          {output.name}
                        </button>
                      ))}
                      {run.outputs.length + run.outputAssets.length === 0 && (
                        <span className="text-muted">—</span>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {margin.data && (
        <div className="grid gap-3 rounded-[14px] bg-surface/55 p-4 sm:grid-cols-4">
          {(
            [
              ["Revenue", margin.data.revenueMinor],
              ["Rendering", 0 - margin.data.renderMinor || 0],
              ["Billed on", 0 - margin.data.passThroughMinor || 0],
              ["Expenses", 0 - margin.data.expensesMinor || 0],
            ] as const
          ).map(([label, minor]) => (
            <span key={label} className="flex flex-col">
              <span className="text-[12px] font-semibold text-muted">{label}</span>
              <span className="text-[17px] font-semibold tabular-nums">
                {formatMoney(minor, margin.data.currency)}
              </span>
            </span>
          ))}
          <span className="flex items-baseline gap-2 border-t border-line pt-3 sm:col-span-4">
            <span className="text-[13px] font-semibold text-muted">Margin</span>
            <span className="text-[22px] font-bold tabular-nums">
              {formatMoney(margin.data.marginMinor, margin.data.currency)}
            </span>
            {margin.data.marginPercent !== null && (
              <span className="text-[15px] text-muted">{margin.data.marginPercent}%</span>
            )}
          </span>
        </div>
      )}
    </Card>
  );
}

function Approvals({
  projectId,
  mayAsk,
  companyId,
}: {
  projectId: string;
  mayAsk: boolean;
  companyId: string | null;
}) {
  const queryClient = useQueryClient();
  const approvals = useQuery(orpc.approval.list.queryOptions({ input: { projectId } }));
  const people = useQuery({ ...orpc.member.people.queryOptions(), enabled: mayAsk });
  const assets = useQuery({
    ...orpc.asset.list.queryOptions({ input: { projectId } }),
    enabled: mayAsk,
  });
  const [error, setError] = useState<string | null>(null);
  const list = approvals.data ?? [];
  const { me } = Route.useRouteContext();
  // Anyone but the caller: nobody approves their own request.
  const choices = (people.data ?? []).filter(
    (one) =>
      !one.removedAt &&
      one.id !== me.membership?.id &&
      (!one.client || one.company?.id === companyId),
  );
  return (
    <Card
      title="Approvals"
      aside={<span className="text-[13px] text-muted">Never taken from chat</span>}
    >
      {list.length === 0 ? (
        <p className="m-0 text-[15px] text-muted">
          Nothing asked yet. The final render waits for an approved preview.
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {list.map((one, index) => (
            <li
              key={one.id}
              className={`flex flex-col gap-1 py-3 ${index === 0 ? "" : "border-t border-line"}`}
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="mr-auto text-[15px] font-semibold">{one.title}</span>
                <Pill
                  tone={
                    one.status === "approved"
                      ? "good"
                      : one.status === "rejected"
                        ? "bad"
                        : one.status === "pending"
                          ? "wait"
                          : "plain"
                  }
                >
                  {approvalWords[one.status]}
                </Pill>
              </span>
              <span className="text-[13px] text-muted">
                {one.kind === "preview" ? "Preview" : "Step"} · asked of {one.approver.name}
                {one.approver.client ? " (client)" : ""} by {one.requestedBy.name}
                {one.asset ? ` · ${one.asset.name}` : ""}
              </span>
              {one.note && <span className="text-[14px]">“{one.note}”</span>}
            </li>
          ))}
        </ul>
      )}
      {mayAsk && (
        <form className="grid gap-3 border-t border-line pt-4" onSubmit={(e) => e.preventDefault()}>
          <label className="flex flex-col">
            <span className="label">Ask for</span>
            <input name="title" required className="control" defaultValue="Approve the preview" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col">
              <span className="label">Who decides</span>
              <select name="approverId" required className="control">
                {choices.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                    {one.client ? " (client)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col">
              <span className="label">What to look at</span>
              <select name="assetId" className="control">
                <option value="">Nothing attached</option>
                {(assets.data ?? []).map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-[14px]">
            <input
              type="checkbox"
              name="preview"
              defaultChecked
              className="size-4 accent-[var(--bw-ink)]"
            />
            It is the preview: approving it lets the final render go ahead
          </label>
          {error && (
            <p role="alert" className="field-error m-0">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <SubmitButton
              className="btn btn-ink btn-small"
              onSubmit={async (form) => {
                setError(null);
                const data = new FormData(form);
                try {
                  await client.approval.request({
                    projectId,
                    kind: data.get("preview") === "on" ? "preview" : "step",
                    title: String(data.get("title")),
                    approverId: String(data.get("approverId")),
                    assetId: String(data.get("assetId") || "") || null,
                  });
                  await queryClient.invalidateQueries();
                } catch (error_) {
                  setError(message(error_));
                }
              }}
            >
              Ask
            </SubmitButton>
          </div>
        </form>
      )}
    </Card>
  );
}

function ProductionMissing() {
  return (
    <div className="glass glass-card px-6 py-14 text-center">
      <p className="m-0 text-[17px] font-semibold">This production is not here</p>
      <p className="mt-1.5 mb-4 text-[15px] text-muted">
        It may be in another workspace, or under an NDA you are not on.
      </p>
      <Link to="/production" className="btn btn-glass btn-small text-ink no-underline">
        All productions
      </Link>
    </div>
  );
}
