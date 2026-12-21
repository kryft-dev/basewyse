import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import {
  boolean,
  date,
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

import { membership, workspace } from "./auth.ts";
import { project } from "./project.ts";
import { currentMembershipId, forClients, forStaff, inWorkspace, scopeOf } from "./rls.ts";

export const projectMilestoneKind = pgEnum("project_milestone_kind", ["completion", "billing"]);

const id = () =>
  uuid("id")
    .default(sql`pg_catalog.gen_random_uuid()`)
    .primaryKey();
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();

// The project subquery inherits company and programme scope. New delivery records under
// an NDA are restricted to assigned team members, even if they ordinarily see all projects.
const projectReach = (projectId: AnyPgColumn, restriction: SQL) =>
  sql`exists (select 1 from "project" p where p."id" = ${projectId} and (${restriction}))`;
const clientProjectReach = (projectId: AnyPgColumn) => projectReach(projectId, sql`not p."nda"`);
const teamProjectReach = (projectId: AnyPgColumn) =>
  projectReach(
    projectId,
    sql`(${scopeOf("projects")} = 'all' and not p."nda") or staff_on_project(p."id")`,
  );
const holdsProjectAccess = (...permissions: Array<string>) =>
  sql`member_holds(${currentMembershipId}, array[${sql.join(
    permissions.map((permission) => sql.raw(`'${permission}'`)),
    sql`, `,
  )}]::text[])`;

/** An agreed point in the project, with its own completion and publication state. */
export const projectMilestone = pgTable(
  "project_milestone",
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: uuid("project_id").notNull(),
    kind: projectMilestoneKind("kind").notNull(),
    title: text("title").notNull(),
    description: text("description").default("").notNull(),
    dueOn: date("due_on", { mode: "string" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    published: boolean("published").default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("project_milestone_workspace_project_id_key").on(t.workspaceId, t.projectId, t.id),
    foreignKey({
      name: "project_milestone_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    inWorkspace("project_milestone_in_workspace", t.workspaceId),
    forClients(
      "project_milestone_client",
      sql`${t.published} and ${clientProjectReach(t.projectId)} and ${holdsProjectAccess("portal.projects")}`,
      sql`false`,
    ),
    forStaff("project_milestone_staff", teamProjectReach(t.projectId)),
  ],
);

/** A file in the general project file area, optionally attached to one of its milestones. */
export const projectFile = pgTable(
  "project_file",
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: uuid("project_id").notNull(),
    milestoneId: uuid("milestone_id"),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    shared: boolean("shared").default(false).notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("project_file_project_idx").on(t.workspaceId, t.projectId, t.createdAt),
    foreignKey({
      name: "project_file_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "project_file_milestone_fk",
      columns: [t.workspaceId, t.projectId, t.milestoneId],
      foreignColumns: [
        projectMilestone.workspaceId,
        projectMilestone.projectId,
        projectMilestone.id,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "project_file_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("project_file_in_workspace", t.workspaceId),
    forClients(
      "project_file_client",
      sql`${t.shared} and ${clientProjectReach(t.projectId)}
        and ${holdsProjectAccess("portal.projects")} and ${holdsProjectAccess("portal.files.view")}
        and (${t.milestoneId} is null or exists (
          select 1 from "project_milestone" m where m."id" = ${t.milestoneId} and m."published"
        ))`,
      sql`false`,
    ),
    forStaff(
      "project_file_staff",
      sql`${teamProjectReach(t.projectId)} and (
        ${currentMembershipId} is null or ${holdsProjectAccess("file.view.all")}
        or (staff_on_project(${t.projectId}) and ${holdsProjectAccess("file.view.project")})
      )`,
    ),
  ],
);
