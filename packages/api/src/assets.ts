// Assets (CONTEXT.md, Asset): the files productions use and make, in the file store (storage.ts),
// and the shared library of music, sound effects, fonts and footage with their licences.
//
// Who may do what:
// - Anyone who sees a production sees its assets, except on an NDA project: then only the people
//   on it, whatever else they may see. Row-level security holds that too (`asset_staff`).
// - asset.upload adds files to the productions they see; asset.library.manage keeps the library
//   and its licences. Whoever uploaded an asset, or manages the production, may change or archive it.
// - Clients see only the assets shared with them, in the portal.
import type { Transaction } from "@basewyse/db";
import { ASSET_KINDS, asset, membership, user } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { Day } from "./pipeline.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import { productionAccess } from "./production.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import type { Caller } from "./work.ts";
import { announce, displayName } from "./work.ts";

const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();

/** The largest file the API takes in one upload. Bigger renders are reported as links. */
export const MAX_ASSET_BYTES = 200_000_000;

export const AssetKind = z.enum(ASSET_KINDS);

export const Asset = z.object({
  id: z.uuid(),
  projectId: z.uuid().nullable(),
  kind: AssetKind,
  name: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  sharedWithClient: z.boolean(),
  source: z.string(),
  licence: z.string(),
  licenceUrl: z.string(),
  expiresOn: z.string().nullable(),
  /** Its licence has ended. */
  expired: z.boolean(),
  attribution: z.string(),
  /** The render run that made it, if a runner uploaded it. */
  renderRunId: z.uuid().nullable(),
  createdBy: z.object({ id: z.uuid(), name: z.string() }),
  createdAt: z.date(),
});
export type Asset = z.infer<typeof Asset>;

const Licence = {
  source: z.string().trim().max(200).optional(),
  licence: z.string().trim().max(200).optional(),
  licenceUrl: z.union([z.url().max(500), z.literal("")]).optional(),
  expiresOn: Day.nullable().optional(),
  attribution: z.string().trim().max(1000).optional(),
};

/** Assets matching `where`, not archived, newest first. */
export async function loadAssets(tx: Transaction, where?: SQL): Promise<Array<Asset>> {
  const rows = await tx
    .select({
      row: asset,
      byName: user.name,
      byEmail: user.email,
      expired: sql<boolean>`coalesce(${asset.expiresOn} < current_date, false)`,
    })
    .from(asset)
    .innerJoin(membership, eq(membership.id, asset.createdById))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(and(isNull(asset.archivedAt), where))
    .orderBy(desc(asset.createdAt), asc(asset.name))
    .limit(500);
  return rows.map(({ row, byName, byEmail, expired }) => ({
    id: row.id,
    projectId: row.projectId,
    kind: row.kind,
    name: row.name,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    sharedWithClient: row.sharedWithClient,
    source: row.source,
    licence: row.licence,
    licenceUrl: row.licenceUrl,
    expiresOn: row.expiresOn,
    expired,
    attribution: row.attribution,
    renderRunId: row.renderRunId,
    createdBy: { id: row.createdById, name: displayName(byName, byEmail) },
    createdAt: row.createdAt,
  }));
}

/** Stores an uploaded file and adds it as an asset. The caller has checked the permissions. */
export async function addAsset(
  context: Pick<ApiContext, "files"> & Caller,
  tx: Transaction,
  values: {
    projectId: string | null;
    file: File;
    kind?: z.infer<typeof AssetKind>;
    name?: string;
    sharedWithClient?: boolean;
    renderRunId?: string | null;
  } & Partial<Record<keyof typeof Licence, string | null>>,
) {
  const { file, ...rest } = values;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const key = newKey(context.workspaceId, "assets");
  await fileStore(context).put(key, bytes, file.type || "application/octet-stream");
  const [row] = await tx
    .insert(asset)
    .values({
      workspaceId: context.workspaceId,
      projectId: rest.projectId,
      kind: rest.kind ?? kindOf(file.type),
      name: rest.name?.trim() || file.name || "Untitled",
      fileKey: key,
      fileName: file.name || "file",
      contentType: file.type || "application/octet-stream",
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sharedWithClient: rest.sharedWithClient ?? false,
      source: rest.source ?? "",
      licence: rest.licence ?? "",
      licenceUrl: rest.licenceUrl ?? "",
      expiresOn: rest.expiresOn ?? null,
      attribution: rest.attribution ?? "",
      renderRunId: rest.renderRunId ?? null,
      createdById: context.membership.id,
    })
    .returning({ id: asset.id });
  return row.id;
}

/** A guess at an asset's kind from its type, when the uploader does not say. */
function kindOf(type: string): z.infer<typeof AssetKind> {
  if (type.startsWith("video/")) {
    return "video";
  }
  if (type.startsWith("audio/")) {
    return "audio";
  }
  if (type.startsWith("image/")) {
    return "image";
  }
  if (type.startsWith("font/")) {
    return "font";
  }
  return type === "application/pdf" ? "document" : "other";
}

