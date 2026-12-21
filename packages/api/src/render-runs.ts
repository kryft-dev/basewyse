// Render runs and project costs (CONTEXT.md: Render run, Project cost; docs/adr/0018-production.md).
//
// Rendering stays outside Basewyse. An external runner (a script that rents a machine, renders and
// gives it back) signs in as a member holding render.run, sends the `Basewyse-Agent` header, and
// reports each run here: the machine, the provider, the minutes billed, the cost and the output
// files. Its cloud credentials never come here. When a run ends with a cost, the cost posts once,
// as the server's own work: a project cost and a journal entry (Expenses:Production:Rendering, or
// Rendering billed on for pass-through, against Liabilities:Payable:Render providers), so the
// project's margin includes compute and the books agree with it.
import type { Transaction } from "@basewyse/db";
import {
  asset,
  deliverable,
  expense,
  invoice,
  journalEntry,
  journalLine,
  ledgerAccount,
  projectCost,
  RENDER_STATUSES,
  renderRun,
} from "@basewyse/db/schema";
import type { RenderOutput } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { addAsset, Asset, loadAssets } from "./assets.ts";
import type { ApiContext } from "./context.ts";
import { agentBehind } from "./extensions.ts";
import { accountFor, post, settingsOf } from "./ledger.ts";
import { Currency } from "./pipeline.ts";
import { requirePermission, teamProcedure } from "./procedures.ts";
import { announceProduction, productionAccess, requireApprovedPreview } from "./production.ts";
import type { Caller } from "./work.ts";

const RenderStatus = z.enum(RENDER_STATUSES);
const FINISHED = new Set(["succeeded", "failed", "cancelled"]);

const Output = z.object({
  name: z.string().trim().min(1).max(200),
  /** Where the runner put it, such as a link into the agency's own bucket. */
  url: z.union([z.url().max(1000), z.literal("")]),
  sizeBytes: z.number().int().min(0).nullable().default(null),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable()
    .default(null),
});

export const RenderRun = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  deliverable: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  kind: z.enum(["preview", "final"]),
  status: RenderStatus,
  provider: z.string(),
  machineType: z.string(),
  gpu: z.boolean(),
  startedAt: z.date(),
  finishedAt: z.date().nullable(),
  minutes: z.number().int().nullable(),
  currency: z.string().nullable(),
  costMinor: z.number().int().nullable(),
  passThrough: z.boolean(),
  /** The cost is posted to the project and the ledger, and can no longer change. */
  costPosted: z.boolean(),
  logUrl: z.string(),
  outputs: z.array(Output),
  /** Outputs uploaded into Basewyse as assets. */
  outputAssets: z.array(Asset),
  notes: z.string(),
  approvalId: z.uuid().nullable(),
  /** The AI agent or runner that reported it, or empty for a person. */
  agent: z.string(),
  reportedById: z.uuid(),
  createdAt: z.date(),
});
export type RenderRun = z.infer<typeof RenderRun>;

