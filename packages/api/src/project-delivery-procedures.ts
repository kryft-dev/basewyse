import type { Transaction } from "@basewyse/db";
import { projectFile, projectMilestone } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { portalProcedure, requirePermission, teamProcedure } from "./procedures.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import {
  deliveryAccess,
  fileMetadata,
  MilestoneKind,
  ProjectFile,
  ProjectMilestone,
} from "./project-delivery.ts";
import { projectAccess } from "./work.ts";
import type { Caller } from "./work.ts";

const MilestoneFields = z.object({
  kind: MilestoneKind,
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional(),
  dueOn: z.iso.date().nullable().optional(),
  published: z.boolean().optional(),
  completed: z.boolean().optional(),
});

const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();
const missingFile = () => new ORPCError("NOT_FOUND", { message: "No such project file." });
const missingMilestone = () => new ORPCError("NOT_FOUND", { message: "No such milestone." });

function requireClientProject(capabilities: ReturnType<typeof deliveryAccess>) {
  if (!capabilities.canShareDelivery) {
    throw new ORPCError("BAD_REQUEST", {
      message: capabilities.deliveryUnderNda
        ? "Delivery records under an NDA are private to the project team."
        : "The project needs a client company before sharing.",
    });
  }
}

async function requireMilestoneManagement(
  tx: Transaction,
  caller: Caller,
  projectId: string,
  publish?: boolean,
) {
  const access = deliveryAccess(caller, await projectAccess(tx, caller, projectId));
  if (!access.canManageMilestones) {
    throw new ORPCError("FORBIDDEN", { message: "You cannot manage milestones on this project." });
  }
  if (publish) {
    requireClientProject(access);
  }
}

export const projectMilestoneProcedures = {
  create: teamProcedure
    .route({
      method: "POST",
      path: "/projects/{projectId}/milestones",
      summary: "Add a project milestone",
    })
    .input(MilestoneFields.extend({ projectId: z.uuid() }))
    .output(ProjectMilestone)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const { completed, ...fields } = input;
        await requireMilestoneManagement(tx, context, input.projectId, input.published);
        const [row] = await tx
          .insert(projectMilestone)
          .values({
            ...fields,
            workspaceId: context.workspaceId,
            completedAt: completed ? new Date() : null,
          })
          .returning();
        return row;
      }),
    ),

  update: teamProcedure
    .route({
      method: "POST",
      path: "/project-milestones/{id}",
      summary: "Update a project milestone",
    })
    .input(MilestoneFields.partial().extend({ id: z.uuid() }))
    .output(ProjectMilestone)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const { id, completed, ...fields } = input;
        const [row] = await tx.select().from(projectMilestone).where(eq(projectMilestone.id, id));
        if (!row) {
          throw missingMilestone();
        }
        await requireMilestoneManagement(tx, context, row.projectId, input.published);
        const completedAt = completed
          ? sql`coalesce(${projectMilestone.completedAt}, now())`
          : null;
        const changes = {
          ...fields,
          completedAt: completed === undefined ? undefined : completedAt,
        };
        if (Object.values(changes).every((value) => value === undefined)) {
          return row;
        }
        const [updated] = await tx
          .update(projectMilestone)
          .set(changes)
          .where(eq(projectMilestone.id, id))
          .returning();
        if (!updated) {
          throw missingMilestone();
        }
        return updated;
      }),
    ),
};

async function downloadableFile(
  context: Pick<ApiContext, "files">,
  row: typeof projectFile.$inferSelect,
) {
  const bytes = await fileStore(context).get(row.fileKey);
  if (!bytes) {
    throw missingFile();
  }
  return new File([new Uint8Array(bytes)], row.fileName, { type: row.contentType });
}

export const projectFileProcedures = {
  upload: teamProcedure
    .route({
      method: "POST",
      path: "/projects/{projectId}/files",
      summary: "Upload a project file",
    })
    .input(
      z.object({
        projectId: z.uuid(),
        file: z.file().max(25_000_000, "Project files are up to 25 MB."),
        milestoneId: z.uuid().nullable().optional(),
        shared: z.boolean().optional(),
      }),
    )
    .output(ProjectFile)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const { projectId, milestoneId, file, shared } = input;
        const access = deliveryAccess(context, await projectAccess(tx, context, projectId));
        if (!access.canUploadFiles || (shared && !access.canShareFiles)) {
          throw new ORPCError("FORBIDDEN", {
            message: "You cannot upload or share files with these settings.",
          });
        }
        if (shared) {
          requireClientProject(access);
        }
        if (milestoneId) {
          const [milestone] = await tx
            .select({ id: projectMilestone.id })
            .from(projectMilestone)
            .where(
              and(eq(projectMilestone.id, milestoneId), eq(projectMilestone.projectId, projectId)),
            );
          if (!milestone) {
            throw missingMilestone();
          }
        }
        const key = newKey(context.workspaceId, "project_files");
        const contentType = file.type || "application/octet-stream";
        const bytes = new Uint8Array(await file.arrayBuffer());
        const [row] = await tx
          .insert(projectFile)
          .values({
            workspaceId: context.workspaceId,
            projectId,
            milestoneId,
            fileKey: key,
            fileName: file.name || "file",
            contentType,
            sizeBytes: bytes.length,
            shared,
            createdById: context.membership.id,
          })
          .returning(fileMetadata);
        await fileStore(context).put(key, bytes, contentType);
        return row;
      }),
    ),

  setShared: teamProcedure
    .route({
      method: "POST",
      path: "/project-files/{id}/sharing",
      summary: "Change project file sharing",
    })
    .input(z.object({ id: z.uuid(), shared: z.boolean() }))
    .output(ProjectFile)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const [row] = await tx.select().from(projectFile).where(eq(projectFile.id, input.id));
        if (!row) {
          throw missingFile();
        }
        const access = deliveryAccess(context, await projectAccess(tx, context, row.projectId));
        if (!access.canShareFiles) {
          throw new ORPCError("FORBIDDEN", { message: "You cannot share files on this project." });
        }
        if (input.shared) {
          requireClientProject(access);
        }
        const [updated] = await tx
          .update(projectFile)
          .set({ shared: input.shared })
          .where(eq(projectFile.id, input.id))
          .returning(fileMetadata);
        if (!updated) {
          throw missingFile();
        }
        return updated;
      }),
    ),

  download: teamProcedure
    .route({ method: "GET", path: "/project-files/{id}", summary: "Download a project file" })
    .input(z.object({ id: z.uuid() }))
    .output(z.file())
    .handler(async ({ input, context }) => {
      const row = await context.inWorkspace(async (tx) => {
        const [found] = await tx.select().from(projectFile).where(eq(projectFile.id, input.id));
        if (
          !found ||
          !deliveryAccess(context, await projectAccess(tx, context, found.projectId)).canReadFiles
        ) {
          throw missingFile();
        }
        return found;
      });
      return downloadableFile(context, row);
    }),
};

export const portalProjectFile = portalProcedure
  .route({
    method: "GET",
    path: "/portal/project-files/{id}",
    summary: "Download a shared project file",
  })
  .input(z.object({ id: z.uuid() }))
  .output(z.file())
  .handler(async ({ input, context }) => {
    requirePermission(context, "portal.projects");
    requirePermission(context, "portal.files.view");
    const [row] = await context.inWorkspace((tx) =>
      tx
        .select()
        .from(projectFile)
        .where(and(eq(projectFile.id, input.id), eq(projectFile.shared, true))),
    );
    if (!row) {
      throw missingFile();
    }
    return downloadableFile(context, row);
  });
