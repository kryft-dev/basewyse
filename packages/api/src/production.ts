// Production (CONTEXT.md, Production; docs/adr/0018-production.md): projects that make media,
// with a format, deliverables and stages from brief to delivery.
//
// Who may do what (docs/adr/0014-roles-and-permissions.md):
// - production.view.all sees every production; production.view.project the ones they are on.
//   Either way they must see the project too (work.ts, `projectAccess`).
// - production.manage sets a production up: format, brief, deliverables, stage and the NDA flag.
//   A project's managers may too, if they see productions at all.
// Clients never come through here: the portal shows them their own productions (portal.ts).
import type { Transaction } from "@basewyse/db";
import {
  approval,
  company,
  deliverable,
  PRODUCTION_FORMATS,
  PRODUCTION_STAGES,
  production,
  project,
  projectMember,
} from "@basewyse/db/schema";
import type { ProductionStage } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { BrandKit, loadBrandKit } from "./brand-kits.ts";
import { createProjectChannels } from "./channels.ts";
import type { ApiContext } from "./context.ts";
import { Day } from "./pipeline.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { announce, clientsOf, CompanyRef, Name, projectAccess } from "./work.ts";

export const ProductionFormat = z.enum(PRODUCTION_FORMATS);
export const ProductionStageSchema = z.enum(PRODUCTION_STAGES);

export const Deliverable = z.object({
  id: z.uuid(),
  name: z.string(),
  aspectRatio: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  /** May use {project}, {variant}, {date} and {version}. */
  fileNamePattern: z.string(),
  /** The pattern filled in for today, version 1: what the runner should name the file. */
  fileName: z.string(),
});

export const ProductionSummary = z.object({
  projectId: z.uuid(),
  name: z.string(),
  company: CompanyRef.nullable(),
  format: ProductionFormat,
  stage: ProductionStageSchema,
  endClient: z.string(),
  dueOn: z.string().nullable(),
  nda: z.boolean(),
  status: z.enum(["active", "on_hold", "done"]),
});
export type ProductionSummary = z.infer<typeof ProductionSummary>;

const AspectRatio = z
  .string()
  .trim()
  .regex(/^[1-9]\d{0,2}:[1-9]\d{0,2}$/, { message: "Give the aspect ratio as 9:16, 4:5 or 16:9." });
const Pixels = z.number().int().min(16).max(16_384);
const Pattern = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[\w{}.\- ]+$/, {
    message:
      "A file name may use letters, digits, -, _, ., spaces and {project} {variant} {date} {version}.",
  });

const DeliverableInput = z.object({
  name: Name,
  aspectRatio: AspectRatio,
  width: Pixels,
  height: Pixels,
  fileNamePattern: Pattern.optional(),
});

/** The deliverables a new production starts with: a reel and a feed post. */
export const STARTER_DELIVERABLES: Array<z.infer<typeof DeliverableInput>> = [
  { name: "Reel", aspectRatio: "9:16", width: 1080, height: 1920 },
  { name: "Feed", aspectRatio: "4:5", width: 1080, height: 1350 },
];

/** A name as part of a file name: lower case, words joined by dashes. */
const slug = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")
    .slice(0, 60) || "untitled";

/** A deliverable's file name: its pattern filled in. */
export function fileNameFor(
  pattern: string,
  values: { project: string; variant: string; day: string; version?: number },
) {
  return pattern
    .replaceAll("{project}", slug(values.project))
    .replaceAll("{variant}", slug(values.variant))
    .replaceAll("{date}", values.day)
    .replaceAll("{version}", `v${values.version ?? 1}`);
}

// ---------------------------------------------------------------------------------------------
// Access

export interface ProductionAccess {
  row: typeof production.$inferSelect;
  project: typeof project.$inferSelect;
  /** The caller is on the project. */
  onIt: boolean;
  canManage: boolean;
}

/**
 * What the caller may do on a production. NOT_FOUND when they may not see it: not a production,
 * a project they cannot see, or one they are not on without production.view.all.
 */
export async function productionAccess(
  tx: Transaction,
  caller: Caller,
  projectId: string,
): Promise<ProductionAccess> {
  const notFound = new ORPCError("NOT_FOUND", { message: "No such production in this workspace." });
  const access = await projectAccess(tx, caller, projectId).catch((error: unknown) => {
    throw error instanceof ORPCError && error.code === "NOT_FOUND" ? notFound : error;
  });
  const [row] = await tx.select().from(production).where(eq(production.projectId, projectId));
  const onIt = access.role !== null;
  if (
    !row ||
    !(can(caller, "production.view.all") || (onIt && can(caller, "production.view.project")))
  ) {
    throw notFound;
  }
  return {
    row,
    project: access.row,
    onIt,
    canManage:
      can(caller, "production.manage") ||
      (access.canManage && can(caller, "production.view.project")),
  };
}

