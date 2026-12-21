// Historical costs and margin for video projects (ADR 0018).
import type { Transaction } from "@basewyse/db";
import {
  expense,
  invoice,
  journalEntry,
  journalLine,
  ledgerAccount,
  projectCost,
} from "@basewyse/db/schema";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { settingsOf } from "./ledger.ts";
import { requirePermission, teamProcedure } from "./procedures.ts";
import { productionAccess } from "./production.ts";
import type { Caller } from "./work.ts";

const Money = z.object({ currency: z.string(), minor: z.number().int() });

export const ProjectMargin = z.object({
  /** The base currency every figure is in. */
  currency: z.string(),
  /** Income booked from the project's invoices. */
  revenueMinor: z.number().int(),
  /** Historical project costs that were not billed on. */
  renderMinor: z.number().int(),
  /** Historical costs billed on to the client at cost. */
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
   * A production's revenue, historical costs, approved expenses and margin in the base currency.
   * Needs project.budget.view.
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
      return context.database.withWorkspace(
        context.workspaceId,
        (tx) => marginOf(tx, context, input.projectId),
        { membershipId: context.membership.id },
      );
    }),
};