/** Runs matching `where`, newest first, with their outputs. */
export async function loadRuns(tx: Transaction, where: ReturnType<typeof eq>) {
  const rows = await tx
    .select({
      row: renderRun,
      deliverableName: deliverable.name,
      costId: projectCost.id,
    })
    .from(renderRun)
    .leftJoin(deliverable, eq(deliverable.id, renderRun.deliverableId))
    .leftJoin(projectCost, eq(projectCost.renderRunId, renderRun.id))
    .where(where)
    .orderBy(desc(renderRun.startedAt))
    .limit(200);
  const ids = rows.map((one) => one.row.id);
  const outputs = ids.length > 0 ? await loadAssets(tx, inArray(asset.renderRunId, ids)) : [];
  const runOf = new Map<string, Array<z.infer<typeof Asset>>>();
  const assetRuns =
    ids.length > 0
      ? await tx
          .select({ id: asset.id, runId: asset.renderRunId })
          .from(asset)
          .where(inArray(asset.renderRunId, ids))
      : [];
  for (const one of outputs) {
    const runId = assetRuns.find((row) => row.id === one.id)?.runId;
    if (runId) {
      runOf.set(runId, [...(runOf.get(runId) ?? []), one]);
    }
  }
  return rows.map(({ row, deliverableName, costId }): RenderRun => ({
    id: row.id,
    projectId: row.projectId,
    deliverable:
      row.deliverableId && deliverableName
        ? { id: row.deliverableId, name: deliverableName }
        : null,
    kind: row.kind,
    status: row.status,
    provider: row.provider,
    machineType: row.machineType,
    gpu: row.gpu,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    minutes: row.minutes,
    currency: row.currency,
    costMinor: row.costMinor,
    passThrough: row.passThrough,
    costPosted: costId !== null,
    logUrl: row.logUrl,
    outputs: row.outputs.map((one) => ({ ...one })),
    outputAssets: runOf.get(row.id) ?? [],
    notes: row.notes,
    approvalId: row.approvalId,
    agent: row.agent,
    reportedById: row.reportedById,
    createdAt: row.createdAt,
  }));
}

const asServer = <T>(context: ApiContext & Caller, fn: (tx: Transaction) => Promise<T>) =>
  context.database.withWorkspace(context.workspaceId, fn, { membershipId: context.membership.id });

/** The minutes between two times, rounded up: what a per-minute bill would charge. */
const minutesBetween = (from: Date, to: Date) =>
  Math.max(0, Math.ceil((to.getTime() - from.getTime()) / 60_000));

/**
 * Posts a finished run's cost, once: a journal entry and a project cost. Runs as the server's own
 * work, since whoever reports a run need not read or post to the ledger. Does nothing for a run
 * with no cost, or one already posted.
 */
export async function postRunCost(tx: Transaction, caller: Caller, runId: string) {
  const [run] = await tx.select().from(renderRun).where(eq(renderRun.id, runId));
  if (!run || !FINISHED.has(run.status) || !run.costMinor || !run.currency) {
    return null;
  }
  const [done] = await tx
    .select({ id: projectCost.id })
    .from(projectCost)
    .where(eq(projectCost.renderRunId, runId));
  if (done) {
    return done.id;
  }
  await settingsOf(tx, caller, run.currency);
  // The day it ended, in UTC: the day the provider bills it on.
  const day = (run.finishedAt ?? run.startedAt).toISOString().slice(0, 10);
  const expenseAccount = await accountFor(
    tx,
    caller,
    run.passThrough ? "rendering_pass_through" : "rendering",
  );
  const payable = await accountFor(tx, caller, "render_payable");
  const machine = [run.provider, run.machineType].filter(Boolean).join(" ");
  const description = `${run.kind === "final" ? "Final" : "Preview"} render${machine ? ` on ${machine}` : ""}${run.minutes === null ? "" : `, ${run.minutes} min`}`;
  const entryId = await post(tx, caller, {
    postedOn: day,
    memo: description,
    payee: run.provider || "Render provider",
    reference: run.id,
    source: "render",
    lines: [
      { accountId: expenseAccount, currency: run.currency, amountMinor: run.costMinor },
      { accountId: payable, currency: run.currency, amountMinor: -run.costMinor },
    ],
  });
  const [line] = await tx
    .select({ baseMinor: journalLine.baseMinor })
    .from(journalLine)
    .where(and(eq(journalLine.entryId, entryId), eq(journalLine.accountId, expenseAccount)));
  const [cost] = await tx
    .insert(projectCost)
    .values({
      workspaceId: caller.workspaceId,
      projectId: run.projectId,
      description,
      incurredOn: day,
      currency: run.currency,
      amountMinor: run.costMinor,
      baseMinor: line?.baseMinor ?? run.costMinor,
      passThrough: run.passThrough,
      renderRunId: run.id,
      entryId,
      createdById: caller.membership.id,
    })
    .returning({ id: projectCost.id });
  return cost.id;
}

