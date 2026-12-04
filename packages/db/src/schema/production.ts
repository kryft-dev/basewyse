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
import { company, project } from "./project.ts";
import { clientCompanyId, forClients, forStaff, inWorkspace } from "./rls.ts";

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
