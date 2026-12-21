// The client page (docs/decisions/2026-12-05-dashboards-clients-and-agents.md): the home for a
// client, with their projects and deals in one place. Documents and invoices for the client come
// from their own lists, filtered by company, so each keeps its own permission.
import { company, deal, invoice, project, projectMember } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { Contact, loadContacts } from "./contacts.ts";
import { ClientRequest } from "./client-request-schemas.ts";
import { canCreateCompanyRequest, loadClientRequests } from "./client-requests.ts";
import { loadInvoices } from "./money.ts";
import { Deal, loadDeals } from "./pipeline.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import { ProjectSummary, projectSummaries } from "./work.ts";

const ClientPage = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.date(),
  contacts: z.array(Contact),
  clientRequests: z.array(ClientRequest),
  canCreateClientRequest: z.boolean(),
  /** The client's projects the caller can see. */
  projects: z.array(ProjectSummary),
  /** The client's deals the caller can see; empty without deal.view.own. */
  deals: z.array(Deal),
});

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
          .select({ id: company.id, name: company.name, createdAt: company.createdAt })
          .from(company)
          .where(eq(company.id, input.id));
        if (!found) {
          throw new ORPCError("NOT_FOUND", { message: "No such client in this workspace." });
        }
        const projects = can(context, "project.view.project")
          ? await projectSummaries(tx, context, eq(project.companyId, input.id))
          : [];
        const deals = can(context, "deal.view.own")
          ? await loadDeals(tx, context, eq(deal.companyId, input.id))
          : [];
        const contacts = can(context, "contact.view.all") ? await loadContacts(tx, input.id) : [];
        return {
          ...found,
          projects,
          deals,
          contacts,
          clientRequests: await loadClientRequests(tx, context, { companyId: input.id }),
          canCreateClientRequest: canCreateCompanyRequest(context),
        };
      });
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
