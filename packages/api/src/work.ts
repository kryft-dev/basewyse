// Companies, projects and the tasks on them (CONTEXT.md: Clients, Work).
//
// Who sees what (docs/adr/0014-roles-and-permissions.md):
// - Client members get nothing here: every procedure is a teamProcedure. Their way in is the
//   portal, through their company (ADR 0003).
// - project.view.all sees every project, project.view.project the ones they are on. On a project,
//   the project role says what they may do: managers run it (with project.manage.project),
//   contributors work on its tasks (with task.manage.project), viewers only look.
//   project.manage.all and task.manage.all reach every project.
// - A task with no project is seen by the member who created it, its assignees, and anyone with
//   task.view.all.
import type { Transaction } from "@basewyse/db";
import {
  CLOSED_TASK_STATUSES,
  PRODUCTION_FORMATS,
  PRODUCTION_STAGES,
  channel,
  clientAsk,
  company,
  clientProgrammeAllows,
  clientProjectAllows,
  membership,
  message,
  production,
  programme,
  project,
  projectHealth,
  projectMember,
  projectRole,
  projectStatus,
  projectType,
  projectUpdate,
  task,
  taskAssignee,
  taskPriority,
  taskStatus,
  user,
} from "@basewyse/db/schema";
import type { Access } from "@basewyse/db/permissions";
import type { ProjectRole } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { ClientRequest } from "./client-request-schemas.ts";
import { loadClientRequests } from "./client-requests.ts";
import { createProjectChannels, readableBy } from "./channels.ts";
import { holds } from "./access.ts";
import { programmeOf } from "./programmes.ts";
import { activeMember, can, requirePermission, teamProcedure } from "./procedures.ts";
import { loadTeamDelivery, teamDeliveryShape } from "./project-delivery.ts";
import type { RealtimeEvent } from "./realtime.ts";

/** A person's name on screen, falling back to their email until they set one. */
export const displayName = (name: string, email: string) => name.trim() || email.split("@")[0];

/**
 * Tells sockets that something changed. The change is already saved by then, so a Valkey outage
 * must not turn it into an error: the client would retry and save it twice. Clients refetch
 * after reconnecting anyway (docs/api.md).
 */
export async function announce(context: Pick<ApiContext, "realtime">, event: RealtimeEvent) {
  try {
    await context.realtime.publish(event);
  } catch (error) {
    console.error("Realtime: could not publish", event.type, error);
  }
}

/**
 * The client members of a company: the people who see its projects, client channels and sent
 * invoices in the portal (ADR 0003). Events about those go to them too.
 */
export async function clientsOf(
  tx: Transaction,
  companyId: string | null,
  programmeId: string | null = null,
) {
  if (!companyId) {
    return [];
  }
  const rows = await tx
    .select({ id: membership.id })
    .from(membership)
    .where(
      and(
        activeMember,
        eq(membership.client, true),
        eq(membership.companyId, companyId),
        clientProgrammeAllows(membership.id, companyId, programmeId),
      ),
    );
  return rows.map((one) => one.id);
}

