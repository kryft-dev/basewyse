// The client page (docs/decisions/2026-12-05-dashboards-clients-and-agents.md): the home for a
// client, with their projects and deals in one place. Documents and invoices for the client come
// from their own lists, filtered by company, so each keeps its own permission.
import { company, deal, project } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { Deal, loadDeals } from "./pipeline.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import { ProjectSummary, projectSummaries } from "./work.ts";

const ClientPage = z.object({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.date(),
  /** The client's projects the caller can see. */
  projects: z.array(ProjectSummary),
  /** The client's deals the caller can see; empty without deal.view.own. */
  deals: z.array(Deal),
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
        return { ...found, projects, deals };
      });
    }),
};
