import type { Transaction } from "@basewyse/db";
import { projectFile, projectMilestone, projectMilestoneKind } from "@basewyse/db/schema";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { can } from "./procedures.ts";
import type { Caller, projectAccess } from "./work.ts";

type ProjectAccess = Awaited<ReturnType<typeof projectAccess>>;

export const MilestoneKind = z.enum(projectMilestoneKind.enumValues);
export const ProjectMilestone = z.object({
  id: z.uuid(),
  kind: MilestoneKind,
  title: z.string(),
  description: z.string(),
  dueOn: z.string().nullable(),
  published: z.boolean(),
  completedAt: z.date().nullable(),
  createdAt: z.date(),
});

export const ProjectFile = z.object({
  id: z.uuid(),
  milestoneId: z.uuid().nullable(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  shared: z.boolean(),
  createdAt: z.date(),
});

export const projectDeliveryShape = {
  milestones: z.array(ProjectMilestone),
  files: z.array(ProjectFile),
};

export const teamDeliveryShape = {
  ...projectDeliveryShape,
  canManageMilestones: z.boolean(),
  canUploadFiles: z.boolean(),
  canShareFiles: z.boolean(),
  canShareDelivery: z.boolean(),
  deliveryUnderNda: z.boolean(),
};

export const fileMetadata = {
  id: projectFile.id,
  milestoneId: projectFile.milestoneId,
  fileName: projectFile.fileName,
  contentType: projectFile.contentType,
  sizeBytes: projectFile.sizeBytes,
  shared: projectFile.shared,
  createdAt: projectFile.createdAt,
};

export function deliveryAccess(caller: Caller, access: ProjectAccess) {
  const canReadDelivery = !access.row.nda || access.role !== null;
  const canReadFiles =
    canReadDelivery &&
    (can(caller, "file.view.all") || (access.role !== null && can(caller, "file.view.project")));
  return {
    canReadDelivery,
    canReadFiles,
    canManageMilestones: canReadDelivery && access.canManage && can(caller, "milestone.manage"),
    canUploadFiles: canReadFiles && can(caller, "file.upload"),
    canShareFiles: canReadFiles && access.canManage && can(caller, "file.share_client"),
    canShareDelivery: access.row.companyId !== null && !access.row.nda,
    deliveryUnderNda: access.row.nda,
  };
}

async function loadDelivery(
  tx: Transaction,
  projectId: string,
  options: { milestones: boolean; files: boolean },
) {
  return {
    milestones: options.milestones
      ? await tx
          .select({
            id: projectMilestone.id,
            kind: projectMilestone.kind,
            title: projectMilestone.title,
            description: projectMilestone.description,
            dueOn: projectMilestone.dueOn,
            published: projectMilestone.published,
            completedAt: projectMilestone.completedAt,
            createdAt: projectMilestone.createdAt,
          })
          .from(projectMilestone)
          .where(eq(projectMilestone.projectId, projectId))
          .orderBy(
            asc(projectMilestone.dueOn),
            asc(projectMilestone.createdAt),
            asc(projectMilestone.id),
          )
      : [],
    files: options.files
      ? await tx
          .select(fileMetadata)
          .from(projectFile)
          .where(eq(projectFile.projectId, projectId))
          .orderBy(desc(projectFile.createdAt), desc(projectFile.id))
      : [],
  };
}

export function loadPortalDelivery(tx: Transaction, caller: Caller, projectId: string) {
  return loadDelivery(tx, projectId, { milestones: true, files: can(caller, "portal.files.view") });
}

export async function loadTeamDelivery(tx: Transaction, caller: Caller, access: ProjectAccess) {
  const { canReadDelivery, canReadFiles, ...capabilities } = deliveryAccess(caller, access);
  return {
    ...capabilities,
    ...(await loadDelivery(tx, access.row.id, {
      milestones: canReadDelivery,
      files: canReadFiles,
    })),
  };
}
