// Approvals (CONTEXT.md, Approval; docs/adr/0018-production.md): a request for one named member's
// yes or no, kept as a record. Never inferred from chat, and never an AI agent's to give.
//
// - approval.request asks: a client member of the production's company who holds
//   portal.approvals approves a preview in the portal, or a team member who holds approval.decide
//   approves an internal step. Nobody is asked to approve their own request.
// - Only the approver named decides, once (the database holds that too, migration 0037).
// - Delivery waits for an approved preview (`requireApprovedPreview` in production.ts).
import type { Transaction } from "@basewyse/db";
import {
  APPROVAL_STATES,
  approval,
  asset,
  clientProjectAllows,
  membership,
  project,
  renderRunArchive,
  user,
} from "@basewyse/db/schema";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { holds } from "./access.ts";
import { Asset, loadAssets } from "./assets.ts";
import type { ApiContext } from "./context.ts";
import { refuseAgent } from "./documents.ts";
import { activeMember, portalProcedure, requirePermission, teamProcedure } from "./procedures.ts";
import { announceProduction, productionAccess } from "./production.ts";
import { defaultFileStore } from "./storage.ts";
import type { Caller } from "./work.ts";
import { announce } from "./work.ts";

/** Runs queries in the caller's workspace, scoped to them, as workspaceProcedure gives it. */
type InWorkspace = <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;

const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();

/** An approval a client can see, used for portal reads, decisions, and realtime delivery. */
export function approvalForClient(
  memberId: string | AnyPgColumn,
  companyId: string | AnyPgColumn | null,
) {
  return and(
    eq(approval.approverId, memberId),
    clientProjectAllows(memberId, companyId, approval.projectId),
  );
}

const ApprovalKind = z.enum(["preview", "step", "other"]);
const ApprovalStatus = z.enum(APPROVAL_STATES);
const ArchivedOutputLink = z.object({
  name: z.string(),
  url: z.url({ protocol: /^https?$/ }),
});

export const Approval = z.object({
  id: z.uuid(),
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  kind: ApprovalKind,
  title: z.string(),
  details: z.string(),
  asset: Asset.nullable(),
  /** A historical reference for approvals originally tied to a runner report. */
  renderRunId: z.uuid().nullable(),
  /** External output evidence from an archived report, available to authorized staff. */
  archivedOutputLinks: z.array(ArchivedOutputLink),
  archivedOutputAssets: z.array(Asset),
  linkUrl: z.string(),
  approver: z.object({ id: z.uuid(), name: z.string(), client: z.boolean() }),
  requestedBy: z.object({ id: z.uuid(), name: z.string() }),
  status: ApprovalStatus,
  note: z.string(),
  decidedAt: z.date().nullable(),
  createdAt: z.date(),
});
export type Approval = z.infer<typeof Approval>;

const PortalApproval = Approval.pick({
  id: true,
  project: true,
  kind: true,
  title: true,
  details: true,
  linkUrl: true,
  status: true,
  note: true,
  decidedAt: true,
  createdAt: true,
}).extend({
  asset: Asset.pick({
    id: true,
    kind: true,
    name: true,
    fileName: true,
    contentType: true,
    sizeBytes: true,
  }).nullable(),
});

/** A member's name on screen, as a column. */
const nameOf = (id: AnyPgColumn) =>
  sql<string>`(select coalesce(nullif(u.name, ''), split_part(u.email, '@', 1)) from ${membership} m join ${user} u on u.id = m.user_id where m.id = ${id})`;