const RunInput = {
  deliverableId: z.uuid().nullable().optional(),
  provider: z.string().trim().max(60).optional(),
  machineType: z.string().trim().max(80).optional(),
  gpu: z.boolean().optional(),
  startedAt: z.coerce.date().optional(),
  finishedAt: z.coerce.date().nullable().optional(),
  minutes: z.number().int().min(0).max(100_000).nullable().optional(),
  currency: Currency.nullable().optional(),
  costMinor: z.number().int().min(0).nullable().optional(),
  passThrough: z.boolean().optional(),
  logUrl: z.union([z.url().max(1000), z.literal("")]).optional(),
  outputs: z.array(Output).max(50).optional(),
  notes: z.string().max(5000).optional(),
};

/** Checks the caller may report runs on the production. */
async function runnerAccess(tx: Transaction, caller: Caller, projectId: string) {
  requirePermission(caller, "render.run");
  return productionAccess(tx, caller, projectId);
}

/** Fills in what a finished run leaves out: when it ended and the minutes it took. */
function completed(
  status: string,
  started: Date,
  input: { finishedAt?: Date | null; minutes?: number | null },
) {
  if (!FINISHED.has(status)) {
    return {};
  }
  const finishedAt = input.finishedAt ?? new Date();
  return {
    finishedAt,
    minutes: input.minutes ?? minutesBetween(started, finishedAt),
  };
}

