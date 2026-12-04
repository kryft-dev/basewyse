// Production (CONTEXT.md, Production; docs/adr/0018-production.md): media work run as projects.
// Rendering itself stays outside Basewyse: an external runner reports its runs through the API.
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  jsonb,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { membership } from "./auth.ts";
import { createdAt, id, updatedAt, workspaceId } from "./columns.ts";
import { journalEntry } from "./money.ts";
import { company, project } from "./project.ts";
import {
  clientCompanyId,
  currentMembershipId,
  forClients,
  forStaff,
  inWorkspace,
  notForClients,
} from "./rls.ts";

/** What kind of piece a production makes. */
export const PRODUCTION_FORMATS = [
  "reel",
  "edit",
  "promo",
  "product",
  "episode",
  "clip",
  "other",
] as const;
export const productionFormat = pgEnum("production_format", PRODUCTION_FORMATS);

/** Where a production is, in order (CONTEXT.md, Production stage). */
export const PRODUCTION_STAGES = [
  "brief",
  "script",
  "storyboard",
  "assets",
  "preview",
  "approval",
  "final_render",
  "delivered",
] as const;
export type ProductionStage = (typeof PRODUCTION_STAGES)[number];
export const productionStage = pgEnum("production_stage", PRODUCTION_STAGES);

/** A visible production row follows its project, whoever reads it: team or client. */
const followsProject = (projectId: AnyPgColumn) =>
  sql`exists (select 1 from "project" p where p."id" = ${projectId})`;

/**
 * A project that makes media: its format, brief and stage (CONTEXT.md, Production). One per
 * project; the project stays the spine, with its people, tasks, channels and invoices.
 */