/** Refuses unless the caller may set the production up. */
export function requireManage(access: ProductionAccess) {
  if (!access.canManage) {
    throw new ORPCError("FORBIDDEN", {
      message: "You need the production.manage permission, or to manage the project, for that.",
      data: { permission: "production.manage" },
    });
  }
}

/** Productions matching `where` that the caller sees, running ones first. */
export async function loadProductions(tx: Transaction, caller: Caller, where?: SQL) {
  const rows = await tx
    .select({
      projectId: production.projectId,
      name: project.name,
      companyId: company.id,
      companyName: company.name,
      format: production.format,
      stage: production.stage,
      endClient: production.endClient,
      dueOn: production.dueOn,
      nda: project.nda,
      status: project.status,
    })
    .from(production)
    .innerJoin(project, eq(project.id, production.projectId))
    .leftJoin(company, eq(company.id, project.companyId))
    .leftJoin(
      projectMember,
      and(
        eq(projectMember.projectId, project.id),
        eq(projectMember.membershipId, caller.membership.id),
      ),
    )
    .where(
      and(
        caller.membership.client || can(caller, "production.view.all")
          ? undefined
          : isNotNull(projectMember.role),
        where,
      ),
    )
    .orderBy(asc(project.status), sql`${production.dueOn} asc nulls last`, asc(project.name));
  return rows.map(({ companyId, companyName, ...row }): ProductionSummary => ({
    ...row,
    company: companyId && companyName ? { id: companyId, name: companyName } : null,
  }));
}

/** A production's deliverables, in order, with today's file names. */
export async function loadDeliverables(tx: Transaction, projectId: string, projectName: string) {
  const [{ day }] = await tx.execute<{ day: string }>(sql`select current_date::text as day`);
  const rows = await tx
    .select()
    .from(deliverable)
    .where(eq(deliverable.projectId, projectId))
    .orderBy(asc(deliverable.position), asc(deliverable.createdAt));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    aspectRatio: row.aspectRatio,
    width: row.width,
    height: row.height,
    fileNamePattern: row.fileNamePattern,
    fileName: fileNameFor(row.fileNamePattern, { project: projectName, variant: row.name, day }),
  }));
}

/** Tells the production's people, and its company's client members, that it changed. */
export async function announceProduction(
  context: ApiContext & Caller,
  projectId: string,
  companyId: string | null,
) {
  const clients = await context.database.withWorkspace(context.workspaceId, (tx) =>
    clientsOf(tx, companyId),
  );
  await announce(context, { type: "project.changed", workspaceId: context.workspaceId, projectId });
  if (clients.length > 0) {
    await announce(context, {
      type: "project.changed",
      workspaceId: context.workspaceId,
      projectId,
      to: clients,
    });
  }
}

export const ProductionPage = ProductionSummary.extend({
  brief: z.string(),
  deliverables: z.array(Deliverable),
  /** The company's brand kit, for everyone on it and the AI agents working on it. */
  brandKit: BrandKit.nullable(),
  canManage: z.boolean(),
});

const productionInput = {
  format: ProductionFormat.optional(),
  brief: z.string().max(20_000).optional(),
  endClient: z.string().trim().max(120).optional(),
  dueOn: Day.nullable().optional(),
  nda: z.boolean().optional(),
};

/** A production as its page shows it. */
export async function productionPage(tx: Transaction, caller: Caller, projectId: string) {
  const access = await productionAccess(tx, caller, projectId);
  const [summary] = await loadProductions(tx, caller, eq(production.projectId, projectId));
  return {
    ...summary,
    brief: access.row.brief,
    deliverables: await loadDeliverables(tx, projectId, access.project.name),
    brandKit: access.project.companyId ? await loadBrandKit(tx, access.project.companyId) : null,
    canManage: access.canManage,
  };
}

/**
 * The approved preview a final render goes ahead on, newest first. CONFLICT without one: the
 * client (or, internally, someone who may approve) must approve a preview first.
 */