export async function clientsOfProject(tx: Transaction, projectId: string) {
  const rows = await tx
    .select({ id: membership.id })
    .from(membership)
    .where(
      and(
        activeMember,
        eq(membership.client, true),
        clientProjectAllows(membership.id, membership.companyId, projectId),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * Tells sockets a project changed: everyone who does the work, and the client members of its
 * company, who hear it addressed to them alone (docs/api.md).
 */
async function announceProject(
  context: ApiContext,
  workspaceId: string,
  projectId: string,
  clients: Array<string>,
) {
  await announce(context, { type: "project.changed", workspaceId, projectId });
  if (clients.length > 0) {
    await announce(context, { type: "project.changed", workspaceId, projectId, to: clients });
  }
}

// ---------------------------------------------------------------------------------------------
// Shapes

const TaskStatus = z.enum(taskStatus.enumValues);
const TaskPriority = z.enum(taskPriority.enumValues);
const Notes = z.string().max(20_000);
const ProjectStatus = z.enum(projectStatus.enumValues);
const ProjectRoleSchema = z.enum(projectRole.enumValues);
const ProjectType = z.enum(projectType.enumValues);
const ProjectHealth = z.enum(projectHealth.enumValues);
const ProjectUrl = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .nullable();
const ProjectSettings = z.object({
  type: ProjectType,
  leadId: z.uuid().nullable(),
  startedOn: z.iso.date().nullable(),
  dueOn: z.iso.date().nullable(),
  websiteStagingUrl: ProjectUrl,
  websiteProductionUrl: ProjectUrl,
  mobileBetaUrl: ProjectUrl,
  mobileStoreUrl: ProjectUrl,
  clientTeamVisible: z.boolean(),
});

/** A member as other members see them. `id` is the membership. */
export const Person = z.object({ id: z.uuid(), name: z.string() });

export const Task = z.object({
  id: z.uuid(),
  /** Its number in the workspace, shown as #142. */
  number: z.number().int(),
  title: z.string(),
  status: TaskStatus,
  priority: TaskPriority,
  /** The task this is a subtask of, or null. */
  parentId: z.uuid().nullable(),
  /** The day it is due, `YYYY-MM-DD`. */
  dueOn: z.string().nullable(),
  /** Open and past its due day. */
  overdue: z.boolean(),
  /** Who checks it when it is in review. */
  reviewerId: z.uuid().nullable(),
  /** Shown to the client in the portal. */
  clientVisible: z.boolean(),
  projectId: z.uuid().nullable(),
  /** Empty means the task is open to anyone. */
  assigneeIds: z.array(z.uuid()),
  createdById: z.uuid(),
  createdAt: z.date(),
  completedAt: z.date().nullable(),
});

/** A task with the names a list needs: who made it, who it is on, and its project. */
export const TaskItem = Task.extend({
  createdByName: z.string(),
  assignees: z.array(Person),
  reviewer: Person.nullable(),
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export type TaskItem = z.infer<typeof TaskItem>;

/** A task's page: the task, what it is about, and the records around it. */
const TaskPage = TaskItem.extend({
  notes: z.string(),
  /** The client its project is for, if any. */
  company: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** The task this is a step of. */
  parent: z.object({ id: z.uuid(), number: z.number().int(), title: z.string() }).nullable(),
  /** Its steps, oldest first. */
  subtasks: z.array(TaskItem),
  /** Its project's channels: internal, and the client channel when it is for a company. */
  channels: z.array(z.object({ id: z.uuid(), kind: z.enum(["project", "client"]) })),
  /** The message this task came from, when the caller can still read it. */
  sourceMessage: z.object({ id: z.uuid(), channelId: z.uuid() }).nullable(),
  /** May move the task, including as its reviewer while it is in review. */
  canWork: z.boolean(),
  /** May edit task details without relying on being the reviewer. */
  canEdit: z.boolean(),
});

export const CompanyRef = z.object({ id: z.uuid(), name: z.string() });

const Company = CompanyRef.extend({ projectCount: z.number().int(), createdAt: z.date() });

/** A company as the clients list shows it: how much work is running and when it last moved. */
const ClientRow = Company.extend({
  /** Its projects that are active (not on hold or done). */
  activeProjectCount: z.number().int(),
  /** Open tasks across its projects. */
  openTaskCount: z.number().int(),
  /** The latest change to it, its projects or their tasks. */
  lastActivityAt: z.date(),
});

export const ProjectSummary = z.object({
  id: z.uuid(),
  name: z.string(),
  status: ProjectStatus,
  type: ProjectType,
  company: CompanyRef.nullable(),
  programme: CompanyRef.nullable(),
  openTaskCount: z.number().int(),
  memberCount: z.number().int(),
  /** The caller's project role, or null when they see it through project.view.all. */
  myRole: ProjectRoleSchema.nullable(),
  createdAt: z.date(),
});

const ProjectMember = Person.extend({ role: ProjectRoleSchema });

const ProjectPage = ProjectSummary.extend(ProjectSettings.shape).extend({
  clientRequests: z.array(ClientRequest),
  canCreateClientRequest: z.boolean(),
  ...teamDeliveryShape,
  members: z.array(ProjectMember),
  updates: z.array(
    z.object({
      id: z.uuid(),
      health: ProjectHealth,
      body: z.string(),
      createdAt: z.date(),
      author: Person,
    }),
  ),
  production: z
    .object({
      stage: z.enum(PRODUCTION_STAGES),
      format: z.enum(PRODUCTION_FORMATS),
      dueOn: z.string().nullable(),
    })
    .nullable(),
  /** Open tasks first, newest first; then done ones, most recently done first. */
  tasks: z.array(TaskItem),
  /** May add, assign and complete tasks here. */
  canWork: z.boolean(),
  /** May rename it, change its status and say who is on it. */
  canManage: z.boolean(),
  /** Its channels: internal, and the client channel when it is for a company. */
  channels: z.array(z.object({ id: z.uuid(), kind: z.enum(["project", "client"]) })),
});

// ---------------------------------------------------------------------------------------------
// Reading tasks

/** The caller, as the procedures below need them. */
export interface Caller {
  workspaceId: string;
  /** `companyId` is a client member's company (ADR 0003); null for team members. */
  membership: { id: string; client: boolean; companyId?: string | null };
  /** What they may do: their flags and their roles' permissions. */
  access: Access;
}

/** Not done or won't do: still to be dealt with, backlog included. */
export const taskOpen = notInArray(task.status, CLOSED_TASK_STATUSES);

/** Open, out of the backlog: work someone should be doing now. */
const taskActive = notInArray(task.status, [...CLOSED_TASK_STATUSES, "backlog"]);

/** Open and past its due day, by the database's clock. */
export const taskOverdue = sql<boolean>`coalesce(${task.status} not in ('done', 'wont_do') and ${task.dueOn} < current_date, false)`;

/** Urgent first, then high, normal and low. */
const priorityRank = sql`case ${task.priority} when 'urgent' then 3 when 'high' then 2 when 'normal' then 1 else 0 end`;

/** Loads tasks matching `where`, with their creator, assignees, reviewer and project. */
export async function loadTaskItems(
  tx: Transaction,
  where: SQL | undefined,
  orderBy: Array<SQL> = [desc(task.createdAt)],
): Promise<Array<TaskItem>> {
  const rows = await tx
    .select({
      id: task.id,
      number: task.number,
      title: task.title,
      status: task.status,
      priority: task.priority,
      parentId: task.parentId,
      dueOn: task.dueOn,
      overdue: taskOverdue,
      reviewerId: task.reviewerId,
      clientVisible: task.clientVisible,
      reviewerName: sql<
        string | null
      >`(select coalesce(nullif(trim(u.name), ''), split_part(u.email, '@', 1)) from ${membership} m join ${user} u on u.id = m.user_id where m.id = ${task.reviewerId})`,
      projectId: task.projectId,
      projectName: project.name,
      createdById: task.createdById,
      createdAt: task.createdAt,
      completedAt: task.completedAt,
      creatorName: user.name,
      creatorEmail: user.email,
    })
    .from(task)
    .innerJoin(membership, eq(membership.id, task.createdById))
    .innerJoin(user, eq(user.id, membership.userId))
    .leftJoin(project, eq(project.id, task.projectId))
    .where(where)
    .orderBy(...orderBy);
  if (rows.length === 0) {
    return [];
  }
  const assigned = await tx
    .select({
      taskId: taskAssignee.taskId,
      id: taskAssignee.membershipId,
      name: user.name,
      email: user.email,
    })
    .from(taskAssignee)
    .innerJoin(membership, eq(membership.id, taskAssignee.membershipId))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      inArray(
        taskAssignee.taskId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(taskAssignee.createdAt));
  const byTask = new Map<string, Array<{ id: string; name: string }>>();
  for (const row of assigned) {
    const list = byTask.get(row.taskId) ?? [];
    list.push({ id: row.id, name: displayName(row.name, row.email) });
    byTask.set(row.taskId, list);
  }
  return rows.map(({ creatorName, creatorEmail, projectName, reviewerName, ...row }) => {
    const assignees = byTask.get(row.id) ?? [];
    return {
      ...row,
      reviewer: row.reviewerId ? { id: row.reviewerId, name: reviewerName ?? "" } : null,
      createdByName: displayName(creatorName, creatorEmail),
      assignees,
      assigneeIds: assignees.map((person) => person.id),
      project: row.projectId && projectName ? { id: row.projectId, name: projectName } : null,
    };
  });
}

const isAssignee = (membershipId: string) =>
  sql`exists (select 1 from ${taskAssignee} where ${taskAssignee.taskId} = ${task.id} and ${taskAssignee.membershipId} = ${membershipId})`;

/** The caller's open tasks, backlog included: My work. */
export const openTasksOn = (membershipId: string) => and(taskOpen, isAssignee(membershipId));

/** The caller's open tasks out of the backlog: Needs you in the Inbox. */
export const activeTasksOn = (membershipId: string) => and(taskActive, isAssignee(membershipId));

/** Tasks in review that the caller checks: Needs you in their Inbox. */
export const reviewsFor = (membershipId: string) =>
  and(eq(task.status, "in_review"), eq(task.reviewerId, membershipId));

/** Overdue first, then the most urgent, then soonest due, then newest: how the Inbox orders tasks. */
export const inboxOrder = [
  desc(taskOverdue),
  desc(priorityRank),
  sql`${task.dueOn} asc nulls last`,
  desc(task.createdAt),
];

/** Tasks the caller started that wait on someone else: open, on others, and not on the caller. */
export function waitingOnOthers(tx: Transaction, membershipId: string) {
  return and(
    eq(task.createdById, membershipId),
    taskActive,
    exists(
      tx
        .select({ one: sql`1` })
        .from(taskAssignee)
        .where(and(eq(taskAssignee.taskId, task.id), ne(taskAssignee.membershipId, membershipId))),
    ),
    notExists(
      tx
        .select({ one: sql`1` })
        .from(taskAssignee)
        .where(and(eq(taskAssignee.taskId, task.id), eq(taskAssignee.membershipId, membershipId))),
    ),
  );
}

// ---------------------------------------------------------------------------------------------
// Access

interface ProjectAccess {
  row: typeof project.$inferSelect;
  /** The caller's project role, or null if they are not on it (they see it with project.view.all). */
  role: ProjectRole | null;
  canWork: boolean;
  canManage: boolean;
}

export function mayWorkProject(caller: Caller, role: ProjectRole | null): boolean {
  return (
    can(caller, "task.manage.all") ||
    ((role === "manager" || role === "contributor") && can(caller, "task.manage.project"))
  );
}

/** What the caller may do on a project. NOT_FOUND when it is not theirs to see. */
export async function projectAccess(
  tx: Transaction,
  caller: Caller,
  projectId: string,
): Promise<ProjectAccess> {
  const [row] = await tx.select().from(project).where(eq(project.id, projectId));
  const [mine] = row
    ? await tx
        .select({ role: projectMember.role })
        .from(projectMember)
        .where(
          and(
            eq(projectMember.projectId, projectId),
            eq(projectMember.membershipId, caller.membership.id),
          ),
        )
    : [];
  const seesAll = can(caller, "project.view.all");
  if (!row || (!seesAll && !(mine && can(caller, "project.view.project")))) {
    throw new ORPCError("NOT_FOUND", { message: "No such project in this workspace." });
  }
  const role = mine?.role ?? null;
  return {
    row,
    role,
    canWork: mayWorkProject(caller, role),
    canManage:
      can(caller, "project.manage.all") ||
      (role === "manager" && can(caller, "project.manage.project")),
  };
}

/** Loads one task and checks the caller may work on it. NOT_FOUND when they may not see it. */
async function taskForWork(tx: Transaction, caller: Caller, taskId: string, lock = false) {
  const query = tx.select().from(task).where(eq(task.id, taskId));
  const [row] = await (lock ? query.for("update") : query);
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such task in this workspace." });
  }
  const assignees = await tx
    .select({ id: taskAssignee.membershipId })
    .from(taskAssignee)
    .where(eq(taskAssignee.taskId, taskId));
  const manageOwn = can(caller, "task.manage.own");
  const assigned = manageOwn && assignees.some((one) => one.id === caller.membership.id);
  const reviewing =
    manageOwn && row.reviewerId === caller.membership.id && row.status === "in_review";
  const onIt = assigned || reviewing;
  if (row.projectId) {
    const access = await projectAccess(tx, caller, row.projectId).catch((error: unknown) => {
      if (!(error instanceof ORPCError) || error.code !== "NOT_FOUND") {
        throw error;
      }
      // A task on a project the caller cannot see, but which is on them, is still theirs.
      if (onIt) {
        return null;
      }
      throw new ORPCError("NOT_FOUND", { message: "No such task in this workspace." });
    });
    if (!onIt && !access?.canWork) {
      throw new ORPCError(access ? "FORBIDDEN" : "NOT_FOUND", {
        message: access
          ? "Viewers can look at a project's tasks but not change them."
          : "No such task in this workspace.",
      });
    }
    return { row, assignees, access, canEdit: assigned || Boolean(access?.canWork) };
  }
  const canEdit =
    assigned ||
    (manageOwn && row.createdById === caller.membership.id) ||
    can(caller, "task.manage.all");
  if (!canEdit && !reviewing) {
    throw new ORPCError("NOT_FOUND", { message: "No such task in this workspace." });
  }
  return { row, assignees, access: null, canEdit };
}

async function taskForEdit(tx: Transaction, caller: Caller, taskId: string, lock = false) {
  const access = await taskForWork(tx, caller, taskId, lock);
  if (!access.canEdit) {
    throw new ORPCError("FORBIDDEN", { message: "Only people who work on the task can edit it." });
  }
  return access;
}

const activeTeamMember = and(activeMember, eq(membership.client, false));

/** Project tasks go to people on the project and anyone who can see every project. */
function eligibleForTaskProject(tx: Transaction, projectId: string | null) {
  return projectId
    ? or(
        holds(membership.id, "project.view.all"),
        exists(
          tx
            .select({ one: sql`1` })
            .from(projectMember)
            .where(
              and(
                eq(projectMember.projectId, projectId),
                eq(projectMember.membershipId, membership.id),
              ),
            ),
        ),
      )
    : undefined;
}

/** Checks the same membership rules shown in the picker. Returns ids without duplicates. */
async function checkAssignees(
  tx: Transaction,
  ids: ReadonlyArray<string>,
  projectId: string | null,
): Promise<Array<string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    return unique;
  }
  // Row-level security limits this to memberships in the caller's own workspace.
  const found = await tx
    .select({
      id: membership.id,
      eligible: eligibleForTaskProject(tx, projectId) ?? sql<boolean>`true`,
    })
    .from(membership)
    .where(and(activeTeamMember, inArray(membership.id, unique)));
  if (found.length !== unique.length) {
    throw new ORPCError("BAD_REQUEST", {
      message: "A task can go only on members of this workspace who are not clients.",
    });
  }
  if (found.some((one) => !one.eligible)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Add them to the project first: a project's tasks go only on people on it.",
    });
  }
  return unique;
}