export const production = pgTable(
  "production",
  {
    projectId: uuid("project_id").primaryKey(),
    workspaceId: workspaceId(),
    format: productionFormat("format").default("reel").notNull(),
    stage: productionStage("stage").default("brief").notNull(),
    /** What the piece is for and what it must say: the brief, in plain text or Markdown. */
    brief: text("brief").default("").notNull(),
    /** White-label work: the agency partner's own client, named only as they name it. */
    endClient: text("end_client").default("").notNull(),
    /** When it is due to the client. */
    dueOn: date("due_on", { mode: "string" }),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("production_workspace_project_key").on(t.workspaceId, t.projectId),
    foreignKey({
      name: "production_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "production_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("production_in_workspace", t.workspaceId),
    forClients("production_client", followsProject(t.projectId)),
    forStaff("production_staff", followsProject(t.projectId)),
  ],
);

/**
 * One output a production delivers, such as a 9:16 reel at 1080×1920 (CONTEXT.md, Deliverable).
 * The file name pattern may use {project}, {variant}, {date} and {version}.
 */
export const deliverable = pgTable(
  "deliverable",
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: uuid("project_id").notNull(),
    name: text("name").notNull(),
    /** Such as 9:16, 4:5, 16:9 or 1:1. */
    aspectRatio: text("aspect_ratio").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    fileNamePattern: text("file_name_pattern").default("{project}-{variant}.mp4").notNull(),
    position: integer("position").default(0).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("deliverable_workspace_id_key").on(t.workspaceId, t.id),
    index("deliverable_project_idx").on(t.workspaceId, t.projectId),
    check("deliverable_aspect_check", sql`${t.aspectRatio} ~ '^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$'`),
    check(
      "deliverable_size_check",
      sql`${t.width} between 16 and 16384 and ${t.height} between 16 and 16384`,
    ),
    foreignKey({
      name: "deliverable_production_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [production.workspaceId, production.projectId],
    }).onDelete("cascade"),
    inWorkspace("deliverable_in_workspace", t.workspaceId),
    forClients("deliverable_client", followsProject(t.projectId)),
    forStaff("deliverable_staff", followsProject(t.projectId)),
  ],
);

/** One colour of a brand kit: what it is called and its `#rrggbb`. */
export interface BrandColour {
  name: string;
  hex: string;
}

/** One typeface of a brand kit, and what it is used for (headings, body, captions). */
export interface BrandFont {
  name: string;
  use: string;
}

/**
 * A company's brand kit (CONTEXT.md, Brand kit): colours, fonts, logo and the rules its work
 * must keep. Shown on every production for the company and read by AI agents through the API.
 */
export const brandKit = pgTable(
  "brand_kit",
  {
    companyId: uuid("company_id").primaryKey(),
    workspaceId: workspaceId(),
    colours: jsonb("colours").$type<Array<BrandColour>>().default([]).notNull(),
    fonts: jsonb("fonts").$type<Array<BrandFont>>().default([]).notNull(),
    /** Things the work must do, one per line, such as "Navy and cyan only". */
    dos: text("dos")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    /** Things it must never do, such as "No prices anywhere". */
    donts: text("donts")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    notes: text("notes").default("").notNull(),
    /** The logo's bytes in the file store (storage.ts). */
    logoKey: text("logo_key"),
    logoName: text("logo_name"),
    logoType: text("logo_type"),
    updatedById: uuid("updated_by_id").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: "brand_kit_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "brand_kit_updated_by_fk",
      columns: [t.workspaceId, t.updatedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("brand_kit_in_workspace", t.workspaceId),
    // A client sees their own company's kit, never another's.
    forClients("brand_kit_client", sql`${t.companyId} = ${clientCompanyId}`),
  ],
);

/** What an asset is, for the library's filters. */
export const ASSET_KINDS = [
  "video",
  "audio",
  "music",
  "sfx",
  "image",
  "font",
  "document",
  "other",
] as const;
export const assetKind = pgEnum("asset_kind", ASSET_KINDS);

/**
 * A file a production uses or makes (CONTEXT.md, Asset): footage, music, a font, a render. With no
 * project it belongs to the shared library, with its licence. Its bytes are in the file store.
 * An NDA project's assets are seen only by the people on it, whatever else they may see.
 */
export const asset = pgTable(
  "asset",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** The production it belongs to; none for the shared library. */
    projectId: uuid("project_id"),
    kind: assetKind("kind").default("other").notNull(),
    name: text("name").notNull(),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    /** Shown to the client in the portal. Library assets never are. */
    sharedWithClient: boolean("shared_with_client").default(false).notNull(),
    /** Where it came from, such as a stock library or "shot by us". */
    source: text("source").default("").notNull(),
    /** The licence it is used under, such as "Pixabay Content License" or "CC BY 4.0". */
    licence: text("licence").default("").notNull(),
    licenceUrl: text("licence_url").default("").notNull(),
    /** The day the licence ends, if it does. */
    expiresOn: date("expires_on", { mode: "string" }),
    /** The credit the licence asks for, word for word. */
    attribution: text("attribution").default("").notNull(),
    /** The render run that made it, when a runner uploaded it as an output. */
    renderRunId: uuid("render_run_id"),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (t) => [
    unique("asset_workspace_id_key").on(t.workspaceId, t.id),
    index("asset_project_idx").on(t.workspaceId, t.projectId),
    check("asset_library_not_shared", sql`${t.projectId} is not null or not ${t.sharedWithClient}`),
    foreignKey({
      name: "asset_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "asset_render_run_fk",
      columns: [t.workspaceId, t.renderRunId],
      foreignColumns: [renderRun.workspaceId, renderRun.id],
    }),
    foreignKey({
      name: "asset_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("asset_in_workspace", t.workspaceId),
    // A client sees what was shared with them on their own company's projects.
    forClients(
      "asset_client",
      sql`${t.projectId} is not null and ${t.sharedWithClient} and exists (select 1 from "project" p where p."id" = ${t.projectId})`,
    ),
    // The library, and the assets of the projects they see; an NDA project's only if they are on it.
    forStaff(
      "asset_staff",
      sql`${t.projectId} is null or exists (select 1 from "project" p where p."id" = ${t.projectId} and (not p."nda" or staff_on_project(p."id")))`,
    ),
  ],
);

/** A render is a preview, at a lower resolution for checking, or the final for delivery. */
export const renderKind = pgEnum("render_kind", ["preview", "final"]);
/** Where a render run is (CONTEXT.md, Render run). */
export const RENDER_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export const renderStatus = pgEnum("render_status", RENDER_STATUSES);

/** One output file of a run that stays outside Basewyse: its name and where the runner put it. */
export interface RenderOutput {
  name: string;
  url: string;
  sizeBytes: number | null;
  sha256: string | null;
}

/**
 * One render an external runner did for a production (CONTEXT.md, Render run): on what machine,
 * for how long, at what cost, and what it made. Reported through the API; the runner's cloud
 * credentials never reach Basewyse. Its cost posts once, to the project and the ledger.
 */
export const renderRun = pgTable(
  "render_run",
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: uuid("project_id").notNull(),
    /** The deliverable it renders, or none for every one. */
    deliverableId: uuid("deliverable_id"),
    kind: renderKind("kind").default("preview").notNull(),
    status: renderStatus("status").default("running").notNull(),
    /** Who rented the machine, such as hetzner or vast.ai. */
    provider: text("provider").default("").notNull(),
    /** The machine type, such as cpx51 or an RTX 4090. */
    machineType: text("machine_type").default("").notNull(),
    gpu: boolean("gpu").default(false).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Minutes the provider bills, which may be more than it ran (Hetzner bills started hours). */
    minutes: integer("minutes"),
    currency: text("currency"),
    costMinor: bigint("cost_minor", { mode: "number" }),
    /** Billed on to the client at cost, so the revenue target leaves it out. */
    passThrough: boolean("pass_through").default(false).notNull(),
    logUrl: text("log_url").default("").notNull(),
    outputs: jsonb("outputs").$type<Array<RenderOutput>>().default([]).notNull(),
    notes: text("notes").default("").notNull(),
    /**
     * The approval a final render went ahead on. Its foreign key, `render_run_approval_fk`, is
     * written by hand in migration 0037: declaring it here would make the two tables' types
     * depend on each other.
     */
    approvalId: uuid("approval_id"),
    /** The agent that reported it, from the Basewyse-Agent header, or empty for a person. */
    agent: text("agent").default("").notNull(),
    reportedById: uuid("reported_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("render_run_workspace_id_key").on(t.workspaceId, t.id),
    index("render_run_project_idx").on(t.workspaceId, t.projectId, t.createdAt),
    check("render_run_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("render_run_minutes_check", sql`${t.minutes} is null or ${t.minutes} >= 0`),
    check(
      "render_run_cost_check",
      sql`(${t.costMinor} is null) = (${t.currency} is null) and (${t.costMinor} is null or ${t.costMinor} >= 0)`,
    ),
    foreignKey({
      name: "render_run_production_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [production.workspaceId, production.projectId],
    }).onDelete("cascade"),
    foreignKey({
      name: "render_run_deliverable_fk",
      columns: [t.workspaceId, t.deliverableId],
      foreignColumns: [deliverable.workspaceId, deliverable.id],
    }).onDelete("set null"),
    foreignKey({
      name: "render_run_reported_by_fk",
      columns: [t.workspaceId, t.reportedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("render_run_in_workspace", t.workspaceId),
    notForClients("render_run_client"),
    forStaff("render_run_staff", followsProject(t.projectId)),
  ],
);

/**
 * Money spent on a project (CONTEXT.md, Project cost), such as a render run's machine time. Posted
 * to the ledger with it, so the project's margin and the books agree. Pass-through costs are
 * billed on to the client at cost.
 */
export const projectCost = pgTable(
  "project_cost",
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: uuid("project_id").notNull(),
    description: text("description").notNull(),
    incurredOn: date("incurred_on", { mode: "string" }).notNull(),
    currency: text("currency").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /** Its value in the base currency, as the ledger booked it. */
    baseMinor: bigint("base_minor", { mode: "number" }).notNull(),
    passThrough: boolean("pass_through").default(false).notNull(),
    /** The render run it is the cost of: each run's cost posts once. */
    renderRunId: uuid("render_run_id").unique("project_cost_render_run_key"),
    entryId: uuid("entry_id").notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("project_cost_project_idx").on(t.workspaceId, t.projectId),
    check("project_cost_amount_check", sql`${t.amountMinor} > 0`),
    check("project_cost_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    foreignKey({
      name: "project_cost_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "project_cost_render_run_fk",
      columns: [t.workspaceId, t.renderRunId],
      foreignColumns: [renderRun.workspaceId, renderRun.id],
    }),
    foreignKey({
      name: "project_cost_entry_fk",
      columns: [t.workspaceId, t.entryId],
      foreignColumns: [journalEntry.workspaceId, journalEntry.id],
    }),
    foreignKey({
      name: "project_cost_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("project_cost_in_workspace", t.workspaceId),
    notForClients("project_cost_client"),
    forStaff("project_cost_staff", followsProject(t.projectId)),
  ],
);

/**
 * What an approval is for: a client approving a preview before the final render, an internal
 * step of a production, or anything else that needs a named person's yes.
 */
export const approvalKind = pgEnum("approval_kind", ["preview", "step", "other"]);
export const APPROVAL_STATES = ["pending", "approved", "rejected", "withdrawn"] as const;
export const approvalStatus = pgEnum("approval_status", APPROVAL_STATES);

/**
 * A request for one named member's yes or no (CONTEXT.md, Approval). A record, never inferred
 * from chat: only the approver it names decides it, a person and never an AI agent. A final
 * render waits for an approved preview.
 */
export const approval = pgTable(
  "approval",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** The production it is on, if any. */
    projectId: uuid("project_id"),
    kind: approvalKind("kind").default("step").notNull(),
    title: text("title").notNull(),
    details: text("details").default("").notNull(),
    /** What to look at: an asset, a render run's output, or a link. */
    assetId: uuid("asset_id"),
    renderRunId: uuid("render_run_id"),
    linkUrl: text("link_url").default("").notNull(),
    /** The member who decides: a client member for a preview, or a team member. */
    approverId: uuid("approver_id").notNull(),
    requestedById: uuid("requested_by_id").notNull(),
    status: approvalStatus("status").default("pending").notNull(),
    /** What the approver said with their decision. */
    note: text("note").default("").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("approval_workspace_id_key").on(t.workspaceId, t.id),
    index("approval_project_idx").on(t.workspaceId, t.projectId, t.status),
    index("approval_approver_idx").on(t.workspaceId, t.approverId, t.status),
    check(
      "approval_decided_check",
      sql`(${t.status} in ('approved', 'rejected')) = (${t.decidedAt} is not null)`,
    ),
    check("approval_not_own_check", sql`${t.approverId} <> ${t.requestedById}`),
    foreignKey({
      name: "approval_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "approval_asset_fk",
      columns: [t.workspaceId, t.assetId],
      foreignColumns: [asset.workspaceId, asset.id],
    }),
    foreignKey({
      name: "approval_render_run_fk",
      columns: [t.workspaceId, t.renderRunId],
      foreignColumns: [renderRun.workspaceId, renderRun.id],
    }),
    foreignKey({
      name: "approval_approver_fk",
      columns: [t.workspaceId, t.approverId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "approval_requested_by_fk",
      columns: [t.workspaceId, t.requestedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("approval_in_workspace", t.workspaceId),
    // A client sees only the approvals that name them.
    forClients("approval_client", sql`${t.approverId} = ${currentMembershipId}`),
    // A team member: those on projects they see, those with no project they asked or answer.
    forStaff(
      "approval_staff",
      sql`${t.approverId} = ${currentMembershipId} or ${t.requestedById} = ${currentMembershipId} or (${t.projectId} is not null and ${followsProject(t.projectId)})`,
    ),
  ],
);
