import { effective } from "@basewyse/db/permissions";
import { membership, membershipRole, role, workspace } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import { contactProcedures } from "./contacts.ts";
import { clientPageProcedures } from "./clients.ts";
import { ClientRequest } from "./client-request-schemas.ts";
import {
  clientRequestProcedures,
  loadClientRequests,
  portalClientRequestProcedures,
} from "./client-requests.ts";
import { createGeneralChannel } from "./channels.ts";
import {
  channelProcedures,
  ClientAskItem,
  clientAskProcedures,
  clientAsksFor,
  MentionItem,
  mentionsFor,
  messageProcedures,
} from "./chat.ts";
import { brandProcedures } from "./brand.ts";
import {
  Approval,
  approvalProcedures,
  loadApprovals,
  pendingFor,
  portalApprovalProcedures,
} from "./approvals.ts";
import { assetProcedures } from "./assets.ts";
import { brandKitProcedures } from "./brand-kits.ts";
import { financeProcedures, fxProcedures } from "./finance.ts";
import { ledgerProcedures, periodProcedures } from "./books.ts";
import { reconciliationProcedures } from "./reconciliation.ts";
import { taxProcedures } from "./tax.ts";
import { reportProcedures, targetProcedures } from "./reports.ts";
import { exportProcedures, importProcedures } from "./exports.ts";
import { billProcedures, expenseProcedures, subscriptionProcedures } from "./expenses.ts";
import { invitationProcedures, listPeople } from "./invitations.ts";
import { removeMember } from "./members.ts";
import { programmeProcedures } from "./programmes.ts";
import { portalProcedures } from "./portal.ts";
import { productionCoreProcedures } from "./production.ts";
import { projectCostProcedures } from "./project-costs.ts";
import {
  portalProjectFile,
  projectFileProcedures,
  projectMilestoneProcedures,
} from "./project-delivery-procedures.ts";
import { invoicePrintLink, portalPrintLink, printProcedures } from "./print.ts";
import {
  InvoiceSummary,
  invoiceProcedures,
  moneyProcedures,
  overdueInvoices,
  paymentProcedures,
} from "./money.ts";
import {
  Deal,
  dealProcedures,
  loadDeals,
  overdueDealsOf,
  pipelineProcedures,
  sourceProcedures,
} from "./pipeline.ts";
import {
  accessFor,
  activeMember,
  authed,
  can,
  findMembership,
  teamProcedure,
} from "./procedures.ts";
import { memberAccessProcedures, roleProcedures } from "./roles.ts";
import { commissionProcedures } from "./commission.ts";
import { salesDashboardProcedures } from "./sales-dashboard.ts";
import {
  Brief,
  briefProcedures,
  leadProcedures,
  loadBriefs,
  openBriefsFor,
  outreachProcedures,
  salesSettingsProcedures,
} from "./outreach.ts";
import { templateProcedures } from "./templates.ts";
import { weekProcedures } from "./week.ts";
import { auditProcedures, partyProcedures } from "./parties.ts";
import { DocumentSummary, documentProcedures, loadDocuments, toSignBy } from "./documents.ts";
import { documentLinkProcedures, portalDocumentLinkProcedures } from "./document-links.ts";
import { portalDocumentProcedures } from "./portal-documents.ts";
import { recordProcedures } from "./records.ts";
import {
  companyProcedures,
  displayName,
  loadTaskItems,
  member,
  myWork,
  inboxOrder,
  activeTasksOn,
  projectProcedures,
  reviewsFor,
  TaskItem,
  taskProcedures,
  waitingOnOthers,
} from "./work.ts";