/** Puts a task on `ids` too, keeping whoever it is already on. */
async function addAssignees(
  tx: Transaction,
  workspaceId: string,
  taskId: string,
  ids: ReadonlyArray<string>,
) {
  if (ids.length > 0) {
    await tx
      .insert(taskAssignee)
      .values(ids.map((membershipId) => ({ workspaceId, taskId, membershipId })))
      .onConflictDoNothing();
  }
}

/** Takes everyone but `ids` off a task. */
async function keepOnlyAssignees(tx: Transaction, taskId: string, ids: ReadonlyArray<string>) {
  await tx
    .delete(taskAssignee)
    .where(
      and(
        eq(taskAssignee.taskId, taskId),
        ids.length > 0 ? notInArray(taskAssignee.membershipId, [...ids]) : undefined,
      ),
    );
}

/** Puts a task on exactly `ids`. */
async function setAssignees(
  tx: Transaction,
  workspaceId: string,
  taskId: string,
  ids: ReadonlyArray<string>,
) {
  await addAssignees(tx, workspaceId, taskId, ids);
  await keepOnlyAssignees(tx, taskId, ids);
}

async function oneTaskItem(tx: Transaction, taskId: string) {
  const [item] = await loadTaskItems(tx, eq(task.id, taskId));
  return item;
}