/** Approvals matching `where`, pending first, newest first. */
export async function loadApprovals(tx: Transaction, where?: SQL): Promise<Array<Approval>> {
  const rows = await tx
    .select({
      row: approval,
      projectName: project.name,
      approverName: nameOf(approval.approverId),
      approverClient: sql<boolean>`(select m.client from ${membership} m where m.id = ${approval.approverId})`,
      requesterName: nameOf(approval.requestedById),
      archivedRunId: renderRunArchive.id,
      archivedOutputs: renderRunArchive.outputs,
    })
    .from(approval)
    .leftJoin(project, eq(project.id, approval.projectId))
    .leftJoin(
      renderRunArchive,
      and(
        eq(renderRunArchive.id, approval.renderRunId),
        eq(renderRunArchive.workspaceId, approval.workspaceId),
        eq(renderRunArchive.projectId, project.id),
        sql`(not ${project.nda} or staff_on_project(${project.id}))`,
      ),
    )
    .where(where)
    .orderBy(sql`(${approval.status} <> 'pending')`, desc(approval.createdAt))
    .limit(200);
  const assetIds = rows.flatMap((one) => (one.row.assetId ? [one.row.assetId] : []));
  const assets = assetIds.length > 0 ? await loadAssets(tx, inArray(asset.id, assetIds)) : [];
  const archivedRunIds = rows.flatMap((row) => (row.archivedRunId ? [row.archivedRunId] : []));
  const archivedAssets =
    archivedRunIds.length > 0
      ? await loadAssets(tx, inArray(asset.renderRunId, archivedRunIds))
      : [];
  return rows.map(
    ({
      row,
      projectName,
      approverName,
      approverClient,
      requesterName,
      archivedRunId,
      archivedOutputs,
    }) => ({
      id: row.id,
      project: row.projectId && projectName ? { id: row.projectId, name: projectName } : null,
      kind: row.kind,
      title: row.title,
      details: row.details,
      asset: assets.find((one) => one.id === row.assetId) ?? null,
      renderRunId: row.renderRunId,
      archivedOutputLinks: (archivedOutputs ?? []).flatMap((output) => {
        const link = ArchivedOutputLink.safeParse(output);
        return link.success ? [link.data] : [];
      }),
      archivedOutputAssets: archivedRunId
        ? archivedAssets.filter(
            (one) =>
              one.renderRunId === archivedRunId &&
              one.projectId === row.projectId &&
              one.id !== row.assetId,
          )
        : [],
      linkUrl: row.linkUrl,
      approver: { id: row.approverId, name: approverName, client: approverClient },
      requestedBy: { id: row.requestedById, name: requesterName },
      status: row.status,
      note: row.note,
      decidedAt: row.decidedAt,
      createdAt: row.createdAt,
    }),
  );
}

/** Pending approvals waiting on a member: their Inbox, or the portal's front page. */
export const pendingFor = (membershipId: string) =>
  and(eq(approval.approverId, membershipId), eq(approval.status, "pending"));

/** Checks who is asked may decide: the right kind of member, holding the right permission. */
async function checkApprover(
  tx: Transaction,
  caller: Caller,
  approverId: string,
  projectRow: typeof project.$inferSelect | null,
) {
  if (approverId === caller.membership.id) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Ask someone else: nobody approves their own request.",
    });
  }
  const [found] = await tx
    .select({
      id: membership.id,
      client: membership.client,
      companyId: membership.companyId,
      mayApprove: holds(membership.id, "approval.decide"),
      mayApproveInPortal: holds(membership.id, "portal.approvals"),
      maySeeProject: clientProjectAllows(
        membership.id,
        membership.companyId,
        projectRow?.id ?? null,
      ),
    })
    .from(membership)
    .where(and(activeMember, eq(membership.id, approverId)));
  if (!found) {
    throw new ORPCError("BAD_REQUEST", { message: "No such member to ask." });
  }
  if (found.client) {
    if (!found.maySeeProject) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose a client who can see this production.",
      });
    }
    if (!found.mayApproveInPortal) {
      throw new ORPCError("BAD_REQUEST", {
        message: "That client's roles do not let them approve: give them portal.approvals.",
      });
    }
    return found;
  }
  if (!found.mayApprove) {
    throw new ORPCError("BAD_REQUEST", {
      message: "That member cannot approve: they need the approval.decide permission.",
    });
  }
  return found;
}

/** Decides an approval as its approver: once, never for an agent. */
async function decide(
  context: ApiContext & Caller & { inWorkspace: InWorkspace },
  input: { id: string; decision: "approved" | "rejected"; note?: string },
) {
  await refuseAgent(context, "approve or reject anything");
  const visible = and(
    eq(approval.id, input.id),
    context.membership.client
      ? approvalForClient(context.membership.id, context.membership.companyId ?? null)
      : undefined,
  );
  const decided = await context.inWorkspace(async (tx) => {
    const [row] = await tx.select().from(approval).where(visible);
    if (!row) {
      throw new ORPCError("NOT_FOUND", { message: "No such approval." });
    }
    if (row.approverId !== context.membership.id) {
      throw new ORPCError("FORBIDDEN", {
        message: "Only the person it asks can decide it.",
      });
    }
    if (row.status !== "pending") {
      throw new ORPCError("CONFLICT", { message: `This approval is ${row.status} already.` });
    }
    const [updated] = await tx
      .update(approval)
      .set({ status: input.decision, note: input.note ?? "", decidedAt: new Date() })
      .where(and(visible, eq(approval.status, "pending")))
      .returning({ id: approval.id });
    if (!updated) {
      throw new ORPCError("CONFLICT", { message: "This approval already has a decision." });
    }
    return row;
  });
  if (decided.projectId) {
    await announceProduction(context, decided.projectId);
  }
  await announce(context, {
    type: "approval.changed",
    workspaceId: context.workspaceId,
    approvalId: input.id,
    to: Array.from(new Set([decided.requestedById, decided.approverId])),
  });
  const [one] = await context.inWorkspace((tx) => loadApprovals(tx, visible));
  if (!one) {
    throw new ORPCError("NOT_FOUND", { message: "No such approval." });
  }
  return one;
}

