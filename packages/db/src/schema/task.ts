import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { appRole, currentWorkspaceId } from "./rls.ts";

/** Where a task is on the board (CONTEXT.md). */
export const taskStatus = pgEnum("task_status", ["to_do", "doing", "in_review", "done"]);
export type TaskStatus = (typeof taskStatus.enumValues)[number];

export const task = pgTable(
  "task",
  {
    id: uuid("id")
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    status: taskStatus("status").default("to_do").notNull(),
    /** The membership the task is on. Null means open to anyone. */
    assigneeId: uuid("assignee_id"),
    createdById: uuid("created_by_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("task_workspace_assignee_idx").on(t.workspaceId, t.assigneeId, t.status),
    // Actors are memberships (ADR 0002), and they must belong to the task's own workspace.
    foreignKey({
      name: "task_assignee_fk",
      columns: [t.workspaceId, t.assigneeId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "task_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    pgPolicy("task_in_workspace", {
      for: "all",
      to: appRole,
      using: sql`${t.workspaceId} = ${currentWorkspaceId}`,
      withCheck: sql`${t.workspaceId} = ${currentWorkspaceId}`,
    }),
  ],
);