/** Inserts a task and its assignees after the calling procedure has checked access. */
export async function insertTask(
  tx: Transaction,
  caller: Caller,
  input: Pick<
    typeof task.$inferInsert,
    "title" | "projectId" | "notes" | "priority" | "parentId" | "dueOn" | "reviewerId"
  >,
  assigneeIds: ReadonlyArray<string>,
) {
  const [row] = await tx
    .insert(task)
    .values({ ...input, workspaceId: caller.workspaceId, createdById: caller.membership.id })
    .returning({ id: task.id });
  await setAssignees(tx, caller.workspaceId, row.id, assigneeIds);
  return row.id;
}

export async function projectSummaries(tx: Transaction, caller: Caller, where?: SQL) {
  const openTasks = tx
    .select({ projectId: task.projectId, open: count().as("open") })
    .from(task)
    .where(taskOpen)
    .groupBy(task.projectId)
    .as("open_tasks");
  const members = tx
    .select({ projectId: projectMember.projectId, members: count().as("members") })
    .from(projectMember)
    .groupBy(projectMember.projectId)
    .as("members");
  const rows = await tx
    .select({
      id: project.id,
      name: project.name,
      status: project.status,
      type: project.type,
      createdAt: project.createdAt,
      companyId: company.id,
      companyName: company.name,
      programme: { id: programme.id, name: programme.name },
      openTaskCount: sql<number>`coalesce(${openTasks.open}, 0)::int`,
      memberCount: sql<number>`coalesce(${members.members}, 0)::int`,
      myRole: projectMember.role,
    })
    .from(project)
    .leftJoin(company, eq(company.id, project.companyId))
    .leftJoin(programme, eq(programme.id, project.programmeId))
    .leftJoin(openTasks, eq(openTasks.projectId, project.id))
    .leftJoin(members, eq(members.projectId, project.id))
    .leftJoin(
      projectMember,
      and(
        eq(projectMember.projectId, project.id),
        eq(projectMember.membershipId, caller.membership.id),
      ),
    )
    // project.view.all sees every project; project.view.project the ones they are on (the join).
    .where(and(can(caller, "project.view.all") ? undefined : isNotNull(projectMember.role), where))
    // Running projects first, then on hold, then done; by name within each.
    .orderBy(asc(project.status), asc(sql`lower(${project.name})`));
  return rows.map(({ companyId, companyName, ...row }) => ({
    ...row,
    company: companyId && companyName ? { id: companyId, name: companyName } : null,
  }));
}

// ---------------------------------------------------------------------------------------------
// Procedures

export const Name = z.string().trim().min(1).max(120);

export const member = {
  /** The workspace's team members, to put on projects and tasks. Clients are left out. */
  list: teamProcedure
    .route({ method: "GET", path: "/members", summary: "List the team members" })
    .output(z.array(Person.extend({ owner: z.boolean() })))
    .handler(async ({ context }) => {
      const rows = await context.inWorkspace((tx) =>
        tx
          .select({
            id: membership.id,
            owner: membership.owner,
            name: user.name,
            email: user.email,
          })
          .from(membership)
          .innerJoin(user, eq(user.id, membership.userId))
          .where(and(activeMember, eq(membership.client, false)))
          .orderBy(asc(membership.createdAt)),
      );
      return rows.map((row) => ({
        id: row.id,
        owner: row.owner,
        name: displayName(row.name, row.email),
      }));
    }),
};

export const companyProcedures = {
  /** Every company in the workspace, by name. */
  list: teamProcedure
    .route({ method: "GET", path: "/companies", summary: "List companies" })
    .output(z.array(ClientRow))
    .handler(({ context }) => {
      requirePermission(context, "company.view.all");
      return context.inWorkspace((tx) => {
        const projects = tx
          .select({
            companyId: project.companyId,
            projects: count().as("projects"),
            active: sql<number>`count(*) filter (where ${project.status} = 'active')`.as("active"),
            changed: sql<Date>`max(${project.updatedAt})`.as("project_changed"),
          })
          .from(project)
          .groupBy(project.companyId)
          .as("projects");
        const tasks = tx
          .select({
            companyId: project.companyId,
            open: sql<number>`count(*) filter (where ${task.status} not in ('done', 'wont_do'))`.as(
              "open",
            ),
            changed: sql<Date>`max(${task.updatedAt})`.as("task_changed"),
          })
          .from(task)
          .innerJoin(project, eq(project.id, task.projectId))
          .groupBy(project.companyId)
          .as("tasks");
        return tx
          .select({
            id: company.id,
            name: company.name,
            createdAt: company.createdAt,
            projectCount: sql<number>`coalesce(${projects.projects}, 0)::int`,
            activeProjectCount: sql<number>`coalesce(${projects.active}, 0)::int`,
            openTaskCount: sql<number>`coalesce(${tasks.open}, 0)::int`,
            lastActivityAt:
              sql<Date>`greatest(${company.updatedAt}, ${projects.changed}, ${tasks.changed})`.mapWith(
                (value: string | Date) => new Date(value),
              ),
          })
          .from(company)
          .leftJoin(projects, eq(projects.companyId, company.id))
          .leftJoin(tasks, eq(tasks.companyId, company.id))
          .orderBy(asc(sql`lower(${company.name})`));
      });
    }),

  /** Adds a company. Needs company.manage.all. */
  create: teamProcedure
    .route({ method: "POST", path: "/companies", summary: "Add a company" })
    .input(z.object({ name: Name }))
    .output(Company)
    .handler(async ({ input, context }) => {
      requirePermission(context, "company.manage.all");
      const [created] = await context.inWorkspace((tx) =>
        tx
          .insert(company)
          .values({
            workspaceId: context.workspaceId,
            name: input.name,
            createdById: context.membership.id,
          })
          .returning({ id: company.id, name: company.name, createdAt: company.createdAt }),
      );
      await announce(context, {
        type: "company.changed",
        workspaceId: context.workspaceId,
        companyId: created.id,
      });
      return { ...created, projectCount: 0 };
    }),
};

