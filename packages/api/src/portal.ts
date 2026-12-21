// The portal (CONTEXT.md, Portal): what a client member sees, on behalf of their company.
//
// Clients reach projects through their company and membership's programme access (ADR 0003).
// The portal shows project status, client channels, and sent invoices with what is paid and owed.
// Queries run with row-level security scoped to the client's company and programmes.
import type { Transaction } from "@basewyse/db";
import { PRODUCTION_FORMATS, PRODUCTION_STAGES } from "@basewyse/db/schema";
import {
  channel,
  company,
  invoice,
  invoiceFirstView,
  production,
  programme,
  project,
  task,
  taskStatus,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";

import { Channel, loadChannels } from "./chat.ts";
import { PortalClientRequest } from "./client-request-schemas.ts";
import { loadPortalClientRequests } from "./client-requests.ts";
import {
  Amount,
  announceInvoice,
  InvoiceSummary,
  loadInvoices,
  loadPage,
  moneyReaders,
} from "./money.ts";
import { can, portalProcedure, requirePermission } from "./procedures.ts";
import { ProgrammeRef } from "./programmes.ts";
import { loadPortalDelivery, projectDeliveryShape } from "./project-delivery.ts";
import type { Caller } from "./work.ts";
import { CompanyRef } from "./work.ts";

const ProjectStatus = z.enum(["active", "on_hold", "done"]);

export const PortalProject = z.object({
  id: z.uuid(),
  name: z.string(),
  status: ProjectStatus,
  programme: ProgrammeRef.nullable(),
  /** The project's client channel, where the client talks with the agency. */
  channelId: z.uuid().nullable(),
  /** Unread messages in that channel. */
  unreadCount: z.number().int(),
  lastMessageAt: z.date().nullable(),
  /** For a production: the stage it is at. */
  productionStage: z.enum(PRODUCTION_STAGES).nullable(),
});

/** A task the agency shows the client: what it is and where it is, never who or why. */
export const PortalTask = z.object({
  id: z.uuid(),
  number: z.number().int(),
  title: z.string(),
  status: z.enum(taskStatus.enumValues),
  dueOn: z.string().nullable(),
  completedAt: z.date().nullable(),
});

/** A project's tasks shown to its client, open ones first. Row-level security holds it too. */
async function loadPortalTasks(tx: Transaction, projectId: string) {
  return tx
    .select({
      id: task.id,
      number: task.number,
      title: task.title,
      status: task.status,
      dueOn: task.dueOn,
      completedAt: task.completedAt,
    })
    .from(task)
    .where(and(eq(task.projectId, projectId), eq(task.clientVisible, true)))
    .orderBy(
      sql`(${task.status} in ('done', 'wont_do'))`,
      sql`${task.dueOn} asc nulls last`,
      desc(task.number),
    );
}

const PortalInvoicePage = InvoiceSummary.extend({
  notes: z.string(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      description: z.string(),
      quantity: z.number(),
      unitPriceMinor: z.number().int(),
      amountMinor: z.number().int(),
    }),
  ),
  payments: z.array(
    z.object({
      id: z.uuid(),
      amountMinor: z.number().int(),
      receivedOn: z.string(),
      method: z.string(),
    }),
  ),
  voidedAt: z.date().nullable(),
  /** The workspace sending it, for the printed invoice. */
  from: z.string(),
});

/** The client's company. A client member with none sees an empty portal. */
function companyOf(caller: Caller) {
  return caller.membership.companyId ?? null;
}

/** The company's invoices the portal shows: sent ones, which have a number, and none of drafts. */
const portalInvoices = (companyId: string) =>
  and(eq(invoice.companyId, companyId), isNotNull(invoice.number));

