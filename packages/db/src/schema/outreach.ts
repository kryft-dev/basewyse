// Leads and the outreach log (CONTEXT.md: Lead, Outreach log), docs/adr/0017-sales-and-outreach.md.
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { createdAt, id, workspaceId } from "./columns.ts";
import { contact } from "./contacts.ts";
import { deal } from "./deal.ts";
import { company } from "./project.ts";
import { currentMembershipId, forStaff, inWorkspace, notForClients, scopeOf } from "./rls.ts";
import { salesSource } from "./sales.ts";

/** One thing a lead must pass before it becomes a deal, as the workspace words it. */
export interface QualificationCheck {
  key: string;
  label: string;
}

/** The workspace's sales settings: one row, made the first time they are read. */
export const salesSettings = pgTable(
  "sales_settings",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** What a lead is checked for before it becomes a deal, in order. */
    qualificationChecks: jsonb("qualification_checks")
      .$type<Array<QualificationCheck>>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    /** How many AI lead briefs the workspace takes a day, so reps are never flooded. */
    briefDailyCap: integer("brief_daily_cap").default(10).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check("sales_settings_cap_check", sql`${t.briefDailyCap} between 0 and 500`),
    inWorkspace("sales_settings_in_workspace", t.workspaceId),
    notForClients("sales_settings_client"),
  ],
);