export const projectProcedures = {
  /** The projects the caller can see: every one with project.view.all, else the ones they are on. */
  list: teamProcedure
    .route({ method: "GET", path: "/projects", summary: "List projects" })
    .output(z.array(ProjectSummary))
    .handler(({ context }) => {
      requirePermission(context, "project.view.project");
      return context.inWorkspace((tx) => projectSummaries(tx, context));
    }),

  /** One project: who is on it and its tasks. */
  get: teamProcedure
    .route({ method: "GET", path: "/projects/{id}", summary: "A project and its tasks" })
    .input(z.object({ id: z.uuid() }))
    .output(ProjectPage)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const access = await projectAccess(tx, context, input.id);
        const [summary] = await projectSummaries(tx, context, eq(project.id, input.id));
        const members = await tx
          .select({
            id: projectMember.membershipId,
            role: projectMember.role,
            name: user.name,
            email: user.email,
            removedAt: membership.removedAt,
          })
          .from(projectMember)
          .innerJoin(membership, eq(membership.id, projectMember.membershipId))
          .innerJoin(user, eq(user.id, membership.userId))
          .where(eq(projectMember.projectId, input.id))
          .orderBy(asc(projectMember.createdAt));
        const tasks = await loadTaskItems(tx, eq(task.projectId, input.id), [
          sql`(${task.status} in ('done', 'wont_do'))`,
          desc(sql`coalesce(${task.completedAt}, ${task.createdAt})`),
        ]);
        const channels = await tx
          .select({ id: channel.id, kind: channel.kind })
          .from(channel)
          .where(eq(channel.projectId, input.id))
          .orderBy(asc(channel.kind));
        const updates = await tx
          .select({
            id: projectUpdate.id,
            health: projectUpdate.health,
            body: projectUpdate.body,
            createdAt: projectUpdate.createdAt,
            authorId: membership.id,
            authorName: user.name,
            authorEmail: user.email,
          })
          .from(projectUpdate)
          .innerJoin(membership, eq(membership.id, projectUpdate.authorId))
          .innerJoin(user, eq(user.id, membership.userId))
          .where(eq(projectUpdate.projectId, input.id))
          .orderBy(desc(projectUpdate.createdAt), desc(projectUpdate.id));
        const [video] =
          can(context, "production.view.all") ||
          (access.role && can(context, "production.view.project"))
            ? await tx
                .select({
                  stage: production.stage,
                  format: production.format,
                  dueOn: production.dueOn,
                })
                .from(production)
                .where(eq(production.projectId, input.id))
            : [];
        const settings = access.row;
        return {
          ...summary,
          leadId: members.some((one) => one.id === settings.leadId && !one.removedAt)
            ? settings.leadId
            : null,
          startedOn: settings.startedOn,
          dueOn: settings.dueOn,
          websiteStagingUrl: settings.websiteStagingUrl,
          websiteProductionUrl: settings.websiteProductionUrl,
          mobileBetaUrl: settings.mobileBetaUrl,
          mobileStoreUrl: settings.mobileStoreUrl,
          clientTeamVisible: settings.clientTeamVisible,
          production: video ?? null,
          updates: updates.map(({ authorId, authorName, authorEmail, ...update }) => ({
            ...update,
            author: { id: authorId, name: displayName(authorName, authorEmail) },
          })),
          channels: channels.flatMap((one) =>
            one.kind === "project" || one.kind === "client" ? [{ id: one.id, kind: one.kind }] : [],
          ),
          members: members.map((one) => ({
            id: one.id,
            role: one.role,
            name: displayName(one.name, one.email),
          })),
          tasks,
          clientRequests: await loadClientRequests(tx, context, { projectId: input.id }),
          canCreateClientRequest: Boolean(access.row.companyId) && access.canManage,
          canWork: access.canWork,
          canManage: access.canManage,
          ...(await loadTeamDelivery(tx, context, access)),
        };
      }),
    ),

  /** Starts a project, for a company or internal. Needs project.create; the caller manages it. */
  create: teamProcedure
    .route({ method: "POST", path: "/projects", summary: "Start a project" })
    .input(
      z.object({
        name: Name,
        companyId: z.uuid().nullable().optional(),
        programmeId: z.uuid().nullable().optional(),
        type: ProjectType.optional(),
      }),
    )
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "project.create");
      // As the server's own work once the permission is checked, as production.create does: a
      // member who sees only the projects they are on could not otherwise read back the new row
      // before they are on it.
      const created = await context.database.withWorkspace(
        context.workspaceId,
        async (tx) => {
          if (input.companyId) {
            const [found] = await tx
              .select({ id: company.id })
              .from(company)
              .where(eq(company.id, input.companyId));
            if (!found) {
              throw new ORPCError("BAD_REQUEST", { message: "No such company in this workspace." });
            }
          }
          await programmeOf(tx, input.companyId ?? null, null, input.programmeId ?? null);
          const [row] = await tx
            .insert(project)
            .values({
              workspaceId: context.workspaceId,
              companyId: input.companyId ?? null,
              programmeId: input.programmeId ?? null,
              name: input.name,
              type: input.type,
              leadId: context.membership.id,
              createdById: context.membership.id,
            })
            .returning({ id: project.id });
          await tx.insert(projectMember).values({
            workspaceId: context.workspaceId,
            projectId: row.id,
            membershipId: context.membership.id,
            role: "manager",
          });
          await createProjectChannels(tx, context, {
            id: row.id,
            companyId: input.companyId ?? null,
          });
          return {
            id: row.id,
            clients: await clientsOf(tx, input.companyId ?? null, input.programmeId ?? null),
          };
        },
        { membershipId: context.membership.id },
      );
      await announceProject(context, context.workspaceId, created.id, created.clients);
      return { id: created.id };
    }),

  /** Changes project settings. Its managers, or project.manage.all. */
  update: teamProcedure
    .route({ method: "POST", path: "/projects/{id}", summary: "Change a project" })
    .input(
      ProjectSettings.partial().extend({
        id: z.uuid(),
        name: Name.optional(),
        status: ProjectStatus.optional(),
        programmeId: z.uuid().nullable().optional(),
      }),
    )
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      const { clients, changedScope } = await context.inWorkspace(async (tx) => {
        const access = await projectAccess(tx, context, input.id);
        if (!access.canManage) {
          throw new ORPCError("FORBIDDEN", { message: "Only the project's managers can do that." });
        }
        const { id, programmeId: requestedProgrammeId, ...changes } = input;
        const [row] = await tx.select().from(project).where(eq(project.id, id)).for("update");
        const programmeId =
          requestedProgrammeId === undefined
            ? row.programmeId
            : (requestedProgrammeId?.toLowerCase() ?? null);
        const moving = programmeId !== row.programmeId;
        if (moving) {
          // Moving a project changes which clients can see the work already attached to it.
          requirePermission(context, "company.manage.all");
          await programmeOf(tx, row.companyId, null, programmeId);
        }
        if (changes.leadId) {
          const [lead] = await tx
            .select({ id: membership.id })
            .from(projectMember)
            .innerJoin(membership, eq(membership.id, projectMember.membershipId))
            .where(
              and(
                eq(projectMember.projectId, id),
                eq(membership.id, changes.leadId),
                eq(membership.client, false),
                activeMember,
              ),
            );
          if (!lead) {
            throw new ORPCError("BAD_REQUEST", { message: "The lead must be on the project." });
          }
        }
        const startedOn = changes.startedOn === undefined ? row.startedOn : changes.startedOn;
        const dueOn = changes.dueOn === undefined ? row.dueOn : changes.dueOn;
        if (startedOn && dueOn && dueOn < startedOn) {
          throw new ORPCError("BAD_REQUEST", {
            message: "The due date must be on or after the start date.",
          });
        }
        if (moving || Object.values(changes).some((value) => value !== undefined)) {
          await tx
            .update(project)
            .set({ ...changes, programmeId })
            .where(eq(project.id, id));
        }
        const clients = await clientsOf(tx, row.companyId, programmeId);
        const previous = moving ? await clientsOf(tx, row.companyId, row.programmeId) : clients;
        const after = new Set(clients);
        const before = new Set(previous);
        const changedScope = [
          ...previous.filter((id) => !after.has(id)),
          ...clients.filter((id) => !before.has(id)),
        ];
        return { clients, changedScope };
      });
      if (changedScope.length > 0) {
        await announce(context, {
          type: "access.changed",
          workspaceId: context.workspaceId,
          membershipIds: changedScope,
        });
      }
      await announceProject(context, context.workspaceId, input.id, clients);
      return { id: input.id };
    }),

  /** Records a dated health update for the project team. */
  addUpdate: teamProcedure
    .route({ method: "POST", path: "/projects/{id}/updates", summary: "Post a project update" })
    .input(z.object({ id: z.uuid(), health: ProjectHealth, body: Notes.trim().min(1) }))
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      const row = await context.inWorkspace(async (tx) => {
        const access = await projectAccess(tx, context, input.id);
        if (!access.canManage) {
          throw new ORPCError("FORBIDDEN", { message: "Only the project's managers can do that." });
        }
        const [update] = await tx
          .insert(projectUpdate)
          .values({
            workspaceId: context.workspaceId,
            projectId: input.id,
            authorId: context.membership.id,
            health: input.health,
            body: input.body,
          })
          .returning({ id: projectUpdate.id });
        return update;
      });
      await announceProject(context, context.workspaceId, input.id, []);
      return row;
    }),

  /** Puts a member on a project with a project role, or changes their role. Never a client (ADR 0003). */
  addMember: teamProcedure
    .route({ method: "POST", path: "/projects/{projectId}/members", summary: "Put someone on" })
    .input(
      z.object({
        projectId: z.uuid(),
        membershipId: z.uuid(),
        role: ProjectRoleSchema.default("contributor"),
      }),
    )
    .output(z.object({ projectId: z.uuid(), membershipId: z.uuid(), role: ProjectRoleSchema }))
    .handler(async ({ input, context }) => {
      const clients = await context.inWorkspace(async (tx) => {
        const access = await projectAccess(tx, context, input.projectId);
        if (!access.canManage) {
          throw new ORPCError("FORBIDDEN", { message: "Only the project's managers can do that." });
        }
        const [who] = await tx
          .select({ client: membership.client })
          .from(membership)
          .where(and(activeMember, eq(membership.id, input.membershipId)));
        if (!who || who.client) {
          throw new ORPCError("BAD_REQUEST", {
            message:
              "Only members who are not clients go on a project. Clients see it through their company.",
          });
        }
        const [row] = await tx
          .select()
          .from(project)
          .where(eq(project.id, input.projectId))
          .for("update");
        await tx
          .insert(projectMember)
          .values({
            workspaceId: context.workspaceId,
            projectId: input.projectId,
            membershipId: input.membershipId,
            role: input.role,
          })
          .onConflictDoUpdate({
            target: [projectMember.projectId, projectMember.membershipId],
            set: { role: input.role },
          });
        return row.clientTeamVisible ? clientsOf(tx, row.companyId, row.programmeId) : [];
      });
      await announceProject(context, context.workspaceId, input.projectId, clients);
      return input;
    }),

  /** Takes a member off a project. Their tasks there stay on them. */
  removeMember: teamProcedure
    .route({
      method: "DELETE",
      path: "/projects/{projectId}/members/{membershipId}",
      summary: "Take someone off",
    })
    .input(z.object({ projectId: z.uuid(), membershipId: z.uuid() }))
    .output(z.object({ projectId: z.uuid(), membershipId: z.uuid() }))
    .handler(async ({ input, context }) => {
      const clients = await context.inWorkspace(async (tx) => {
        const access = await projectAccess(tx, context, input.projectId);
        if (!access.canManage) {
          throw new ORPCError("FORBIDDEN", { message: "Only the project's managers can do that." });
        }
        const [row] = await tx
          .select()
          .from(project)
          .where(eq(project.id, input.projectId))
          .for("update");
        if (row.leadId === input.membershipId.toLowerCase()) {
          await tx.update(project).set({ leadId: null }).where(eq(project.id, input.projectId));
        }
        await tx
          .delete(projectMember)
          .where(
            and(
              eq(projectMember.projectId, input.projectId),
              eq(projectMember.membershipId, input.membershipId),
            ),
          );
        return row.clientTeamVisible ? clientsOf(tx, row.companyId, row.programmeId) : [];
      });
      await announceProject(context, context.workspaceId, input.projectId, clients);
      return input;
    }),
};

