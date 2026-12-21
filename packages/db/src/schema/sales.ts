// Sales: the workspace's own pipeline stages and lost reasons (CONTEXT.md: Stage, Lost reason),
// docs/adr/0017-sales-and-outreach.md.
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { createdAt, id, workspaceId } from "./columns.ts";
import { company } from "./project.ts";
import { forStaff, inWorkspace, notForClients } from "./rls.ts";

/**
 * What a stage means: still being pursued (`open`), or one of the two fixed ends a deal is won or
 * lost in. Each workspace has exactly one won and one lost stage; the open ones it edits.
 */
export const STAGE_KINDS = ["open", "won", "lost"] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

/** A column on the board (CONTEXT.md, Stage), in the workspace's order. */
export const pipelineStage = pgTable(
  "pipeline_stage",
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    kind: text("kind").$type<StageKind>().default("open").notNull(),
    /** How likely a deal here is to be won, in percent: what the forecast weighs its value by. */
    probability: integer("probability").default(10).notNull(),
    /** An open deal untouched for longer than this many days here is going stale. */
    staleDays: integer("stale_days").default(14).notNull(),
    position: integer("position").default(0).notNull(),
    /** Archived stages hold no deals and leave the board; they are kept for history. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("pipeline_stage_workspace_id_key").on(t.workspaceId, t.id),
    // Deals point at (stage, kind), so a deal's outcome always matches its stage's kind.
    unique("pipeline_stage_workspace_id_kind_key").on(t.workspaceId, t.id, t.kind),
    uniqueIndex("pipeline_stage_one_end_idx")
      .on(t.workspaceId, t.kind)
      .where(sql`${t.kind} <> 'open'`),
    index("pipeline_stage_workspace_idx").on(t.workspaceId, t.position),
    check("pipeline_stage_kind_check", sql`${t.kind} in ('open', 'won', 'lost')`),
    check("pipeline_stage_probability_check", sql`${t.probability} between 0 and 100`),
    check("pipeline_stage_stale_days_check", sql`${t.staleDays} between 1 and 365`),
    check("pipeline_stage_name_check", sql`length(${t.name}) between 1 and 60`),
    inWorkspace("pipeline_stage_in_workspace", t.workspaceId),
    notForClients("pipeline_stage_client"),
  ],
);

/** Why deals are lost, as a list the workspace edits (CONTEXT.md, Lost reason). */
export const lostReason = pgTable(
  "lost_reason",
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    position: integer("position").default(0).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("lost_reason_workspace_id_key").on(t.workspaceId, t.id),
    check("lost_reason_name_check", sql`length(${t.name}) between 1 and 80`),
    inWorkspace("lost_reason_in_workspace", t.workspaceId),
    notForClients("lost_reason_client"),
  ],
);

/** What kind of channel a source is (CONTEXT.md, Source). */
export const SOURCE_KINDS = [
  "platform",
  "outreach",
  "warm",
  "referral",
  "partner",
  "other",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/**
 * Where leads and deals come from (CONTEXT.md, Source): a platform such as Upwork, hand-written
 * outreach, the warm network, a referral, or an agency partner, which names its agency's company.
 */
export const salesSource = pgTable(
  "sales_source",
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    kind: text("kind").$type<SourceKind>().notNull(),
    /** For an agency partner: the agency, whose jobs are each a deal under its company. */
    companyId: uuid("company_id"),
    position: integer("position").default(0).notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("sales_source_workspace_id_key").on(t.workspaceId, t.id),
    check(
      "sales_source_kind_check",
      sql`${t.kind} in ('platform', 'outreach', 'warm', 'referral', 'partner', 'other')`,
    ),
    check("sales_source_name_check", sql`length(${t.name}) between 1 and 80`),
    check("sales_source_partner_check", sql`${t.companyId} is null or ${t.kind} = 'partner'`),
    foreignKey({
      name: "sales_source_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    inWorkspace("sales_source_in_workspace", t.workspaceId),
    notForClients("sales_source_client"),
  ],
);

/**
 * Every stage a deal has been in, and when (CONTEXT.md, Funnel): written by a trigger whenever a
 * deal is added or changes stage, so conversion by stage can be read however the deal got there.
 */
export const dealStageLog = pgTable(
  "deal_stage_log",
  {
    id: id(),
    workspaceId: workspaceId(),
    dealId: uuid("deal_id").notNull(),
    stageId: uuid("stage_id").notNull(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("deal_stage_log_deal_idx").on(t.workspaceId, t.dealId, t.at),
    index("deal_stage_log_stage_idx").on(t.workspaceId, t.stageId),
    foreignKey({
      name: "deal_stage_log_stage_fk",
      columns: [t.workspaceId, t.stageId],
      foreignColumns: [pipelineStage.workspaceId, pipelineStage.id],
    }),
    inWorkspace("deal_stage_log_in_workspace", t.workspaceId),
    notForClients("deal_stage_log_client"),
    // Whoever sees the deal sees where it has been.
    forStaff(
      "deal_stage_log_staff",
      sql`exists (select 1 from "deal" d where d."id" = ${t.dealId})`,
    ),
  ],
);