export const renderRunProcedures = {
  /** A production's render runs, newest first, with their costs and outputs. */
  list: teamProcedure
    .route({ method: "GET", path: "/productions/{projectId}/renders", summary: "List render runs" })
    .input(z.object({ projectId: z.uuid() }))
    .output(z.array(RenderRun))
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        await productionAccess(tx, context, input.projectId);
        return loadRuns(tx, eq(renderRun.projectId, input.projectId));
      }),
    ),

  /**
   * Reports a run (render.run): the runner calls it as the machine starts, or once at the end with
   * everything. A final render needs an approved preview first. A finished run with a cost posts
   * it to the project and the ledger.
   */
  report: teamProcedure
    .route({
      method: "POST",
      path: "/productions/{projectId}/renders",
      summary: "Report a render run",
    })
    .input(
      z.object({
        projectId: z.uuid(),
        kind: z.enum(["preview", "final"]),
        status: RenderStatus.default("running"),
        ...RunInput,
      }),
    )
    .output(RenderRun)
    .handler(async ({ input, context }) => {
      const agent = (await agentBehind(context.headers)) ?? "";
      const made = await context.inWorkspace(async (tx) => {
        const access = await runnerAccess(tx, context, input.projectId);
        if (input.deliverableId) {
          const [found] = await tx
            .select({ id: deliverable.id })
            .from(deliverable)
            .where(
              and(
                eq(deliverable.id, input.deliverableId),
                eq(deliverable.projectId, input.projectId),
              ),
            );
          if (!found) {
            throw new ORPCError("BAD_REQUEST", {
              message: "No such deliverable on this production.",
            });
          }
        }
        // A final render goes ahead only on an approved preview, which it records.
        const approvalId =
          input.kind === "final" ? await requireApprovedPreview(tx, input.projectId) : null;
        const startedAt = input.startedAt ?? new Date();
        const [row] = await tx
          .insert(renderRun)
          .values({
            workspaceId: context.workspaceId,
            projectId: input.projectId,
            deliverableId: input.deliverableId ?? null,
            kind: input.kind,
            status: input.status,
            provider: input.provider,
            machineType: input.machineType,
            gpu: input.gpu,
            startedAt,
            finishedAt: input.finishedAt ?? null,
            minutes: input.minutes ?? null,
            currency: input.costMinor === null ? null : (input.currency ?? null),
            costMinor: input.currency ? (input.costMinor ?? null) : null,
            passThrough: input.passThrough,
            logUrl: input.logUrl,
            outputs: (input.outputs ?? []) satisfies Array<RenderOutput>,
            notes: input.notes,
            approvalId,
            agent,
            reportedById: context.membership.id,
            ...completed(input.status, startedAt, input),
          })
          .returning({ id: renderRun.id });
        return { id: row.id, companyId: access.project.companyId };
      });
      await asServer(context, (tx) => postRunCost(tx, context, made.id));
      await announceProduction(context, input.projectId, made.companyId);
      const [run] = await context.inWorkspace((tx) => loadRuns(tx, eq(renderRun.id, made.id)));
      return run;
    }),

  /**
   * Updates a run as it goes: its status, minutes, cost and outputs. Once its cost is posted, the
   * cost and minutes no longer change.
   */
  update: teamProcedure
    .route({ method: "POST", path: "/renders/{id}", summary: "Update a render run" })
    .input(z.object({ id: z.uuid(), status: RenderStatus.optional(), ...RunInput }))
    .output(RenderRun)
    .handler(async ({ input, context }) => {
      const projectId = await context.inWorkspace(async (tx) => {
        const [row] = await tx.select().from(renderRun).where(eq(renderRun.id, input.id));
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such render run." });
        }
        await runnerAccess(tx, context, row.projectId);
        const [posted] = await tx
          .select({ id: projectCost.id })
          .from(projectCost)
          .where(eq(projectCost.renderRunId, row.id));
        const { id, status, ...changes } = input;
        if (
          posted &&
          (changes.costMinor !== undefined ||
            changes.currency !== undefined ||
            changes.minutes !== undefined ||
            changes.passThrough !== undefined)
        ) {
          throw new ORPCError("CONFLICT", {
            message: "This run's cost is posted to the ledger already: correct it there.",
          });
        }
        if (FINISHED.has(row.status) && status && status !== row.status) {
          throw new ORPCError("CONFLICT", { message: "A finished run stays finished." });
        }
        const next = status ?? row.status;
        // A run that ends now gets its end time and minutes, unless the runner gave them.
        const ending = !FINISHED.has(row.status) && FINISHED.has(next);
        const startedAt = changes.startedAt ?? row.startedAt;
        const finishedAt = ending ? (changes.finishedAt ?? new Date()) : changes.finishedAt;
        const minutes =
          ending && finishedAt
            ? (changes.minutes ?? row.minutes ?? minutesBetween(startedAt, finishedAt))
            : changes.minutes;
        await tx
          .update(renderRun)
          .set({ ...changes, status: next, finishedAt, minutes })
          .where(eq(renderRun.id, id));
        return row.projectId;
      });
      await asServer(context, (tx) => postRunCost(tx, context, input.id));
      await announceProduction(context, projectId, null);
      const [run] = await context.inWorkspace((tx) => loadRuns(tx, eq(renderRun.id, input.id)));
      return run;
    }),

  /** Uploads one of a run's output files into Basewyse, as an asset of its production. */
  uploadOutput: teamProcedure
    .route({ method: "POST", path: "/renders/{id}/outputs", summary: "Upload a render's output" })
    .input(
      z.object({
        id: z.uuid(),
        file: z
          .file()
          .max(200_000_000, "Upload outputs up to 200 MB; report bigger ones as links."),
        sharedWithClient: z.boolean().optional(),
      }),
    )
    .output(Asset)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const [row] = await tx.select().from(renderRun).where(eq(renderRun.id, input.id));
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such render run." });
        }
        await runnerAccess(tx, context, row.projectId);
        const id = await addAsset(context, tx, {
          projectId: row.projectId,
          file: input.file,
          sharedWithClient: input.sharedWithClient,
          renderRunId: row.id,
        });
        const [one] = await loadAssets(tx, eq(asset.id, id));
        return one;
      }),
    ),
};

// ---------------------------------------------------------------------------------------------
// Costs and margin

const Money = z.object({ currency: z.string(), minor: z.number().int() });