export const LEAD_STATUSES = ["open", "disqualified", "converted"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * Someone the agency might work for, before there is a deal (CONTEXT.md, Lead). Only details the
 * lead shares publicly are kept. Converting a qualified lead makes its deal.
 */
export const lead = pgTable(
  "lead",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** The business, or the person, to reach. */
    name: text("name").notNull(),
    /** The person to write to there, as they name themselves in public. */
    contactName: text("contact_name").default("").notNull(),
    website: text("website").default("").notNull(),
    /** ISO 3166 alpha-2: whose rules on unasked-for messages apply. */
    country: text("country"),
    /** Public ways to reach them: a published email, a profile link. */
    contact: text("contact").default("").notNull(),
    description: text("description").default("").notNull(),
    sourceId: uuid("source_id"),
    /** The rep working it; null until someone is given it. */
    ownerId: uuid("owner_id"),
    status: text("status").$type<LeadStatus>().default("open").notNull(),
    /** Which qualification checks it passes, by key. */
    checks: jsonb("checks")
      .$type<Record<string, boolean>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    disqualifiedReason: text("disqualified_reason"),
    /** An existing company it is, if any; converting makes one otherwise. */
    companyId: uuid("company_id"),
    /** The company contact made from or linked to the lead. Touches stay on the lead. */
    contactId: uuid("contact_id"),
    /** The deal it became. */
    dealId: uuid("deal_id"),
    convertedAt: timestamp("converted_at", { withTimezone: true }),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    unique("lead_workspace_id_key").on(t.workspaceId, t.id),
    uniqueIndex("lead_deal_idx").on(t.dealId),
    index("lead_workspace_owner_idx").on(t.workspaceId, t.ownerId, t.status),
    check("lead_status_check", sql`${t.status} in ('open', 'disqualified', 'converted')`),
    check("lead_name_check", sql`length(${t.name}) between 1 and 200`),
    check("lead_contact_company_check", sql`${t.contactId} is null or ${t.companyId} is not null`),
    check("lead_country_check", sql`${t.country} is null or ${t.country} ~ '^[A-Z]{2}$'`),
    check("lead_converted_check", sql`(${t.status} = 'converted') = (${t.dealId} is not null)`),
    foreignKey({
      name: "lead_source_fk",
      columns: [t.workspaceId, t.sourceId],
      foreignColumns: [salesSource.workspaceId, salesSource.id],
    }),
    foreignKey({
      name: "lead_owner_fk",
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "lead_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    foreignKey({
      name: "lead_contact_fk",
      columns: [t.workspaceId, t.companyId, t.contactId],
      foreignColumns: [contact.workspaceId, contact.companyId, contact.id],
    }),
    foreignKey({
      name: "lead_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deal.workspaceId, deal.id],
    }),
    foreignKey({
      name: "lead_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("lead_in_workspace", t.workspaceId),
    notForClients("lead_client"),
    // Every lead with lead.view.all; their own with lead.view.own.
    forStaff(
      "lead_staff",
      sql`${scopeOf("leads")} = 'all' or (${scopeOf("leads")} = 'own' and ${t.ownerId} = ${currentMembershipId})`,
    ),
  ],
);

export const TOUCH_CHANNELS = [
  "email",
  "linkedin",
  "platform",
  "social",
  "call",
  "meeting",
  "other",
] as const;
export type TouchChannel = (typeof TOUCH_CHANNELS)[number];

/**
 * One touch with a lead or deal (CONTEXT.md, Outreach log): who, by which channel, which way,
 * when, with proof. Append-only, enforced by a trigger, because commission is attributed from it:
 * a mistake is put right by a new touch that `corrects` the old one.
 */
export const outreachTouch = pgTable(
  "outreach_touch",
  {
    id: id(),
    workspaceId: workspaceId(),
    leadId: uuid("lead_id"),
    dealId: uuid("deal_id"),
    /** Who made the touch, or who it came to. */
    memberId: uuid("member_id").notNull(),
    channel: text("channel").$type<TouchChannel>().notNull(),
    direction: text("direction").$type<"out" | "in">().notNull(),
    happenedAt: timestamp("happened_at", { withTimezone: true }).notNull(),
    /** A link that shows it happened: the sent message, the platform thread. */
    proofUrl: text("proof_url").default("").notNull(),
    /** An uploaded screenshot or file, in the file store, checked against its hash. */
    proofKey: text("proof_key"),
    proofName: text("proof_name"),
    proofType: text("proof_type"),
    proofSha256: text("proof_sha256"),
    note: text("note").default("").notNull(),
    /** The earlier touch this one puts right. */
    correctsId: uuid("corrects_id"),
    /** The AI agent that logged it, for an inbound touch only; null for a person. */
    byAgent: text("by_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("outreach_touch_workspace_id_key").on(t.workspaceId, t.id),
    index("outreach_touch_lead_idx").on(t.workspaceId, t.leadId, t.happenedAt),
    index("outreach_touch_deal_idx").on(t.workspaceId, t.dealId, t.happenedAt),
    index("outreach_touch_member_idx").on(t.workspaceId, t.memberId, t.happenedAt),
    check("outreach_touch_subject_check", sql`${t.leadId} is not null or ${t.dealId} is not null`),
    check(
      "outreach_touch_channel_check",
      sql`${t.channel} in ('email', 'linkedin', 'platform', 'social', 'call', 'meeting', 'other')`,
    ),
    check("outreach_touch_direction_check", sql`${t.direction} in ('out', 'in')`),
    check("outreach_touch_agent_check", sql`${t.byAgent} is null or ${t.direction} = 'in'`),
    foreignKey({
      name: "outreach_touch_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [lead.workspaceId, lead.id],
    }),
    foreignKey({
      name: "outreach_touch_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deal.workspaceId, deal.id],
    }),
    foreignKey({
      name: "outreach_touch_member_fk",
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "outreach_touch_corrects_fk",
      columns: [t.workspaceId, t.correctsId],
      foreignColumns: [t.workspaceId, t.id],
    }),
    inWorkspace("outreach_touch_in_workspace", t.workspaceId),
    notForClients("outreach_touch_client"),
    // Everyone's touches with outreach.view.all; with outreach.view.own their own, and those on
    // the leads and deals they own. A touch is always written as the caller's own.
    forStaff(
      "outreach_touch_staff",
      sql`${scopeOf("outreach")} = 'all' or (${scopeOf("outreach")} = 'own' and (${t.memberId} = ${currentMembershipId} or exists (select 1 from "lead" l where l."id" = ${t.leadId} and l."owner_id" = ${currentMembershipId}) or exists (select 1 from "deal" d where d."id" = ${t.dealId} and d."owner_id" = ${currentMembershipId})))`,
      sql`${t.memberId} = ${currentMembershipId}`,
    ),
  ],
);

/**
 * A lead brief (CONTEXT.md, Lead brief): what an AI agent found out about a lead, and drafts for
 * the rep to write from, landing in the rep's Inbox. Capped per day per workspace
 * (`sales_settings.brief_daily_cap`). The rep writes and sends; the brief never does.
 */
export const leadBrief = pgTable(
  "lead_brief",
  {
    id: id(),
    workspaceId: workspaceId(),
    leadId: uuid("lead_id").notNull(),
    /** The rep it is for: the lead's owner when it was written. */
    forMemberId: uuid("for_member_id").notNull(),
    /** One line for the Inbox. */
    summary: text("summary").notNull(),
    /** The brief itself, in Markdown. */
    body: text("body").notNull(),
    /** The member whose session wrote it. */
    writtenById: uuid("written_by_id").notNull(),
    /** The AI agent that wrote it, or null for a person. */
    byAgent: text("by_agent"),
    /** When the rep marked it done; until then it waits in their Inbox. */
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("lead_brief_workspace_id_key").on(t.workspaceId, t.id),
    index("lead_brief_member_idx").on(t.workspaceId, t.forMemberId, t.doneAt),
    index("lead_brief_created_idx").on(t.workspaceId, t.createdAt),
    check("lead_brief_summary_check", sql`length(${t.summary}) between 1 and 300`),
    check("lead_brief_body_check", sql`length(${t.body}) between 1 and 50000`),
    foreignKey({
      name: "lead_brief_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [lead.workspaceId, lead.id],
    }),
    foreignKey({
      name: "lead_brief_for_member_fk",
      columns: [t.workspaceId, t.forMemberId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "lead_brief_written_by_fk",
      columns: [t.workspaceId, t.writtenById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("lead_brief_in_workspace", t.workspaceId),
    notForClients("lead_brief_client"),
    // Whoever sees the lead sees its briefs.
    forStaff("lead_brief_staff", sql`exists (select 1 from "lead" l where l."id" = ${t.leadId})`),
  ],
);