/** Tells sockets a task changed, and its project too, so project lists update their counts. */
export async function announceTask(context: ApiContext & Caller, taskId: string) {
  await announce(context, { type: "task.changed", workspaceId: context.workspaceId, taskId });
}

export const taskProcedures = {
  /** Who the caller may put on a task, or name as its reviewer. */
  eligiblePeople: teamProcedure
    .route({ method: "GET", path: "/tasks/eligible-people", summary: "List eligible task people" })
    .input(
      z
        .object({ taskId: z.uuid().optional(), projectId: z.uuid().optional() })
        .refine(({ taskId, projectId }) => !(taskId && projectId), {
          message: "Choose a task or a project.",
        }),
    )
    .output(z.object({ assignees: z.array(Person), reviewers: z.array(Person) }))
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        let projectId = input.projectId ?? null;
        if (input.taskId) {
          const { row } = await taskForEdit(tx, context, input.taskId);
          projectId = row.projectId;
        } else {
          requirePermission(context, "task.manage.own");
          if (projectId && !(await projectAccess(tx, context, projectId)).canWork) {
            throw new ORPCError("FORBIDDEN", {
              message: "Viewers can look at a project's tasks but not add them.",
            });
          }
        }
        const rows = await tx
          .select({ id: membership.id, name: user.name, email: user.email })
          .from(membership)
          .innerJoin(user, eq(user.id, membership.userId))
          .where(and(activeTeamMember, eligibleForTaskProject(tx, projectId)));
        const reviewers = rows
          .map(({ id, name, email }) => ({ id, name: displayName(name, email) }))
          .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        return {
          assignees: can(context, "task.assign")
            ? reviewers
            : reviewers.filter((one) => one.id === context.membership.id),
          reviewers,
        };
      }),
    ),

  /**
   * One task with everything its page shows: notes, its project and client, its parent or
   * subtasks, the project's channels, and whether the caller may change it.
   */
  get: teamProcedure
    .route({ method: "GET", path: "/tasks/{id}", summary: "A task and its context" })
    .input(z.object({ id: z.uuid() }))
    .output(TaskPage)
    .handler(({ input, context }) => {
      requirePermission(context, "task.view.own");
      return context.inWorkspace(async (tx) => {
        const item = await oneTaskItem(tx, input.id);
        if (!item) {
          throw new ORPCError("NOT_FOUND", { message: "No such task in this workspace." });
        }
        const [extra] = await tx
          .select({ notes: task.notes, companyId: company.id, companyName: company.name })
          .from(task)
          .leftJoin(project, eq(project.id, task.projectId))
          .leftJoin(company, eq(company.id, project.companyId))
          .where(eq(task.id, input.id));
        const [parent] = item.parentId
          ? await tx
              .select({ id: task.id, number: task.number, title: task.title })
              .from(task)
              .where(eq(task.id, item.parentId))
          : [];
        const [sourceMessage] = await tx
          .select({ id: message.id, channelId: channel.id })
          .from(clientAsk)
          .innerJoin(message, eq(message.id, clientAsk.messageId))
          .innerJoin(channel, eq(channel.id, message.channelId))
          .where(
            and(eq(clientAsk.taskId, input.id), isNull(message.deletedAt), readableBy(context)),
          );
        const subtasks = await loadTaskItems(tx, eq(task.parentId, input.id), [
          asc(task.createdAt),
        ]);
        const channels = item.projectId
          ? await tx
              .select({ id: channel.id, kind: channel.kind })
              .from(channel)
              .where(and(eq(channel.projectId, item.projectId), readableBy(context)))
              .orderBy(asc(channel.kind))
          : [];
        const workAccess = await taskForWork(tx, context, input.id).catch(() => null);
        return {
          ...item,
          notes: extra?.notes ?? "",
          company:
            extra?.companyId && extra.companyName
              ? { id: extra.companyId, name: extra.companyName }
              : null,
          parent: parent ?? null,
          sourceMessage: sourceMessage ?? null,
          subtasks,
          channels: channels.flatMap((one) =>
            one.kind === "project" || one.kind === "client" ? [{ id: one.id, kind: one.kind }] : [],
          ),
          canWork: workAccess !== null,
          canEdit: workAccess?.canEdit ?? false,
        };
      });
    }),

  /**
   * Creates a task, on a project or not. It goes on the caller unless `assigneeIds` says
   * otherwise; an empty list leaves it open to anyone.
   */
  create: teamProcedure
    .route({ method: "POST", path: "/tasks", summary: "Create a task" })
    .input(
      z.object({
        title: z.string().trim().min(1).max(500),
        projectId: z.uuid().optional(),
        assigneeIds: z.array(z.uuid()).max(20).optional(),
        dueOn: z.iso.date().nullable().optional(),
        /** Who checks it when it goes in review. */
        reviewerId: z.uuid().nullable().optional(),
        priority: TaskPriority.optional(),
        notes: Notes.optional(),
        /** Makes it a subtask of this task. It goes on the parent's project. */
        parentId: z.uuid().optional(),
      }),
    )
    .output(TaskItem)
    .handler(async ({ input: asked, context }) => {
      requirePermission(context, "task.manage.own");
      let input = asked;
      if (input.assigneeIds?.some((id) => id !== context.membership.id)) {
        requirePermission(context, "task.assign", "You need task.assign to put tasks on others.");
      }
      const created = await context.inWorkspace(async (tx) => {
        if (input.parentId) {
          // A subtask is a step of a task the caller may work on, on that task's project.
          const { row: parent } = await taskForEdit(tx, context, input.parentId);
          if (parent.parentId) {
            throw new ORPCError("BAD_REQUEST", { message: "A subtask cannot have subtasks." });
          }
          if (input.projectId && input.projectId !== parent.projectId) {
            throw new ORPCError("BAD_REQUEST", {
              message: "A subtask goes on its parent task's project.",
            });
          }
          input = { ...input, projectId: parent.projectId ?? undefined };
        }
        if (input.projectId) {
          const access = await projectAccess(tx, context, input.projectId);
          if (!access.canWork) {
            throw new ORPCError("FORBIDDEN", {
              message: "Viewers can look at a project's tasks but not add them.",
            });
          }
        }
        const assigneeIds = await checkAssignees(
          tx,
          input.assigneeIds ?? [context.membership.id],
          input.projectId ?? null,
        );
        if (input.reviewerId) {
          await checkAssignees(tx, [input.reviewerId], input.projectId ?? null);
        }
        const { assigneeIds: _assignees, ...taskFields } = input;
        const taskId = await insertTask(tx, context, taskFields, assigneeIds);
        return oneTaskItem(tx, taskId);
      });
      await announceTask(context, created.id);
      return created;
    }),

  /**
   * Changes a task's title, notes, priority, due day or reviewer. Whoever may work it may change these; the
   * reviewer must be able to see the task's project, as an assignee must. `clientVisible` shows
   * it in the portal to its project's company (task.client_visible).
   */
  update: teamProcedure
    .route({ method: "POST", path: "/tasks/{id}", summary: "Change a task" })
    .input(
      z.object({
        id: z.uuid(),
        title: z.string().trim().min(1).max(500).optional(),
        dueOn: z.iso.date().nullable().optional(),
        reviewerId: z.uuid().nullable().optional(),
        clientVisible: z.boolean().optional(),
        priority: TaskPriority.optional(),
        notes: Notes.optional(),
      }),
    )
    .output(TaskItem)
    .handler(async ({ input, context }) => {
      const { id, ...changes } = input;
      if (changes.clientVisible !== undefined) {
        requirePermission(context, "task.client_visible");
      }
      const changed = await context.inWorkspace(async (tx) => {
        const { row, access } = await taskForEdit(tx, context, id, true);
        if (changes.reviewerId === null && row.status === "in_review") {
          throw new ORPCError("BAD_REQUEST", {
            message: "Move the task out of review before removing its reviewer.",
          });
        }
        if (changes.clientVisible && !access?.row.companyId) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Only a task on a client's project can be shown in the portal.",
          });
        }
        if (changes.reviewerId) {
          await checkAssignees(tx, [changes.reviewerId], row.projectId);
        }
        await tx
          .update(task)
          .set({ ...changes, updatedAt: new Date() })
          .where(eq(task.id, id));
        return oneTaskItem(tx, id);
      });
      await announceTask(context, id);
      return changed;
    }),

  /**
   * Moves a task along: to do, doing, in review (to its reviewer's Inbox; it needs one), or done.
   * Its reviewer may move a task in review on, or back.
   */
  setStatus: teamProcedure
    .route({ method: "POST", path: "/tasks/{id}/status", summary: "Move a task along" })
    .input(z.object({ id: z.uuid(), status: TaskStatus }))
    .output(TaskItem)
    .handler(async ({ input, context }) => {
      const moved = await context.inWorkspace(async (tx) => {
        const { row, canEdit } = await taskForWork(tx, context, input.id, true);
        if (!canEdit && input.status !== "doing" && input.status !== "done") {
          throw new ORPCError("FORBIDDEN", {
            message: "A reviewer can send the task back to Doing or mark it Done.",
          });
        }
        if (input.status === "in_review" && !row.reviewerId) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Say who reviews it first: a task in review waits in its reviewer's Inbox.",
          });
        }
        await tx
          .update(task)
          .set({
            status: input.status,
            completedAt: (CLOSED_TASK_STATUSES as ReadonlyArray<string>).includes(input.status)
              ? (row.completedAt ?? new Date())
              : null,
          })
          .where(eq(task.id, input.id));
        // The reviewer may stop seeing it once it leaves review, so it is read as it was moved.
        return oneTaskItem(tx, input.id);
      });
      await announceTask(context, input.id);
      return moved;
    }),

  /** Marks a task done. */
  complete: teamProcedure
    .route({ method: "POST", path: "/tasks/{id}/complete", summary: "Complete a task" })
    .input(z.object({ id: z.uuid() }))
    .output(TaskItem)
    .handler(async ({ input, context }) => {
      const done = await context.inWorkspace(async (tx) => {
        const { row } = await taskForWork(tx, context, input.id, true);
        await tx
          .update(task)
          .set({ status: "done", completedAt: row.completedAt ?? new Date() })
          .where(eq(task.id, input.id));
        return oneTaskItem(tx, input.id);
      });
      await announceTask(context, done.id);
      return done;
    }),

  /** Says who a task is on, replacing whoever it was on. An empty list makes it open to anyone. */
  setAssignees: teamProcedure
    .route({ method: "POST", path: "/tasks/{id}/assignees", summary: "Say who a task is on" })
    .input(z.object({ id: z.uuid(), assigneeIds: z.array(z.uuid()).max(20) }))
    .output(TaskItem)
    .handler(async ({ input, context }) => {
      if (input.assigneeIds.some((id) => id !== context.membership.id)) {
        requirePermission(context, "task.assign", "You need task.assign to put tasks on others.");
      }
      const changed = await context.inWorkspace(async (tx) => {
        const { row } = await taskForEdit(tx, context, input.id, true);
        const ids = await checkAssignees(tx, input.assigneeIds, row.projectId);
        await tx.update(task).set({ updatedAt: new Date() }).where(eq(task.id, row.id));
        // New people go on before the others come off, and the task is read in between: staff
        // who hand away a task with no project that they did not make stop seeing it once they
        // are off it (row-level security, docs/database-roles.md), but they did just change it.
        await addAssignees(tx, context.workspaceId, row.id, ids);
        const between = await oneTaskItem(tx, row.id);
        await keepOnlyAssignees(tx, row.id, ids);
        const after = await oneTaskItem(tx, row.id);
        if (after) {
          return after;
        }
        const assignees = between.assignees.filter((one) => ids.includes(one.id));
        return { ...between, assignees, assigneeIds: assignees.map((one) => one.id) };
      });
      await announceTask(context, changed.id);
      return changed;
    }),

  /** Takes an open-to-anyone task onto the caller (CONTEXT.md: Claim). */
  claim: teamProcedure
    .route({ method: "POST", path: "/tasks/{id}/claim", summary: "Claim a task" })
    .input(z.object({ id: z.uuid() }))
    .output(TaskItem)
    .handler(async ({ input, context }) => {
      requirePermission(context, "task.manage.own");
      const claimed = await context.inWorkspace(async (tx) => {
        const { row, assignees } = await taskForEdit(tx, context, input.id, true);
        if (assignees.length > 0) {
          throw new ORPCError("CONFLICT", { message: "Someone already has this task." });
        }
        await setAssignees(tx, context.workspaceId, row.id, [context.membership.id]);
        return oneTaskItem(tx, row.id);
      });
      await announceTask(context, claimed.id);
      return claimed;
    }),
};