export const ProjectMargin = z.object({
  /** The base currency every figure is in. */
  currency: z.string(),
  /** Income booked from the project's invoices. */
  revenueMinor: z.number().int(),
  /** Machine time from render runs, not billed on. */
  renderMinor: z.number().int(),
  /** Costs billed on to the client at cost: render runs marked pass-through. */
  passThroughMinor: z.number().int(),
  /** Approved expenses claimed on the project. */
  expensesMinor: z.number().int(),
  /** Revenue less every cost. */
  marginMinor: z.number().int(),
  /** Margin as a share of revenue without pass-through, or null without revenue. */
  marginPercent: z.number().nullable(),
  costs: z.array(
    z.object({
      id: z.uuid(),
      description: z.string(),
      incurredOn: z.string(),
      amount: Money,
      baseMinor: z.number().int(),
      passThrough: z.boolean(),
      renderRunId: z.uuid().nullable(),
      entryCode: z.string().nullable(),
    }),
  ),
});

/** A project's revenue, costs and margin in base. Runs as the server's work once checked. */
export async function marginOf(tx: Transaction, caller: Caller, projectId: string) {
  const settings = await settingsOf(tx, caller);
  const [{ revenue }] = await tx.execute<{ revenue: string }>(sql`
    select coalesce(-sum(l.base_minor), 0)::bigint as revenue
    from ${journalLine} l
    join ${journalEntry} e on e.id = l.entry_id
    join ${invoice} i on i.id = e.invoice_id
    join ${ledgerAccount} a on a.id = l.account_id
    where i.project_id = ${projectId} and a.kind = 'income' and a.code is distinct from 'fx'`);
  const [{ spent }] = await tx.execute<{ spent: string }>(sql`
    select coalesce(sum(${expense.baseMinor}), 0)::bigint as spent from ${expense}
    where ${expense.projectId} = ${projectId}
      and ${expense.status} in ('approved', 'reimbursed', 'paid')`);
  const costs = await tx
    .select({ row: projectCost, code: journalEntry.code })
    .from(projectCost)
    .leftJoin(journalEntry, eq(journalEntry.id, projectCost.entryId))
    .where(eq(projectCost.projectId, projectId))
    .orderBy(desc(projectCost.incurredOn), desc(projectCost.createdAt));
  const revenueMinor = Number(revenue);
  const expensesMinor = Number(spent);
  const sum = (passThrough: boolean) =>
    costs
      .filter((one) => one.row.passThrough === passThrough)
      .reduce((total, one) => total + one.row.baseMinor, 0);
  const renderMinor = sum(false);
  const passThroughMinor = sum(true);
  const marginMinor = revenueMinor - renderMinor - passThroughMinor - expensesMinor;
  const earned = revenueMinor - passThroughMinor;
  return {
    currency: settings.baseCurrency,
    revenueMinor,
    renderMinor,
    passThroughMinor,
    expensesMinor,
    marginMinor,
    marginPercent: earned > 0 ? Math.round((marginMinor / earned) * 1000) / 10 : null,
    costs: costs.map(({ row, code }) => ({
      id: row.id,
      description: row.description,
      incurredOn: row.incurredOn,
      amount: { currency: row.currency, minor: row.amountMinor },
      baseMinor: row.baseMinor,
      passThrough: row.passThrough,
      renderRunId: row.renderRunId,
      entryCode: code,
    })),
  };
}

export const projectCostProcedures = {
  /**
   * A production's revenue, costs and margin in the base currency: render runs (pass-through apart)
   * and approved expenses against income from its invoices. Needs project.budget.view.
   */
  margin: teamProcedure
    .route({
      method: "GET",
      path: "/productions/{projectId}/margin",
      summary: "A production's margin",
    })
    .input(z.object({ projectId: z.uuid() }))
    .output(ProjectMargin)
    .handler(async ({ input, context }) => {
      requirePermission(context, "project.budget.view");
      await context.inWorkspace((tx) => productionAccess(tx, context, input.projectId));
      return asServer(context, (tx) => marginOf(tx, context, input.projectId));
    }),
};