async function loadProjects(tx: Transaction, caller: Caller, where?: ReturnType<typeof eq>) {
  const companyId = companyOf(caller);
  if (!companyId) {
    return [];
  }
  const rows = await tx
    .select({
      id: project.id,
      name: project.name,
      status: project.status,
      programme: { id: programme.id, name: programme.name },
      productionStage: production.stage,
    })
    .from(project)
    .leftJoin(programme, eq(programme.id, project.programmeId))
    .leftJoin(production, eq(production.projectId, project.id))
    .where(and(eq(project.companyId, companyId), where))
    // Running projects first, then on hold, then done; by name within each.
    .orderBy(asc(project.status), asc(sql`lower(${project.name})`));
  const channels = await loadChannels(
    tx,
    caller,
    sql`${channel.kind} = 'client' and ${channel.projectId} is not null`,
  );
  const byProject = new Map(channels.map((one) => [one.project?.id, one]));
  return rows.map((row) => {
    const found = byProject.get(row.id);
    return {
      ...row,
      channelId: found?.id ?? null,
      unreadCount: found?.unreadCount ?? 0,
      lastMessageAt: found?.lastMessageAt ?? null,
    };
  });
}

/** What is still owed across the company's invoices, one amount per currency. */
function owedOf(invoices: Array<InvoiceSummary>) {
  const sums = new Map<string, number>();
  for (const one of invoices) {
    if (one.dueMinor > 0 && (one.state === "sent" || one.state === "partly_paid")) {
      sums.set(one.currency, (sums.get(one.currency) ?? 0) + one.dueMinor);
    }
  }
  return [...sums]
    .map(([currency, minor]) => ({ currency, minor }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/**
 * One of a company's sent invoices as its client members see it: without who made it, why it was
 * voided, or the ledger's entries. NOT_FOUND for anything else, and for a client with no company.
 */
export async function portalInvoicePage(
  tx: Transaction,
  companyId: string | null,
  invoiceId: string,
) {
  const [visible] = companyId
    ? await tx
        .select({ id: invoice.id })
        .from(invoice)
        .where(and(portalInvoices(companyId), eq(invoice.id, invoiceId)))
    : [];
  if (!visible) {
    throw new ORPCError("NOT_FOUND", { message: "No such invoice in this portal." });
  }
  const {
    entries: _entries,
    createdBy: _createdBy,
    voidReason: _reason,
    reminders: _reminders,
    delivery: _delivery,
    firstViewedAt: _firstViewedAt,
    ...page
  } = await loadPage(tx, invoiceId);
  return {
    ...page,
    payments: page.payments.map((one) => ({
      id: one.id,
      amountMinor: one.amountMinor,
      receivedOn: one.receivedOn,
      method: one.method,
    })),
  };
}

export const portalProcedures = {
  /**
   * The portal's front page: the client's company, its projects with their status and client
   * channel, its sent invoices newest first, and what it owes.
   */
  home: portalProcedure
    .route({ method: "GET", path: "/portal", summary: "The portal: your projects and invoices" })
    .output(
      z.object({
        company: CompanyRef.nullable(),
        programmes: z.array(ProgrammeRef),
        projects: z.array(PortalProject),
        channels: z.array(Channel),
        clientRequests: z.array(PortalClientRequest),
        invoices: z.array(InvoiceSummary),
        owed: z.array(Amount),
      }),
    )
    .handler(({ context }) =>
      context.inWorkspace(async (tx) => {
        const companyId = companyOf(context);
        if (!companyId) {
          return {
            company: null,
            programmes: [],
            projects: [],
            channels: [],
            clientRequests: [],
            invoices: [],
            owed: [],
          };
        }
        const [found] = await tx
          .select({ id: company.id, name: company.name })
          .from(company)
          .where(eq(company.id, companyId));
        const programmes = await tx
          .select({ id: programme.id, name: programme.name })
          .from(programme)
          .where(eq(programme.companyId, companyId))
          .orderBy(asc(sql`lower(${programme.name})`), asc(programme.id));
        const channels = await loadChannels(
          tx,
          context,
          sql`${channel.kind} = 'client' and ${channel.projectId} is null and ${channel.programmeId} is not null`,
        );
        // Each part shows only with its portal permission (the client's roles).
        const invoices = can(context, "portal.invoices.view")
          ? await loadInvoices(tx, portalInvoices(companyId))
          : [];
        return {
          company: found ?? null,
          programmes,
          projects: can(context, "portal.projects") ? await loadProjects(tx, context) : [],
          channels,
          clientRequests: await loadPortalClientRequests(tx, context),
          invoices,
          owed: owedOf(invoices),
        };
      }),
    ),

  /**
   * One of the company's projects: its status, its client channel, its sent invoices, and the
   * tasks the agency shows them (portal.tasks).
   */
  project: portalProcedure
    .route({ method: "GET", path: "/portal/projects/{id}", summary: "A project in the portal" })
    .input(z.object({ id: z.uuid() }))
    .output(
      PortalProject.extend({
        ...projectDeliveryShape,
        company: CompanyRef,
        /** Active team members' names, when disclosed by the project manager. */
        clientTeam: z.array(z.string()),
        invoices: z.array(InvoiceSummary),
        tasks: z.array(PortalTask),
        clientRequests: z.array(PortalClientRequest),
        /** For a production: where it is, its format and when it is due. */
        production: z
          .object({
            stage: z.enum(PRODUCTION_STAGES),
            format: z.enum(PRODUCTION_FORMATS),
            dueOn: z.string().nullable(),
          })
          .nullable(),
      }),
    )
    .handler(({ input, context }) => {
      requirePermission(context, "portal.projects");
      return context.inWorkspace(async (tx) => {
        const companyId = companyOf(context);
        const [found] = companyId ? await loadProjects(tx, context, eq(project.id, input.id)) : [];
        if (!companyId || !found) {
          throw new ORPCError("NOT_FOUND", { message: "No such project in this portal." });
        }
        const [owner] = await tx
          .select({ id: company.id, name: company.name })
          .from(company)
          .where(eq(company.id, companyId));
        const team = await tx.execute<{ name: string }>(
          sql`select name from client_project_team(${input.id}) order by lower(name), name`,
        );
        return {
          ...found,
          company: owner,
          clientTeam: team.map(({ name }) => name.trim()).filter(Boolean),
          invoices: can(context, "portal.invoices.view")
            ? await loadInvoices(
                tx,
                and(portalInvoices(companyId), eq(invoice.projectId, input.id)),
              )
            : [],
          tasks: can(context, "portal.tasks") ? await loadPortalTasks(tx, input.id) : [],
          clientRequests: await loadPortalClientRequests(tx, context, input.id),
          ...(await loadPortalDelivery(tx, context, input.id)),
          production:
            (
              await tx
                .select({
                  stage: production.stage,
                  format: production.format,
                  dueOn: production.dueOn,
                })
                .from(production)
                .where(eq(production.projectId, input.id))
            )[0] ?? null,
        };
      });
    }),

  /** One of the company's sent invoices: its lines, the payments against it, and what is owed. */
  invoice: portalProcedure
    .route({ method: "GET", path: "/portal/invoices/{id}", summary: "An invoice in the portal" })
    .input(z.object({ id: z.uuid() }))
    .output(PortalInvoicePage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.invoices.view");
      const { page, firstView } = await context.inWorkspace(async (tx) => {
        const page = await portalInvoicePage(tx, companyOf(context), input.id);
        const [firstView] = await tx
          .insert(invoiceFirstView)
          .values({
            workspaceId: context.workspaceId,
            invoiceId: input.id,
            viewedById: context.membership.id,
          })
          .onConflictDoNothing()
          .returning({ invoiceId: invoiceFirstView.invoiceId });
        return { page, firstView };
      });
      if (firstView) {
        try {
          const to = await context.database.withWorkspace(context.workspaceId, (tx) =>
            moneyReaders(tx, page.project?.id ?? null),
          );
          await announceInvoice(context, input.id, to);
        } catch {
          console.error("Could not notify staff of the first portal invoice view");
        }
      }
      return page;
    }),
};