export const myWork = {
  /**
   * My work's Done tab: tasks on the caller closed (done or won't do) in the last 30 days, the
   * most recently closed first, at most 100.
   */
  done: teamProcedure
    .route({ method: "GET", path: "/my-work/done", summary: "Your recently closed tasks" })
    .output(z.array(TaskItem))
    .handler(({ context }) =>
      context.inWorkspace(async (tx) =>
        (
          await loadTaskItems(
            tx,
            and(
              inArray(task.status, [...CLOSED_TASK_STATUSES]),
              isAssignee(context.membership.id),
              sql`${task.completedAt} >= now() - interval '30 days'`,
            ),
            [sql`${task.completedAt} desc nulls last`],
          )
        ).slice(0, 100),
      ),
    ),

  /** My work (CONTEXT.md): every open task on the caller, grouped by project, then those on none. */
  list: teamProcedure
    .route({ method: "GET", path: "/my-work", summary: "Your open tasks, by project" })
    .output(
      z.object({
        membershipId: z.uuid(),
        groups: z.array(
          z.object({
            project: z
              .object({ id: z.uuid(), name: z.string(), company: CompanyRef.nullable() })
              .nullable(),
            tasks: z.array(TaskItem),
          }),
        ),
      }),
    )
    .handler(async ({ context }) => {
      const { tasks, companies } = await context.inWorkspace(async (tx) => {
        const items = await loadTaskItems(tx, openTasksOn(context.membership.id));
        const projectIds = [
          ...new Set(items.flatMap((item) => (item.projectId ? [item.projectId] : []))),
        ];
        const rows =
          projectIds.length === 0
            ? []
            : await tx
                .select({ projectId: project.id, id: company.id, name: company.name })
                .from(project)
                .innerJoin(company, eq(company.id, project.companyId))
                .where(inArray(project.id, projectIds));
        return { tasks: items, companies: rows };
      });
      const companyOf = new Map(companies.map((row) => [row.projectId, row]));
      const groups = new Map<
        string | null,
        {
          project: {
            id: string;
            name: string;
            company: { id: string; name: string } | null;
          } | null;
          tasks: Array<TaskItem>;
        }
      >();
      for (const item of tasks) {
        const key = item.project?.id ?? null;
        let group = groups.get(key);
        if (!group) {
          const found = key ? companyOf.get(key) : undefined;
          group = {
            project: item.project
              ? {
                  ...item.project,
                  company: found ? { id: found.id, name: found.name } : null,
                }
              : null,
            tasks: [],
          };
          groups.set(key, group);
        }
        group.tasks.push(item);
      }
      const sorted = [...groups.values()].sort((a, b) => {
        if (!a.project || !b.project) {
          return a.project ? -1 : b.project ? 1 : 0;
        }
        return a.project.name.localeCompare(b.project.name);
      });
      return { membershipId: context.membership.id, groups: sorted };
    }),
};
