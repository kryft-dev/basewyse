import type { Transaction } from "@basewyse/db";
import {
  clientRequest,
  clientRequestPrivate,
  clientRequestRecipientAllows,
  clientRequestReminder,
  company,
  contact,
  membership,
  project,
  projectMember,
  user,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { ClientRequest, Ref, Reminder, RequestId, RequestScope } from "./client-request-schemas.ts";
import { can, portalProcedure, requirePermission, teamProcedure } from "./procedures.ts";
import type { Publisher } from "./realtime.ts";
import { announce, projectAccess } from "./work.ts";
import type { Caller } from "./work.ts";

const requestColumns = {
  id: clientRequest.id,
  title: clientRequest.title,
  description: clientRequest.description,
  project: { id: project.id, name: project.name },
  dueOn: clientRequest.dueOn,
  createdAt: clientRequest.createdAt,
  resolvedAt: clientRequest.resolvedAt,
};

const reminderColumns = {
  id: clientRequestReminder.id,
  status: clientRequestReminder.status,
  createdAt: clientRequestReminder.createdAt,
  sentAt: clientRequestReminder.sentAt,
};

const requestStatus = (resolvedAt: Date | null): "open" | "resolved" =>
  resolvedAt ? "resolved" : "open";
const noRequest = () => new ORPCError("NOT_FOUND", { message: "No such client request." });

function mayManageCompanyRequests(caller: Caller) {
  return can(caller, "company.view.all") && can(caller, "company.manage.all");
}

export function canCreateCompanyRequest(caller: Caller) {
  return mayManageCompanyRequests(caller) && can(caller, "contact.view.all");
}

async function requireRequestManager(
  tx: Transaction,
  caller: Caller,
  companyId: string,
  projectId: string | null | undefined,
) {
  if (projectId) {
    const { row, canManage } = await projectAccess(tx, caller, projectId);
    if (row.companyId !== companyId.toLowerCase()) {
      throw new ORPCError("NOT_FOUND", { message: "No such project for this client." });
    }
    if (!canManage) {
      throw new ORPCError("FORBIDDEN", { message: "Only the project's managers can do that." });
    }
    return;
  }
  requirePermission(caller, "company.view.all");
  requirePermission(caller, "company.manage.all");
  const [found] = await tx
    .select({ id: company.id })
    .from(company)
    .where(eq(company.id, companyId));
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such client in this workspace." });
  }
}

async function eligibleContacts(
  tx: Transaction,
  caller: Caller,
  { companyId, projectId }: z.infer<typeof RequestScope>,
  contactId?: string,
) {
  await requireRequestManager(tx, caller, companyId, projectId);
  const scopedProjectLookup = Boolean(projectId) && !can(caller, "contact.view.all");
  if (scopedProjectLookup) {
    // The project manager can choose an eligible owner here without reading the contact directory.
    await tx.execute(sql`select set_config('app.scope.contacts', 'all', true)`);
  } else {
    requirePermission(caller, "contact.view.all");
  }
  const rows = await tx
    .select({ id: contact.id, name: contact.name, ownerId: membership.id })
    .from(contact)
    .innerJoin(membership, eq(membership.companyId, contact.companyId))
    .innerJoin(
      user,
      and(eq(user.id, membership.userId), eq(contact.email, sql`lower(${user.email})`)),
    )
    .where(
      and(
        eq(contact.companyId, companyId),
        contactId ? eq(contact.id, contactId) : undefined,
        clientRequestRecipientAllows(
          membership.id,
          contact.companyId,
          projectId ?? null,
          contact.id,
        ),
      ),
    )
    .orderBy(asc(sql`lower(${contact.name})`), asc(contact.id));
  if (scopedProjectLookup) {
    await tx.execute(sql`select set_config('app.scope.contacts', 'none', true)`);
  }
  return rows;
}

interface RequestFilter {
  companyId?: string;
  projectId?: string;
  id?: string;
}

function staffRequestRows(tx: Transaction, caller: Caller, filter: RequestFilter) {
  return tx
    .select({
      ...requestColumns,
      company: { id: company.id, name: company.name },
      contact: { id: clientRequest.contactId, name: clientRequest.contactName },
      privateNotes: clientRequestPrivate.notes,
      projectRole: projectMember.role,
    })
    .from(clientRequest)
    .innerJoin(company, eq(company.id, clientRequest.companyId))
    .leftJoin(project, eq(project.id, clientRequest.projectId))
    .leftJoin(clientRequestPrivate, eq(clientRequestPrivate.requestId, clientRequest.id))
    .leftJoin(
      projectMember,
      and(
        eq(projectMember.projectId, project.id),
        eq(projectMember.membershipId, caller.membership.id),
      ),
    )
    .where(
      and(
        filter.id ? eq(clientRequest.id, filter.id) : isNull(clientRequest.resolvedAt),
        filter.companyId ? eq(clientRequest.companyId, filter.companyId) : undefined,
        filter.projectId ? eq(clientRequest.projectId, filter.projectId) : undefined,
      ),
    )
    .orderBy(asc(clientRequest.createdAt), asc(clientRequest.id));
}

