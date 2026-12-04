// Production (CONTEXT.md, Production; docs/adr/0018-production.md): media work run as projects.
// Rendering itself stays outside Basewyse: an external runner reports its runs through the API.
import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { membership } from "./auth.ts";
import { createdAt, id, updatedAt, workspaceId } from "./columns.ts";
import { project } from "./project.ts";
import { forClients, forStaff, inWorkspace } from "./rls.ts";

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
