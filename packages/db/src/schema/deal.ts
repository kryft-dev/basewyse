import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { company, project } from "./project.ts";
import { lostReason, pipelineStage, salesSource } from "./sales.ts";
import type { StageKind } from "./sales.ts";
import { currentMembershipId, forStaff, inWorkspace, notForClients, scopeOf } from "./rls.ts";

/** Work being pursued with a company (CONTEXT.md). Winning it offers to create the project. */
export const deal = pgTable(
  "deal",
  {
    id: uuid("id")
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    /**
     * Its number in the workspace, D-1, D-2, …, given by a trigger from deal_sequence as it is
     * added, so two deals added at once never share one.
     */
    number: integer("number").default(0).notNull(),
    title: text("title").notNull(),
    /** Integer minor units with the currency beside them, as all money is (ADR 0001). */
    valueMinor: bigint("value_minor", { mode: "number" }).default(0).notNull(),
    currency: text("currency").default("USD").notNull(),
    /** The member pursuing it. Actors are memberships (ADR 0002). */
    ownerId: uuid("owner_id").notNull(),
    /** The workspace's own stage the deal is in (pipeline_stage). */
    stageId: uuid("stage_id").notNull(),
    /** Open, won or lost: always its stage's kind, which the foreign key below enforces. */
    outcome: text("outcome").$type<StageKind>().default("open").notNull(),
    /** One of the workspace's lost reasons, besides the words in `closedReason`. */
    lostReasonId: uuid("lost_reason_id"),
    /** Where it came from (sales_source). */
    sourceId: uuid("source_id"),
    /** The member who referred it, who earns their referrer share of its net receipts. */
    referrerId: uuid("referrer_id"),
    expectedCloseOn: date("expected_close_on", { mode: "string" }),
    description: text("description").default("").notNull(),
    /** What happens next to move it along, in a few words, such as "Send the revised quote". */
    nextStep: text("next_step"),
    /** When the next step is due, if it has a day. */
    nextStepOn: date("next_step_on", { mode: "string" }),
    /** Why it was won or lost. A lost deal always has one. */
    closedReason: text("closed_reason"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** The project a won deal became, or was linked to. */
    projectId: uuid("project_id"),
    createdById: uuid("created_by_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    unique("deal_workspace_id_key").on(t.workspaceId, t.id),
    unique("deal_workspace_number_key").on(t.workspaceId, t.number),
    check(
      "deal_next_step_check",
      sql`${t.nextStep} is null or length(${t.nextStep}) between 1 and 200`,
    ),
    index("deal_workspace_outcome_idx").on(t.workspaceId, t.outcome),
    index("deal_workspace_owner_idx").on(t.workspaceId, t.ownerId, t.outcome),
    index("deal_workspace_company_idx").on(t.workspaceId, t.companyId),
    check("deal_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("deal_value_check", sql`${t.valueMinor} >= 0`),
    check("deal_lost_reason_check", sql`${t.outcome} <> 'lost' or ${t.closedReason} is not null`),
    check("deal_project_when_won_check", sql`${t.projectId} is null or ${t.outcome} = 'won'`),
    index("deal_workspace_stage_id_idx").on(t.workspaceId, t.stageId),
    foreignKey({
      name: "deal_stage_fk",
      columns: [t.workspaceId, t.stageId, t.outcome],
      foreignColumns: [pipelineStage.workspaceId, pipelineStage.id, pipelineStage.kind],
    }),
    foreignKey({
      name: "deal_referrer_fk",
      columns: [t.workspaceId, t.referrerId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "deal_source_fk",
      columns: [t.workspaceId, t.sourceId],
      foreignColumns: [salesSource.workspaceId, salesSource.id],
    }),
    foreignKey({
      name: "deal_lost_reason_fk",
      columns: [t.workspaceId, t.lostReasonId],
      foreignColumns: [lostReason.workspaceId, lostReason.id],
    }),
    foreignKey({
      name: "deal_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "deal_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }),
    foreignKey({
      name: "deal_owner_fk",
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "deal_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("deal_in_workspace", t.workspaceId),
    notForClients("deal_client"),
    // Every deal with deal.view.all, the ones they own with deal.view.own, none without either.
    forStaff(
      "deal_staff",
      sql`${scopeOf("deals")} = 'all' or (${scopeOf("deals")} = 'own' and ${t.ownerId} = ${currentMembershipId})`,
    ),
  ],
);

/** The last deal number given in each workspace: the row is locked while the next is taken. */
export const dealSequence = pgTable(
  "deal_sequence",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    last: integer("last").default(0).notNull(),
  },
  (t) => [
    inWorkspace("deal_sequence_in_workspace", t.workspaceId),
    notForClients("deal_sequence_client"),
  ],
);