const Decision = z.object({
  id: z.uuid(),
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(2000).optional(),
});

export const approvalProcedures = {
  /** A production's approvals (`projectId`), or those the caller asked for or must answer. */
  list: teamProcedure
    .route({ method: "GET", path: "/approvals", summary: "List approvals" })
    .input(z.object({ projectId: z.uuid().optional() }))
    .output(z.array(Approval))
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        if (input.projectId) {
          await productionAccess(tx, context, input.projectId);
          return loadApprovals(tx, eq(approval.projectId, input.projectId));
        }
        return loadApprovals(
          tx,
          or(
            eq(approval.approverId, context.membership.id),
            eq(approval.requestedById, context.membership.id),
          ),
        );
      }),
    ),

  /**
   * Asks a named member to approve something (approval.request). A preview of a production goes
   * to a client of its company (who sees it in the portal) or to a team member who approves
   * internally; its asset is then shared with that client. AI agents may ask, never answer.
   */
  request: teamProcedure
    .route({ method: "POST", path: "/approvals", summary: "Ask for an approval" })
    .input(
      z.strictObject({
        projectId: z.uuid().nullable().optional(),
        kind: ApprovalKind.default("step"),
        title: z.string().trim().min(1).max(200),
        details: z.string().max(5000).optional(),
        assetId: z.uuid().nullable().optional(),
        linkUrl: z.union([z.url().max(1000), z.literal("")]).optional(),
        approverId: z.uuid(),
      }),
    )
    .output(Approval)
    .handler(async ({ input, context }) => {
      requirePermission(context, "approval.request");
      if (input.kind === "preview" && !input.projectId) {
        throw new ORPCError("BAD_REQUEST", { message: "A preview is of a production: give it." });
      }
      const made = await context.inWorkspace(async (tx) => {
        const access = input.projectId
          ? await productionAccess(tx, context, input.projectId)
          : null;
        const approver = await checkApprover(
          tx,
          context,
          input.approverId,
          access?.project ?? null,
        );
        if (input.assetId) {
          const [found] = await tx
            .select({ id: asset.id })
            .from(asset)
            .where(
              and(eq(asset.id, input.assetId), eq(asset.projectId, input.projectId ?? sql`null`)),
            );
          if (!found) {
            throw new ORPCError("BAD_REQUEST", { message: "No such asset on this production." });
          }
          if (approver.client) {
            // The client approves what they can see.
            await tx
              .update(asset)
              .set({ sharedWithClient: true })
              .where(eq(asset.id, input.assetId));
          }
        }
        const [row] = await tx
          .insert(approval)
          .values({
            workspaceId: context.workspaceId,
            projectId: input.projectId ?? null,
            kind: input.kind,
            title: input.title,
            details: input.details,
            assetId: input.assetId ?? null,
            linkUrl: input.linkUrl,
            approverId: input.approverId,
            requestedById: context.membership.id,
          })
          .returning({ id: approval.id });
        return { id: row.id };
      });
      if (input.projectId) {
        await announceProduction(context, input.projectId);
      }
      await announce(context, {
        type: "approval.changed",
        workspaceId: context.workspaceId,
        approvalId: made.id,
        to: [input.approverId],
      });
      const [one] = await context.inWorkspace((tx) => loadApprovals(tx, eq(approval.id, made.id)));
      return one;
    }),

  /** Approves or rejects, as the team member it names (approval.decide). Never an AI agent. */
  decide: teamProcedure
    .route({ method: "POST", path: "/approvals/{id}/decision", summary: "Approve or reject" })
    .input(Decision)
    .output(Approval)
    .handler(({ input, context }) => {
      requirePermission(context, "approval.decide");
      return decide(context, input);
    }),

  /** Withdraws a pending request: whoever asked, or the production's managers. */
  withdraw: teamProcedure
    .route({ method: "POST", path: "/approvals/{id}/withdraw", summary: "Withdraw a request" })
    .input(z.object({ id: z.uuid() }))
    .output(Approval)
    .handler(async ({ input, context }) => {
      const withdrawn = await context.inWorkspace(async (tx) => {
        const [row] = await tx.select().from(approval).where(eq(approval.id, input.id));
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such approval." });
        }
        const manages = row.projectId
          ? (await productionAccess(tx, context, row.projectId)).canManage
          : false;
        if (row.requestedById !== context.membership.id && !manages) {
          throw new ORPCError("FORBIDDEN", { message: "Only whoever asked can withdraw it." });
        }
        if (row.status !== "pending") {
          throw new ORPCError("CONFLICT", { message: `This approval is ${row.status} already.` });
        }
        const [updated] = await tx
          .update(approval)
          .set({ status: "withdrawn" })
          .where(and(eq(approval.id, input.id), eq(approval.status, "pending")))
          .returning({ id: approval.id });
        if (!updated) {
          throw new ORPCError("CONFLICT", { message: "This approval already has a decision." });
        }
        return row;
      });
      if (withdrawn.projectId) {
        await announceProduction(context, withdrawn.projectId);
      }
      await announce(context, {
        type: "approval.changed",
        workspaceId: context.workspaceId,
        approvalId: input.id,
        to: Array.from(new Set([withdrawn.requestedById, withdrawn.approverId])),
      });
      const [one] = await context.inWorkspace((tx) => loadApprovals(tx, eq(approval.id, input.id)));
      return one;
    }),
};