export async function requireApprovedPreview(tx: Transaction, projectId: string) {
  const [found] = await tx
    .select({ id: approval.id })
    .from(approval)
    .where(
      and(
        eq(approval.projectId, projectId),
        eq(approval.kind, "preview"),
        eq(approval.status, "approved"),
      ),
    )
    .orderBy(desc(approval.decidedAt))
    .limit(1);
  if (!found) {
    throw new ORPCError("CONFLICT", {
      message: "A final render waits for an approved preview: ask for the approval first.",
      data: { needs: "approval" },
    });
  }
  return found.id;
}

/** Stages from the final render on wait for an approved preview. */
const GATED: ReadonlySet<ProductionStage> = new Set(["final_render", "delivered"]);

export const productionCoreProcedures = {
  /** The productions the caller sees: every one with production.view.all, else the ones they are on. */
  list: teamProcedure
    .route({ method: "GET", path: "/productions", summary: "List productions" })
    .output(z.array(ProductionSummary))
    .handler(({ context }) => {
      requirePermission(context, "production.view.project");
      return context.inWorkspace((tx) => loadProductions(tx, context));
    }),

  /**
   * Starts a production: on a project that exists (`projectId`), or on a new project for a company
   * (`name`, `companyId`) with the caller managing it. Starts with a reel and a feed deliverable
   * unless `deliverables` says otherwise.
   */
  create: teamProcedure
    .route({ method: "POST", path: "/productions", summary: "Start a production" })
    .input(
      z.object({
        projectId: z.uuid().optional(),
        name: Name.optional(),
        companyId: z.uuid().nullable().optional(),
        ...productionInput,
        deliverables: z.array(DeliverableInput).max(20).optional(),
      }),
    )
    .output(z.object({ projectId: z.uuid() }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "production.view.project");
      // As the server's own work once the permissions are checked: a member who sees only the
      // projects they are on could not otherwise read back a project before they are on it.
      const made = await context.database.withWorkspace(
        context.workspaceId,
        async (tx) => {
          let projectId = input.projectId;
          if (projectId) {
            const access = await projectAccess(tx, context, projectId);
            if (!access.canManage && !can(context, "production.manage")) {
              throw new ORPCError("FORBIDDEN", {
                message: "Only the project's managers can make it a production.",
              });
            }
          } else {
            requirePermission(context, "project.create");
            if (!input.name) {
              throw new ORPCError("BAD_REQUEST", { message: "Name the production's project." });
            }
            if (input.companyId) {
              const [found] = await tx
                .select({ id: company.id })
                .from(company)
                .where(eq(company.id, input.companyId));
              if (!found) {
                throw new ORPCError("BAD_REQUEST", {
                  message: "No such company in this workspace.",
                });
              }
            }
            const [row] = await tx
              .insert(project)
              .values({
                workspaceId: context.workspaceId,
                companyId: input.companyId ?? null,
                name: input.name,
                createdById: context.membership.id,
              })
              .returning({ id: project.id });
            projectId = row.id;
            await tx.insert(projectMember).values({
              workspaceId: context.workspaceId,
              projectId,
              membershipId: context.membership.id,
              role: "manager",
            });
            await createProjectChannels(tx, context, {
              id: projectId,
              companyId: input.companyId ?? null,
            });
          }
          const [exists] = await tx
            .select({ id: production.projectId })
            .from(production)
            .where(eq(production.projectId, projectId));
          if (exists) {
            throw new ORPCError("CONFLICT", { message: "That project is a production already." });
          }
          await tx.insert(production).values({
            projectId,
            workspaceId: context.workspaceId,
            format: input.format,
            brief: input.brief,
            endClient: input.endClient,
            dueOn: input.dueOn ?? null,
            createdById: context.membership.id,
          });
          if (input.nda !== undefined) {
            await tx.update(project).set({ nda: input.nda }).where(eq(project.id, projectId));
          }
          const deliverables = input.deliverables ?? STARTER_DELIVERABLES;
          if (deliverables.length > 0) {
            await tx.insert(deliverable).values(
              deliverables.map((one, position) => ({
                workspaceId: context.workspaceId,
                projectId,
                position,
                ...one,
              })),
            );
          }
          const [row] = await tx
            .select({ companyId: project.companyId })
            .from(project)
            .where(eq(project.id, projectId));
          return { projectId, companyId: row.companyId };
        },
        { membershipId: context.membership.id },
      );
      await announceProduction(context, made.projectId, made.companyId);
      return { projectId: made.projectId };
    }),

  /** One production: its brief, stage and deliverables. */
  get: teamProcedure
    .route({ method: "GET", path: "/productions/{projectId}", summary: "A production" })
    .input(z.object({ projectId: z.uuid() }))
    .output(ProductionPage)
    .handler(({ input, context }) =>
      context.inWorkspace((tx) => productionPage(tx, context, input.projectId)),
    ),

  /** Moves a production to a stage, forwards or back; the final render waits for an approved preview. */
  setStage: teamProcedure
    .route({
      method: "POST",
      path: "/productions/{projectId}/stage",
      summary: "Move a production to a stage",
    })
    .input(z.object({ projectId: z.uuid(), stage: ProductionStageSchema }))
    .output(z.object({ projectId: z.uuid(), stage: ProductionStageSchema }))
    .handler(async ({ input, context }) => {
      const companyId = await context.inWorkspace(async (tx) => {
        const access = await productionAccess(tx, context, input.projectId);
        requireManage(access);
        if (GATED.has(input.stage)) {
          await requireApprovedPreview(tx, input.projectId);
        }
        await tx
          .update(production)
          .set({ stage: input.stage })
          .where(eq(production.projectId, input.projectId));
        return access.project.companyId;
      });
      await announceProduction(context, input.projectId, companyId);
      return input;
    }),

  /** Changes a production's format, brief, end client, due day or NDA flag. */
  update: teamProcedure
    .route({ method: "POST", path: "/productions/{projectId}", summary: "Change a production" })
    .input(z.object({ projectId: z.uuid(), ...productionInput }))
    .output(z.object({ projectId: z.uuid() }))
    .handler(async ({ input, context }) => {
      const companyId = await context.inWorkspace(async (tx) => {
        const access = await productionAccess(tx, context, input.projectId);
        requireManage(access);
        const { projectId, nda, ...changes } = input;
        if (Object.values(changes).some((value) => value !== undefined)) {
          await tx.update(production).set(changes).where(eq(production.projectId, projectId));
        }
        if (nda !== undefined) {
          await tx.update(project).set({ nda }).where(eq(project.id, projectId));
        }
        return access.project.companyId;
      });
      await announceProduction(context, input.projectId, companyId);
      return { projectId: input.projectId };
    }),

  /** Adds a deliverable. */
  addDeliverable: teamProcedure
    .route({
      method: "POST",
      path: "/productions/{projectId}/deliverables",
      summary: "Add a deliverable",
    })
    .input(DeliverableInput.extend({ projectId: z.uuid() }))
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      const made = await context.inWorkspace(async (tx) => {
        const access = await productionAccess(tx, context, input.projectId);
        requireManage(access);
        const [{ next }] = await tx
          .select({ next: sql<number>`coalesce(max(${deliverable.position}) + 1, 0)::int` })
          .from(deliverable)
          .where(eq(deliverable.projectId, input.projectId));
        const [row] = await tx
          .insert(deliverable)
          .values({ workspaceId: context.workspaceId, position: next, ...input })
          .returning({ id: deliverable.id });
        return { id: row.id, companyId: access.project.companyId };
      });
      await announceProduction(context, input.projectId, made.companyId);
      return { id: made.id };
    }),

  /** Changes a deliverable. */
  updateDeliverable: teamProcedure
    .route({ method: "POST", path: "/deliverables/{id}", summary: "Change a deliverable" })
    .input(DeliverableInput.partial().extend({ id: z.uuid() }))
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      const projectId = await context.inWorkspace(async (tx) => {
        const [row] = await tx.select().from(deliverable).where(eq(deliverable.id, input.id));
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such deliverable." });
        }
        requireManage(await productionAccess(tx, context, row.projectId));
        const { id, ...changes } = input;
        await tx.update(deliverable).set(changes).where(eq(deliverable.id, id));
        return row.projectId;
      });
      await announce(context, {
        type: "project.changed",
        workspaceId: context.workspaceId,
        projectId,
      });
      return { id: input.id };
    }),

  /** Removes a deliverable. */
  removeDeliverable: teamProcedure
    .route({ method: "DELETE", path: "/deliverables/{id}", summary: "Remove a deliverable" })
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ id: z.uuid() }))
    .handler(async ({ input, context }) => {
      const projectId = await context.inWorkspace(async (tx) => {
        const [row] = await tx.select().from(deliverable).where(eq(deliverable.id, input.id));
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such deliverable." });
        }
        requireManage(await productionAccess(tx, context, row.projectId));
        await tx.delete(deliverable).where(eq(deliverable.id, input.id));
        return row.projectId;
      });
      await announce(context, {
        type: "project.changed",
        workspaceId: context.workspaceId,
        projectId,
      });
      return { id: input.id };
    }),
};