/**
 * One asset the caller may see, and whether they may change it: its uploader, the production's
 * managers, or for the library asset.library.manage. NOT_FOUND when they may not see it.
 */
async function assetForCaller(tx: Transaction, caller: Caller, id: string) {
  const [row] = await tx
    .select()
    .from(asset)
    .where(and(eq(asset.id, id), isNull(asset.archivedAt)));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such asset." });
  }
  if (row.projectId) {
    const access = await productionAccess(tx, caller, row.projectId).catch(() => {
      throw new ORPCError("NOT_FOUND", { message: "No such asset." });
    });
    return { row, canChange: access.canManage || row.createdById === caller.membership.id };
  }
  requirePermission(caller, "production.view.project");
  return { row, canChange: can(caller, "asset.library.manage") };
}

export const assetProcedures = {
  /** A production's assets (`projectId`), or the shared library without it. */
  list: teamProcedure
    .route({ method: "GET", path: "/assets", summary: "List assets" })
    .input(z.object({ projectId: z.uuid().nullable().optional() }))
    .output(z.array(Asset))
    .handler(({ input, context }) => {
      requirePermission(context, "production.view.project");
      return context.inWorkspace(async (tx) => {
        if (input.projectId) {
          await productionAccess(tx, context, input.projectId);
          return loadAssets(tx, eq(asset.projectId, input.projectId));
        }
        return loadAssets(tx, isNull(asset.projectId));
      });
    }),

  /**
   * Uploads a file: to a production (`projectId`, asset.upload, as someone who sees it) or to the
   * library (no `projectId`, asset.library.manage), with its licence.
   */
  upload: teamProcedure
    .route({ method: "POST", path: "/assets", summary: "Upload an asset" })
    .input(
      z.object({
        projectId: z.uuid().nullable().optional(),
        file: z.file().max(MAX_ASSET_BYTES, "Assets are up to 200 MB in one upload."),
        kind: AssetKind.optional(),
        name: z.string().trim().max(200).optional(),
        sharedWithClient: z.boolean().optional(),
        ...Licence,
      }),
    )
    .output(Asset)
    .handler(async ({ input, context }) => {
      const projectId = input.projectId ?? null;
      requirePermission(context, projectId ? "asset.upload" : "asset.library.manage");
      if (!projectId && input.sharedWithClient) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Library assets are not shared with clients: add it to their production.",
        });
      }
      const made = await context.inWorkspace(async (tx) => {
        const companyId = projectId
          ? (await productionAccess(tx, context, projectId)).project.companyId
          : null;
        const id = await addAsset(context, tx, { ...input, projectId });
        const [one] = await loadAssets(tx, eq(asset.id, id));
        return { one, companyId };
      });
      if (projectId) {
        await announce(context, {
          type: "project.changed",
          workspaceId: context.workspaceId,
          projectId,
        });
      }
      return made.one;
    }),

  /** Changes an asset's name, kind, licence, or whether the client sees it. */
  update: teamProcedure
    .route({ method: "POST", path: "/assets/{id}", summary: "Change an asset" })
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(1).max(200).optional(),
        kind: AssetKind.optional(),
        sharedWithClient: z.boolean().optional(),
        ...Licence,
      }),
    )
    .output(Asset)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const { row, canChange } = await assetForCaller(tx, context, input.id);
        if (!canChange) {
          throw new ORPCError("FORBIDDEN", {
            message: row.projectId
              ? "Only whoever uploaded it, or the production's managers, can change it."
              : "You need the asset.library.manage permission for that.",
          });
        }
        if (!row.projectId && input.sharedWithClient) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Library assets are not shared with clients.",
          });
        }
        const { id, ...changes } = input;
        await tx.update(asset).set(changes).where(eq(asset.id, id));
        const [one] = await loadAssets(tx, eq(asset.id, id));
        return one;
      }),
    ),

  /** Archives an asset: it leaves every list, and its file stays in the store. */
  archive: teamProcedure
    .route({ method: "POST", path: "/assets/{id}/archive", summary: "Archive an asset" })
    .input(z.object({ id: z.uuid() }))
    .output(z.object({ id: z.uuid() }))
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const { canChange } = await assetForCaller(tx, context, input.id);
        if (!canChange) {
          throw new ORPCError("FORBIDDEN", { message: "You cannot archive this asset." });
        }
        await tx.update(asset).set({ archivedAt: new Date() }).where(eq(asset.id, input.id));
        return { id: input.id };
      }),
    ),

  /** An asset's file. */
  file: teamProcedure
    .route({ method: "GET", path: "/assets/{id}/file", summary: "Download an asset" })
    .input(z.object({ id: z.uuid() }))
    .output(z.file())
    .handler(async ({ input, context }) => {
      const { row } = await context.inWorkspace((tx) => assetForCaller(tx, context, input.id));
      const bytes = await fileStore(context).get(row.fileKey);
      if (!bytes) {
        throw new ORPCError("NOT_FOUND", {
          message: "This asset's file is missing from the store.",
        });
      }
      return new File([new Uint8Array(bytes)], row.fileName, { type: row.contentType });
    }),
};