type StaffRow = Awaited<ReturnType<typeof staffRequestRows>>[number];
const mayManageRequest = (caller: Caller, row: StaffRow) =>
  row.project
    ? can(caller, "project.manage.all") ||
      (row.projectRole === "manager" && can(caller, "project.manage.project"))
    : mayManageCompanyRequests(caller);

export async function loadClientRequests(
  tx: Transaction,
  caller: Caller,
  filter: RequestFilter = {},
) {
  const rows = await staffRequestRows(tx, caller, filter);
  const reminders = new Map<string, Array<z.infer<typeof Reminder>>>();
  if (rows.length > 0) {
    const found = await tx
      .select({ ...reminderColumns, requestId: clientRequestReminder.requestId })
      .from(clientRequestReminder)
      .where(
        inArray(
          clientRequestReminder.requestId,
          rows.map(({ id }) => id),
        ),
      )
      .orderBy(desc(clientRequestReminder.createdAt), desc(clientRequestReminder.id));
    for (const { requestId, ...reminder } of found) {
      const history = reminders.get(requestId) ?? [];
      history.push(reminder);
      reminders.set(requestId, history);
    }
  }
  return rows.map(({ projectRole, ...row }) => ({
    ...row,
    privateNotes: row.privateNotes ?? "",
    status: requestStatus(row.resolvedAt),
    reminders: reminders.get(row.id) ?? [],
    canManage: mayManageRequest(caller, { ...row, projectRole }),
  }));
}

export async function waitingOnClientRequests(tx: Transaction, caller: Caller) {
  const rows = await staffRequestRows(tx, caller, {});
  return rows.map((row) => ({
    company: row.company,
    item: {
      kind: "request" as const,
      id: row.id,
      title: row.title,
      on: row.contact.name,
      since: row.createdAt,
      projectId: row.project?.id ?? null,
      dueOn: row.dueOn,
      canManage: mayManageRequest(caller, row),
    },
  }));
}

export async function loadPortalClientRequests(
  tx: Transaction,
  caller: Caller,
  projectId?: string,
) {
  if (
    !can(caller, "portal.projects") ||
    !can(caller, "portal.requests") ||
    !caller.membership.companyId
  ) {
    return [];
  }
  const rows = await tx
    .select(requestColumns)
    .from(clientRequest)
    .leftJoin(project, eq(project.id, clientRequest.projectId))
    .where(
      and(
        eq(clientRequest.companyId, caller.membership.companyId),
        eq(clientRequest.ownerId, caller.membership.id),
        projectId ? eq(clientRequest.projectId, projectId) : undefined,
        isNull(clientRequest.resolvedAt),
      ),
    )
    .orderBy(asc(clientRequest.createdAt), asc(clientRequest.id));
  return rows.map((row) => ({ ...row, status: requestStatus(row.resolvedAt) }));
}

async function lockRequest(tx: Transaction, id: string) {
  const [row] = await tx.select().from(clientRequest).where(eq(clientRequest.id, id)).for("update");
  if (!row) {
    throw noRequest();
  }
  return row;
}

async function resolveRequest(tx: Transaction, row: typeof clientRequest.$inferSelect) {
  if (!row.resolvedAt) {
    await tx
      .update(clientRequest)
      .set({ resolvedAt: new Date() })
      .where(eq(clientRequest.id, row.id));
  }
}

/** Only the named contact whose access remains valid receives the portal event. */
export async function announceClientRequest(
  context: { realtime: Publisher; workspaceId: string },
  row?: { id: string; ownerId: string },
) {
  const change = { type: "clientRequest.changed" as const, workspaceId: context.workspaceId };
  await announce(context, change);
  if (row) {
    await announce(context, { ...change, requestId: row.id, to: [row.ownerId] });
  }
}

