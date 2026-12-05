import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { project } from "./project.ts";
import {
  currentMembershipId,
  forClients,
  forStaff,
  inWorkspace,
  notForClients,
  scopeOf,
} from "./rls.ts";

/** Where a task is on the board (CONTEXT.md). Done and won't do close it. */
export const taskStatus = pgEnum("task_status", [
  "backlog",
  "to_do",
  "doing",
  "in_review",
  "done",
  "wont_do",
]);
export type TaskStatus = (typeof taskStatus.enumValues)[number];

/** The statuses that close a task: it is no longer open, overdue or waiting on anyone. */
export const CLOSED_TASK_STATUSES = ["done", "wont_do"] as const satisfies Array<TaskStatus>;

/** How urgent a task is (CONTEXT.md). */
export const taskPriority = pgEnum("task_priority", ["low", "normal", "high", "urgent"]);
export type TaskPriority = (typeof taskPriority.enumValues)[number];

/** A piece of work on a person, a project, or both (CONTEXT.md). */
export const task = pgTable(
  "task",
  {
    id: uuid("id")
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** The project the task is on, if any. A subtask is always on its parent's. */
    projectId: uuid("project_id"),
    /** The task this one is a step of (CONTEXT.md: Subtask). Subtasks have no subtasks. */
    parentId: uuid("parent_id"),
    /**
     * Its number in the workspace, #1, #2, …, given by a trigger from task_sequence as it is
     * added, so two tasks added at once never share one.
     */
    number: integer("number").default(0).notNull(),
    title: text("title").notNull(),
    /** What it is about, in plain text. */
    notes: text("notes").default("").notNull(),
    status: taskStatus("status").default("to_do").notNull(),
    priority: taskPriority("priority").default("normal").notNull(),
    /** The day it is due; past it while open, it is overdue. */
    dueOn: date("due_on", { mode: "string" }),
    /** Who checks it when it is in review: it waits in their Inbox then. */
    reviewerId: uuid("reviewer_id"),
    /** Shown in the portal to the client members of its project's company (portal.tasks). */
    clientVisible: boolean("client_visible").default(false).notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    unique("task_workspace_id_key").on(t.workspaceId, t.id),
    unique("task_workspace_number_key").on(t.workspaceId, t.number),
    index("task_workspace_reviewer_idx").on(t.workspaceId, t.reviewerId, t.status),
    index("task_workspace_project_idx").on(t.workspaceId, t.projectId, t.status),
    index("task_workspace_created_by_idx").on(t.workspaceId, t.createdById, t.status),
    index("task_workspace_parent_idx").on(t.workspaceId, t.parentId),
    foreignKey({
      name: "task_parent_fk",
      columns: [t.workspaceId, t.parentId],
      foreignColumns: [t.workspaceId, t.id],
    }).onDelete("cascade"),
    check("task_not_own_parent_check", sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`),
    foreignKey({
      name: "task_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    // Actors are memberships (ADR 0002), and they must belong to the task's own workspace.
    foreignKey({
      name: "task_reviewer_fk",
      columns: [t.workspaceId, t.reviewerId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "task_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("task_in_workspace", t.workspaceId),
    // Clients see only the tasks of their own company's projects marked for them (ADR 0003).
    forClients(
      "task_client",
      sql`${t.clientVisible} and ${t.projectId} is not null and exists (select 1 from "project" p where p."id" = ${t.projectId})`,
    ),
    // Every task with task.view.all; with task.view.project the tasks of the projects they are
    // on; and with task.view.own (or more) any task they made or that is on them.
    forStaff(
      "task_staff",
      sql`${scopeOf("tasks")} = 'all' or (${scopeOf("tasks")} = 'project' and ${t.projectId} is not null and staff_on_project(${t.projectId})) or (${scopeOf("tasks")} in ('own', 'project') and (${t.createdById} = ${currentMembershipId} or ${t.reviewerId} = ${currentMembershipId} or staff_assigned(${t.id})))`,
    ),
  ],
);

/** A member a task is on (CONTEXT.md). A task can have several, or none: then it is open to anyone. */
export const taskAssignee = pgTable(
  "task_assignee",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "task_assignee_pkey", columns: [t.taskId, t.membershipId] }),
    index("task_assignee_membership_idx").on(t.workspaceId, t.membershipId),
    foreignKey({
      name: "task_assignee_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [task.workspaceId, task.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "task_assignee_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }).onDelete("cascade"),
    inWorkspace("task_assignee_in_workspace", t.workspaceId),
    notForClients("task_assignee_client"),
    forStaff(
      "task_assignee_staff",
      sql`exists (select 1 from "task" t where t."id" = ${t.taskId})`,
    ),
  ],
);

/** The last task number given in each workspace: the row is locked while the next is taken. */
export const taskSequence = pgTable(
  "task_sequence",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    last: integer("last").default(0).notNull(),
  },
  (t) => [inWorkspace("task_sequence_in_workspace", t.workspaceId)],
);
