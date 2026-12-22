// The client page (docs/decisions/2026-12-05-dashboards-clients-and-agents.md): the home for a
// client, with their projects and deals in one place. Documents and invoices for the client come
// from their own lists, filtered by company, so each keeps its own permission.
import type { Transaction } from "@basewyse/db";
import {
  company,
  deal,
  invoice,
  membership,
  project,
  projectHealth,
  projectMember,
  projectMilestone,
  projectUpdate,
  task,
  user,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { Contact, loadContacts } from "./contacts.ts";
import { ClientRequest } from "./client-request-schemas.ts";
import { canCreateCompanyRequest, loadClientRequests } from "./client-requests.ts";
import { waitingOnClientResponses } from "./client-waiting.ts";
import { loadInvoices } from "./money.ts";
import { Deal, loadDeals } from "./pipeline.ts";
import { activeMember, can, requirePermission, teamProcedure } from "./procedures.ts";
import { announce, displayName, Person, ProjectSummary, projectSummaries } from "./work.ts";

const HubProject = ProjectSummary.extend({
  health: z.enum(projectHealth.enumValues).nullable(),
  lead: Person.nullable(),
  dueOn: z.iso.date().nullable(),
  waitingCount: z.number().int(),
  completedTaskCount: z.number().int(),
  lastActivityAt: z.date(),
});

const ClientPage = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.date(),
  owner: Person.nullable(),
  waitingCount: z.number().int(),
  lastActivityAt: z.date(),
  nextMilestone: z
    .object({ title: z.string(), dueOn: z.iso.date(), projectId: z.uuid() })
    .nullable(),
  contacts: z.array(Contact),
  clientRequests: z.array(ClientRequest),
  canCreateClientRequest: z.boolean(),
  /** The client's projects the caller can see. */
  projects: z.array(HubProject),
  /** The client's deals the caller can see; empty without deal.view.own. */
  deals: z.array(Deal),
});

async function activeStaff(tx: Transaction, id: string | null) {
  if (!id) {
    return null;
  }
  const [row] = await tx
    .select({ name: user.name, email: user.email })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(and(eq(membership.id, id), activeMember, eq(membership.client, false)));
  return row ? { id, name: displayName(row.name, row.email) } : null;
}

async function hubProjectDetails(tx: Transaction, projectIds: Array<string>) {
  const latestUpdate = tx
    .select({ health: projectUpdate.health, createdAt: projectUpdate.createdAt })
    .from(projectUpdate)
    .where(eq(projectUpdate.projectId, project.id))
    .orderBy(desc(projectUpdate.createdAt), desc(projectUpdate.id))
    .limit(1)
    .as("latest_update");
  const taskStats = tx
    .select({
      completed: sql<number>`count(*) filter (where ${task.status} = 'done')::int`.as("completed"),
      changedAt: sql<Date>`max(${task.updatedAt})`.as("changed_at"),
    })
    .from(task)
    .where(eq(task.projectId, project.id))
    .as("task_stats");
  return tx
    .select({
      id: project.id,
      health: latestUpdate.health,
      dueOn: project.dueOn,
      completedTaskCount: sql<number>`coalesce(${taskStats.completed}, 0)`,
      lastActivityAt:
        sql<Date>`greatest(${project.updatedAt}, ${latestUpdate.createdAt}, ${taskStats.changedAt})`.mapWith(
          project.updatedAt,
        ),
      leadId: membership.id,
      leadName: user.name,
      leadEmail: user.email,
    })
    .from(project)
    .leftJoinLateral(latestUpdate, sql`true`)
    .leftJoinLateral(taskStats, sql`true`)
    .leftJoin(
      membership,
      and(eq(membership.id, project.leadId), activeMember, eq(membership.client, false)),
    )
    .leftJoin(user, eq(user.id, membership.userId))
    .where(inArray(project.id, projectIds));
}

const Owed = z.object({
  companyId: z.uuid(),
  currency: z.string(),
  /** Still owed on sent invoices, in minor units of `currency`. */
  owedMinor: z.number().int(),
  /** The part of it that is past due. */
  lateMinor: z.number().int(),
  /** How many invoices are past due. */
  lateCount: z.number().int(),
});