const Workspace = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  /** The caller is an owner of it. */
  owner: z.boolean(),
  /** The caller is a client member of it, who sees the portal only. */
  client: z.boolean(),
});

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "workspace"}-${crypto.randomUUID().slice(0, 6)}`;
}

export const router = {
  /** Who is signed in, and which workspace they are in. */
  me: authed
    .route({ method: "GET", path: "/me", summary: "The signed-in user and their active workspace" })
    .output(
      z.object({
        user: z.object({ id: z.uuid(), email: z.string(), name: z.string() }),
        activeWorkspaceId: z.uuid().nullable(),
        /**
         * The caller's membership in the active workspace: its id, the owner and client flags,
         * for a client member the company they see the portal for, their roles, and every
         * permission they hold (wider scopes expanded, so `deal.view.all` comes with
         * `deal.view.own`). Clients use it to show only what the caller may do; the API checks
         * again on every call. Null with no active workspace.
         */
        membership: z
          .object({
            id: z.uuid(),
            owner: z.boolean(),
            client: z.boolean(),
            companyId: z.uuid().nullable(),
            roles: z.array(z.object({ id: z.uuid(), name: z.string() })),
            permissions: z.array(z.string()),
          })
          .nullable(),
      }),
    )
    .handler(async ({ context }) => {
      const workspaceId = context.session.activeOrganizationId ?? null;
      const mine = workspaceId
        ? await findMembership(context.database, workspaceId, context.user.id)
        : undefined;
      const roles = mine
        ? await context.database.db
            .select({ id: role.id, name: role.name })
            .from(membershipRole)
            .innerJoin(role, eq(role.id, membershipRole.roleId))
            .where(eq(membershipRole.membershipId, mine.id))
            .orderBy(asc(role.createdAt))
        : [];
      const access = mine && workspaceId ? await accessFor(context, workspaceId, mine) : null;
      return {
        user: {
          id: context.user.id,
          email: context.user.email,
          name: displayName(context.user.name, context.user.email),
        },
        activeWorkspaceId: workspaceId,
        membership:
          mine && access
            ? {
                id: mine.id,
                owner: mine.owner,
                client: mine.client,
                companyId: mine.companyId,
                roles,
                permissions: effective(access),
              }
            : null,
      };
    }),

  /** Sets the signed-in user's name, as every workspace they are in shows it. */
  setName: authed
    .route({ method: "POST", path: "/me/name", summary: "Set your name" })
    .input(z.object({ name: z.string().trim().min(1).max(80) }))
    .output(z.object({ name: z.string() }))
    .handler(async ({ input, context }) => {
      // Through Better Auth, so the copy of the user cached with the session changes too.
      await context.auth.api.updateUser({ body: { name: input.name }, headers: context.headers });
      return { name: input.name };
    }),

  workspace: {
    /**
     * Sign up: creates a workspace with the caller as its owner, holding CEO, and makes it their
     * active one. It starts with the preset roles (Better Auth's hook in packages/auth).
     */
    create: authed
      .route({ method: "POST", path: "/workspaces", summary: "Create a workspace" })
      .input(z.object({ name: z.string().trim().min(1).max(80) }))
      .output(Workspace)
      .handler(async ({ input, context }) => {
        const created = await context.auth.api.createOrganization({
          body: { name: input.name, slug: slugify(input.name) },
          headers: context.headers,
        });
        if (!created) {
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "Could not create the workspace.",
          });
        }
        // Every workspace starts with a general channel, with its owner in it.
        const owner = await findMembership(context.database, created.id, context.user.id);
        if (owner) {
          await context.database.withWorkspace(created.id, (tx) =>
            createGeneralChannel(tx, { workspaceId: created.id, membership: owner }),
          );
        }
        return {
          id: created.id,
          name: created.name,
          slug: created.slug,
          owner: true,
          client: false,
        };
      }),

    /** The workspaces the caller is a member of. */
    list: authed
      .route({ method: "GET", path: "/workspaces", summary: "List your workspaces" })
      .output(z.array(Workspace))
      .handler(({ context }) =>
        context.database.db
          .select({
            id: workspace.id,
            name: workspace.name,
            slug: workspace.slug,
            owner: membership.owner,
            client: membership.client,
          })
          .from(membership)
          .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
          .where(and(eq(membership.userId, context.user.id), activeMember))
          .orderBy(workspace.createdAt),
      ),

    brand: brandProcedures.brand,
    update: brandProcedures.update,

    /** Switches the caller's session to another workspace they are a member of. */
    setActive: authed
      .route({ method: "POST", path: "/workspaces/active", summary: "Switch workspace" })
      .input(z.object({ workspaceId: z.uuid() }))
      .output(z.object({ workspaceId: z.uuid() }))
      .handler(async ({ input, context }) => {
        if (!(await findMembership(context.database, input.workspaceId, context.user.id))) {
          throw new ORPCError("FORBIDDEN", { message: "You are not a member of that workspace." });
        }
        await context.auth.api.setActiveOrganization({
          body: { organizationId: input.workspaceId },
          headers: context.headers,
        });
        return { workspaceId: input.workspaceId };
      }),
  },

  inbox: {
    ...clientAskProcedures,
    /**
     * The caller's inbox in the active workspace. Needs you is `items`, open tasks on the caller,
     * overdue first, then by due day, then newest; `reviews`, tasks in review they check; `deals`, the caller's open deals past their expected close date, and
     * `mentions`, messages naming the caller in channels they have not read since, `briefs`,
     * AI lead briefs for the caller's leads, and `signatures`, documents waiting on their signature.
     * `waitingOnOthers`: open tasks the caller made that are on other people.
     */
    list: teamProcedure
      .route({ method: "GET", path: "/inbox", summary: "Your inbox" })
      .output(
        z.object({
          membershipId: z.uuid(),
          items: z.array(TaskItem),
          deals: z.array(Deal),
          invoices: z.array(InvoiceSummary),
          /** Tasks in review that the caller reviews. */
          reviews: z.array(TaskItem),
          mentions: z.array(MentionItem),
          clientAsks: z.array(ClientAskItem),
          clientRequests: z.array(ClientRequest),
          /** AI lead briefs for the caller, not yet marked done. */
          briefs: z.array(Brief),
          /** Approvals that name the caller and wait on their decision. */
          approvals: z.array(Approval),
          /** Documents out for signing that wait on the caller's signature for the agency. */
          signatures: z.array(DocumentSummary),
          waitingOnOthers: z.array(TaskItem),
        }),
      )
      .handler(({ context }) =>
        context.inWorkspace(async (tx) => ({
          membershipId: context.membership.id,
          items: await loadTaskItems(tx, activeTasksOn(context.membership.id), inboxOrder),
          reviews: await loadTaskItems(tx, reviewsFor(context.membership.id), inboxOrder),
          deals: await loadDeals(tx, context, overdueDealsOf(context.membership.id)),
          // Overdue invoices wait on the people who see every invoice.
          invoices: can(context, "invoice.view.all") ? await overdueInvoices(tx) : [],
          mentions: await mentionsFor(tx, context),
          clientAsks: await clientAsksFor(tx, context),
          clientRequests: await loadClientRequests(tx, context),
          briefs: can(context, "lead.view.own")
            ? await loadBriefs(tx, openBriefsFor(context.membership.id))
            : [],
          approvals: await loadApprovals(tx, pendingFor(context.membership.id)),
          signatures: can(context, "document.sign_on_behalf")
            ? await loadDocuments(tx, toSignBy(context.membership.id))
            : [],
          waitingOnOthers: await loadTaskItems(tx, waitingOnOthers(tx, context.membership.id)),
        })),
      ),
  },

  myWork,
  week: weekProcedures,
  member: { ...member, ...memberAccessProcedures, remove: removeMember, people: listPeople },
  role: roleProcedures,
  invitation: invitationProcedures,
  portal: {
    ...portalProcedures,
    projectFile: portalProjectFile,
    printLink: portalPrintLink,
    documents: { ...portalDocumentProcedures, ...portalDocumentLinkProcedures },
    approvals: portalApprovalProcedures,
    requests: portalClientRequestProcedures,
  },
  print: printProcedures,
  company: { ...companyProcedures, ...clientPageProcedures },
  programme: programmeProcedures,
  contact: contactProcedures,
  clientRequest: clientRequestProcedures,
  project: projectProcedures,
  projectMilestone: projectMilestoneProcedures,
  projectFile: projectFileProcedures,
  production: { ...productionCoreProcedures, ...projectCostProcedures },
  approval: approvalProcedures,
  brandKit: brandKitProcedures,
  asset: assetProcedures,
  task: taskProcedures,
  deal: dealProcedures,
  pipeline: pipelineProcedures,
  source: sourceProcedures,
  lead: leadProcedures,
  brief: briefProcedures,
  commission: commissionProcedures,
  outreach: outreachProcedures,
  sales: { ...salesSettingsProcedures, ...salesDashboardProcedures },
  channel: channelProcedures,
  message: messageProcedures,
  money: moneyProcedures,
  invoice: { ...invoiceProcedures, printLink: invoicePrintLink },
  payment: paymentProcedures,
  finance: financeProcedures,
  fx: fxProcedures,
  ledger: {
    ...ledgerProcedures,
    import: importProcedures,
    reconciliation: reconciliationProcedures,
  },
  period: periodProcedures,
  expense: expenseProcedures,
  bill: billProcedures,
  subscription: subscriptionProcedures,
  tax: taxProcedures,
  report: reportProcedures,
  target: targetProcedures,
  export: exportProcedures,
  template: templateProcedures,
  party: partyProcedures,
  audit: auditProcedures,
  document: { ...documentProcedures, ...documentLinkProcedures },
  records: recordProcedures,
};

export type Router = typeof router;