export const clientRequestProcedures = {
  contacts: teamProcedure
    .route({
      method: "GET",
      path: "/client-requests/contacts",
      summary: "Eligible client request contacts",
    })
    .input(RequestScope)
    .output(z.array(Ref))
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) =>
        (await eligibleContacts(tx, context, input)).map(({ id, name }) => ({ id, name })),
      ),
    ),
  create: teamProcedure
    .route({
      method: "POST",
      path: "/client-requests",
      summary: "Assign a request to a portal contact",
    })
    .input(
      RequestScope.extend({
        contactId: z.uuid(),
        title: z.string().trim().min(1).max(200),
        description: z.string().trim().max(5000).default(""),
        privateNotes: z.string().trim().max(5000).default(""),
        dueOn: z.iso.date().nullish(),
      }),
    )
    .output(ClientRequest)
    .handler(async ({ input, context }) => {
      const { item, ownerId } = await context.inWorkspace(async (tx) => {
        const [owner] = await eligibleContacts(tx, context, input, input.contactId);
        if (!owner) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Choose a contact with portal access to this client or project.",
          });
        }
        const [row] = await tx
          .insert(clientRequest)
          .values({
            workspaceId: context.workspaceId,
            companyId: input.companyId,
            projectId: input.projectId,
            contactId: owner.id,
            contactName: owner.name,
            ownerId: owner.ownerId,
            title: input.title,
            description: input.description,
            dueOn: input.dueOn,
          })
          .returning({ id: clientRequest.id });
        await tx.insert(clientRequestPrivate).values({
          workspaceId: context.workspaceId,
          requestId: row.id,
          notes: input.privateNotes,
        });
        const [item] = await loadClientRequests(tx, context, { id: row.id });
        return { item, ownerId: owner.ownerId };
      });
      await announceClientRequest(context, { id: item.id, ownerId });
      return item;
    }),
  get: teamProcedure
    .route({
      method: "GET",
      path: "/client-requests/{id}",
      summary: "A client request and reminder history",
    })
    .input(RequestId)
    .output(ClientRequest)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const [item] = await loadClientRequests(tx, context, input);
        if (!item) {
          throw noRequest();
        }
        return item;
      }),
    ),
  remind: teamProcedure
    .route({
      method: "POST",
      path: "/client-requests/{id}/remind",
      summary: "Remind the owner of an open request",
    })
    .input(RequestId)
    .output(Reminder.extend({ deduplicated: z.boolean() }))
    .handler(async ({ input, context }) => {
      const result = await context.inWorkspace(async (tx) => {
        const row = await lockRequest(tx, input.id);
        await requireRequestManager(tx, context, row.companyId, row.projectId);
        if (row.resolvedAt) {
          throw new ORPCError("CONFLICT", { message: "That client request has been resolved." });
        }
        const [queued] = await tx
          .insert(clientRequestReminder)
          .values({ workspaceId: context.workspaceId, requestId: row.id })
          .onConflictDoNothing({
            target: [
              clientRequestReminder.workspaceId,
              clientRequestReminder.requestId,
              clientRequestReminder.day,
            ],
          })
          .returning(reminderColumns);
        if (queued) {
          return { ...queued, deduplicated: false };
        }
        const [existing] = await tx
          .select(reminderColumns)
          .from(clientRequestReminder)
          .where(
            and(
              eq(clientRequestReminder.requestId, row.id),
              eq(clientRequestReminder.day, sql`(now() at time zone 'UTC')::date`),
            ),
          );
        return { ...existing, deduplicated: true };
      });
      if (!result.deduplicated) {
        await announceClientRequest(context);
      }
      return result;
    }),
  resolve: teamProcedure
    .route({
      method: "POST",
      path: "/client-requests/{id}/resolve",
      summary: "Resolve a client request",
    })
    .input(RequestId)
    .output(RequestId)
    .handler(async ({ input, context }) => {
      const row = await context.inWorkspace(async (tx) => {
        const row = await lockRequest(tx, input.id);
        await requireRequestManager(tx, context, row.companyId, row.projectId);
        await resolveRequest(tx, row);
        return row;
      });
      if (!row.resolvedAt) {
        await announceClientRequest(context, row);
      }
      return { id: row.id };
    }),
};

export const portalClientRequestProcedures = {
  resolve: portalProcedure
    .route({
      method: "POST",
      path: "/portal/requests/{id}/resolve",
      summary: "Complete your client request",
    })
    .input(RequestId)
    .output(RequestId)
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.projects");
      requirePermission(context, "portal.requests");
      const row = await context.inWorkspace(async (tx) => {
        const row = await lockRequest(tx, input.id);
        if (
          row.ownerId !== context.membership.id ||
          row.companyId !== context.membership.companyId
        ) {
          throw noRequest();
        }
        await resolveRequest(tx, row);
        return row;
      });
      if (!row.resolvedAt) {
        await announceClientRequest(context, row);
      }
      return { id: row.id };
    }),
};