/** The portal's side: a client member's own approvals (portal.approvals). */
export const portalApprovalProcedures = {
  /** The approvals that name the caller, pending first. */
  list: portalProcedure
    .route({ method: "GET", path: "/portal/approvals", summary: "Your approvals" })
    .output(z.array(PortalApproval))
    .handler(async ({ context }) => {
      requirePermission(context, "portal.approvals");
      const rows = await context.inWorkspace((tx) =>
        loadApprovals(
          tx,
          approvalForClient(context.membership.id, context.membership.companyId ?? null),
        ),
      );
      return rows.map((one) => PortalApproval.parse(one));
    }),

  /** One of the caller's approvals. */
  get: portalProcedure
    .route({ method: "GET", path: "/portal/approvals/{id}", summary: "An approval" })
    .input(z.object({ id: z.uuid() }))
    .output(PortalApproval)
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.approvals");
      const [one] = await context.inWorkspace((tx) =>
        loadApprovals(
          tx,
          and(
            eq(approval.id, input.id),
            approvalForClient(context.membership.id, context.membership.companyId ?? null),
          ),
        ),
      );
      if (!one) {
        throw new ORPCError("NOT_FOUND", { message: "No such approval in this portal." });
      }
      return PortalApproval.parse(one);
    }),

  /** The file to look at before deciding. */
  file: portalProcedure
    .route({ method: "GET", path: "/portal/approvals/{id}/file", summary: "An approval's file" })
    .input(z.object({ id: z.uuid() }))
    .output(z.file())
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.approvals");
      const row = await context.inWorkspace(async (tx) => {
        const [found] = await tx
          .select({ asset })
          .from(approval)
          .innerJoin(
            asset,
            and(eq(asset.id, approval.assetId), eq(asset.projectId, approval.projectId)),
          )
          .where(
            and(
              eq(approval.id, input.id),
              approvalForClient(context.membership.id, context.membership.companyId ?? null),
              eq(asset.sharedWithClient, true),
              isNull(asset.archivedAt),
            ),
          );
        return found?.asset;
      });
      const bytes = row ? await fileStore(context).get(row.fileKey) : null;
      if (!row || !bytes) {
        throw new ORPCError("NOT_FOUND", { message: "This approval has no file to show." });
      }
      return new File([new Uint8Array(bytes)], row.fileName, { type: row.contentType });
    }),

  /** Approves or rejects, as the client member it names. Never an AI agent. */
  decide: portalProcedure
    .route({
      method: "POST",
      path: "/portal/approvals/{id}/decision",
      summary: "Approve or reject",
    })
    .input(Decision)
    .output(PortalApproval)
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.approvals");
      return PortalApproval.parse(await decide(context, input));
    }),
};