export const clientPageProcedures = {
  /** One client: who they are, their projects and their deals. Needs company.view.all. */
  get: teamProcedure
    .route({ method: "GET", path: "/companies/{id}", summary: "A client and their work" })
    .input(z.object({ id: z.uuid() }))
    .output(ClientPage)
    .handler(({ input, context }) => {
      requirePermission(context, "company.view.all");
      return context.inWorkspace(async (tx) => {
        const [found] = await tx
          .select({
            id: company.id,
            name: company.name,
            createdAt: company.createdAt,
            ownerId: company.ownerId,
            updatedAt: company.updatedAt,
          })
          .from(company)
          .where(eq(company.id, input.id));
        if (!found) {
          throw new ORPCError("NOT_FOUND", { message: "No such client in this workspace." });
        }
        const summaries = can(context, "project.view.project")
          ? await projectSummaries(tx, context, eq(project.companyId, input.id))
          : [];
        const projectIds = summaries.map((one) => one.id);
        const details = new Map(
          (await hubProjectDetails(tx, projectIds)).map((one) => [one.id, one]),
        );
        const requests = await loadClientRequests(tx, context, { companyId: input.id });
        const responses = await waitingOnClientResponses(tx, context, input.id);
        const waiting = [
          ...requests.map((request) => ({
            projectId: request.project?.id,
            since: request.createdAt,
          })),
          ...responses.map(({ item }) => item),
        ];
        const waitingByProject = new Map<string, number>();
        let lastActivityAt = found.updatedAt;
        for (const { projectId, since } of waiting) {
          if (projectId) {
            waitingByProject.set(projectId, (waitingByProject.get(projectId) ?? 0) + 1);
          }
          if (since > lastActivityAt) {
            lastActivityAt = since;
          }
        }
        const projects = summaries.map((one) => {
          const detail = details.get(one.id);
          if (detail && detail.lastActivityAt > lastActivityAt) {
            lastActivityAt = detail.lastActivityAt;
          }
          return {
            ...one,
            health: detail?.health ?? null,
            lead:
              detail?.leadId && detail.leadEmail
                ? { id: detail.leadId, name: displayName(detail.leadName ?? "", detail.leadEmail) }
                : null,
            dueOn: detail?.dueOn ?? null,
            waitingCount: waitingByProject.get(one.id) ?? 0,
            completedTaskCount: detail?.completedTaskCount ?? 0,
            lastActivityAt: detail?.lastActivityAt ?? one.createdAt,
          };
        });
        const [milestone] = await tx
          .select({
            title: projectMilestone.title,
            dueOn: projectMilestone.dueOn,
            projectId: projectMilestone.projectId,
          })
          .from(projectMilestone)
          .where(
            and(
              inArray(
                projectMilestone.projectId,
                projects.filter((one) => one.status !== "done").map((one) => one.id),
              ),
              isNull(projectMilestone.completedAt),
              isNotNull(projectMilestone.dueOn),
            ),
          )
          .orderBy(
            asc(projectMilestone.dueOn),
            asc(projectMilestone.createdAt),
            asc(projectMilestone.id),
          )
          .limit(1);
        const deals = can(context, "deal.view.own")
          ? await loadDeals(tx, context, eq(deal.companyId, input.id))
          : [];
        const contacts = can(context, "contact.view.all") ? await loadContacts(tx, input.id) : [];
        return {
          id: found.id,
          name: found.name,
          createdAt: found.createdAt,
          owner: await activeStaff(tx, found.ownerId),
          waitingCount: waiting.length,
          lastActivityAt,
          nextMilestone: milestone?.dueOn ? { ...milestone, dueOn: milestone.dueOn } : null,
          projects,
          deals,
          contacts,
          clientRequests: requests,
          canCreateClientRequest: canCreateCompanyRequest(context),
        };
      });
    }),

  updateOwner: teamProcedure
    .route({ method: "POST", path: "/companies/{id}/owner", summary: "Set the client owner" })
    .input(z.object({ id: z.uuid(), ownerId: z.uuid().nullable() }))
    .output(z.object({ owner: Person.nullable() }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "company.manage.all");
      const owner = await context.inWorkspace(async (tx) => {
        const nominated = await activeStaff(tx, input.ownerId);
        if (input.ownerId && !nominated) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Choose an active member of this workspace's team.",
          });
        }
        const [updated] = await tx
          .update(company)
          .set({ ownerId: input.ownerId })
          .where(eq(company.id, input.id))
          .returning({ id: company.id });
        if (!updated) {
          throw new ORPCError("NOT_FOUND", { message: "No such client in this workspace." });
        }
        return nominated;
      });
      await announce(context, {
        type: "company.changed",
        workspaceId: context.workspaceId,
        companyId: input.id,
      });
      return { owner };
    }),

  /**
   * What each client owes, per currency, and how much of it is late: the clients list's money
   * column in one read. Counts the invoices the caller sees (invoice.view.all: every one; else
   * those of their projects), as the invoice list does.
   */
  owed: teamProcedure
    .route({ method: "GET", path: "/clients/owed", summary: "What each client owes" })
    .output(z.array(Owed))
    .handler(({ context }) => {
      requirePermission(context, "invoice.view.project");
      return context.inWorkspace(async (tx) => {
        const open = await loadInvoices(
          tx,
          can(context, "invoice.view.all")
            ? undefined
            : inArray(
                invoice.projectId,
                tx
                  .select({ id: projectMember.projectId })
                  .from(projectMember)
                  .where(eq(projectMember.membershipId, context.membership.id)),
              ),
          { state: "open" },
        );
        const sums = new Map<string, z.infer<typeof Owed>>();
        for (const one of open) {
          if (one.dueMinor <= 0) {
            continue;
          }
          const key = `${one.company.id}:${one.currency}`;
          const entry = sums.get(key) ?? {
            companyId: one.company.id,
            currency: one.currency,
            owedMinor: 0,
            lateMinor: 0,
            lateCount: 0,
          };
          entry.owedMinor += one.dueMinor;
          if (one.overdue) {
            entry.lateMinor += one.dueMinor;
            entry.lateCount += 1;
          }
          sums.set(key, entry);
        }
        return [...sums.values()];
      });
    }),
};
