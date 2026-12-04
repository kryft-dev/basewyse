import { membership, workspace } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { createGeneralChannel } from "./channels.ts";
import { channelProcedures, MentionItem, mentionsFor, messageProcedures } from "./chat.ts";
import { brandProcedures } from "./brand.ts";
import { invitationProcedures, listPeople } from "./invitations.ts";
import { removeMember } from "./members.ts";
import { portalProcedures } from "./portal.ts";
import { invoicePrintLink, portalPrintLink, printProcedures } from "./print.ts";
import {
  InvoiceSummary,
  invoiceProcedures,
  moneyProcedures,
  overdueInvoices,
  paymentProcedures,
} from "./money.ts";
import { Deal, dealProcedures, loadDeals, overdueDealsOf } from "./pipeline.ts";
import { activeMember, authed, findMembership, staffProcedure } from "./procedures.ts";
import {
  companyProcedures,
  displayName,
  leadsWorkspace,
  loadTaskItems,
  member,
  myWork,
  openTasksOn,
  projectProcedures,
  TaskItem,
  taskProcedures,
  waitingOnOthers,
} from "./work.ts";

const Workspace = z.object({ id: z.uuid(), name: z.string(), slug: z.string(), role: z.string() });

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
         * The caller's membership in the active workspace: its id, its role, and for a client
         * member the company they see the portal for. Null with no active workspace.
         */
        membership: z
          .object({ id: z.uuid(), role: z.string(), companyId: z.uuid().nullable() })
          .nullable(),
      }),
    )
    .handler(async ({ context }) => {
      const workspaceId = context.session.activeOrganizationId ?? null;
      const mine = workspaceId
        ? await findMembership(context.database, workspaceId, context.user.id)
        : undefined;
      return {
        user: {
          id: context.user.id,
          email: context.user.email,
          name: displayName(context.user.name, context.user.email),
        },
        activeWorkspaceId: workspaceId,
        membership: mine ? { id: mine.id, role: mine.role, companyId: mine.companyId } : null,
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
    /** Sign up: creates a workspace with the caller as its owner, and makes it their active one. */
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
        return { id: created.id, name: created.name, slug: created.slug, role: "owner" };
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
            role: membership.role,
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
    /**
     * The caller's inbox in the active workspace. Needs you is `items`, open tasks on the caller,
     * newest first, `deals`, the caller's open deals past their expected close date, and
     * `mentions`, messages naming the caller in channels they have not read since.
     * `waitingOnOthers`: open tasks the caller made that are on other people.
     */
    list: staffProcedure
      .route({ method: "GET", path: "/inbox", summary: "Your inbox" })
      .output(
        z.object({
          membershipId: z.uuid(),
          items: z.array(TaskItem),
          deals: z.array(Deal),
          invoices: z.array(InvoiceSummary),
          mentions: z.array(MentionItem),
          waitingOnOthers: z.array(TaskItem),
        }),
      )
      .handler(({ context }) =>
        context.inWorkspace(async (tx) => ({
          membershipId: context.membership.id,
          items: await loadTaskItems(tx, openTasksOn(context.membership.id)),
          deals: await loadDeals(tx, context, overdueDealsOf(context.membership.id)),
          // Owners and admins handle money, so overdue invoices wait on them.
          invoices: leadsWorkspace(context.membership.role) ? await overdueInvoices(tx) : [],
          mentions: await mentionsFor(tx, context),
          waitingOnOthers: await loadTaskItems(tx, waitingOnOthers(tx, context.membership.id)),
        })),
      ),
  },

  myWork,
  member: { ...member, remove: removeMember, people: listPeople },
  invitation: invitationProcedures,
  portal: { ...portalProcedures, printLink: portalPrintLink },
  print: printProcedures,
  company: companyProcedures,
  project: projectProcedures,
  task: taskProcedures,
  deal: dealProcedures,
  channel: channelProcedures,
  message: messageProcedures,
  money: moneyProcedures,
  invoice: { ...invoiceProcedures, printLink: invoicePrintLink },
  payment: paymentProcedures,
};

export type Router = typeof router;
