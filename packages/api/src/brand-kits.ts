// Brand kits (CONTEXT.md, Brand kit): each company's colours, fonts, logo and the rules its work
// must keep. They show on every production for the company, and an AI agent working on one reads
// them with `brandKit.get` (or inside `production.get`), so the rules reach it as data.
//
// Who may do what: anyone who sees productions or companies reads them; brandkit.manage changes
// them. Clients see their own company's kit in the portal.
import type { Transaction } from "@basewyse/db";
import { brandKit, company } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import { announce } from "./work.ts";

const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();

const Hex = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, { message: "Give each colour as #rrggbb." });
const Line = z.string().trim().min(1).max(300);

export const BrandKit = z.object({
  companyId: z.uuid(),
  companyName: z.string(),
  colours: z.array(z.object({ name: z.string(), hex: z.string() })),
  fonts: z.array(z.object({ name: z.string(), use: z.string() })),
  /** What the work must do, such as "Navy and cyan only". */
  dos: z.array(z.string()),
  /** What it must never do, such as "No prices anywhere". */
  donts: z.array(z.string()),
  notes: z.string(),
  /** The logo's file name and type, fetched with `brandKit.logo`; null without one. */
  logo: z.object({ name: z.string(), type: z.string() }).nullable(),
  updatedAt: z.date().nullable(),
});
export type BrandKit = z.infer<typeof BrandKit>;

const LOGO_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);

/** A company's kit, or an empty one when nobody has filled it in. NOT_FOUND for no such company. */
export async function loadBrandKit(tx: Transaction, companyId: string): Promise<BrandKit> {
  const [found] = await tx
    .select({ name: company.name, kit: brandKit })
    .from(company)
    .leftJoin(brandKit, eq(brandKit.companyId, company.id))
    .where(eq(company.id, companyId));
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such company in this workspace." });
  }
  const kit = found.kit;
  return {
    companyId,
    companyName: found.name,
    colours: kit?.colours ?? [],
    fonts: kit?.fonts ?? [],
    dos: kit?.dos ?? [],
    donts: kit?.donts ?? [],
    notes: kit?.notes ?? "",
    logo:
      kit?.logoKey && kit.logoName && kit.logoType
        ? { name: kit.logoName, type: kit.logoType }
        : null,
    updatedAt: kit?.updatedAt ?? null,
  };
}

const READERS = ["production.view.project", "company.view.all", "brandkit.manage"] as const;

export const brandKitProcedures = {
  /** A company's brand kit. For anyone who sees productions or companies, and AI agents with them. */
  get: teamProcedure
    .route({ method: "GET", path: "/companies/{companyId}/brand-kit", summary: "A brand kit" })
    .input(z.object({ companyId: z.uuid() }))
    .output(BrandKit)
    .handler(({ input, context }) => {
      requireAny(context, READERS);
      return context.inWorkspace((tx) => loadBrandKit(tx, input.companyId));
    }),

  /** Fills in a company's brand kit; the lists replace what was there. Needs brandkit.manage. */
  save: teamProcedure
    .route({
      method: "POST",
      path: "/companies/{companyId}/brand-kit",
      summary: "Change a brand kit",
    })
    .input(
      z.object({
        companyId: z.uuid(),
        colours: z
          .array(z.object({ name: z.string().trim().max(60), hex: Hex }))
          .max(24)
          .optional(),
        fonts: z
          .array(
            z.object({ name: z.string().trim().min(1).max(80), use: z.string().trim().max(80) }),
          )
          .max(12)
          .optional(),
        dos: z.array(Line).max(40).optional(),
        donts: z.array(Line).max(40).optional(),
        notes: z.string().max(10_000).optional(),
      }),
    )
    .output(BrandKit)
    .handler(async ({ input, context }) => {
      requirePermission(context, "brandkit.manage");
      const kit = await context.inWorkspace(async (tx) => {
        await loadBrandKit(tx, input.companyId);
        const { companyId, ...changes } = input;
        await tx
          .insert(brandKit)
          .values({
            companyId,
            workspaceId: context.workspaceId,
            updatedById: context.membership.id,
            ...changes,
          })
          .onConflictDoUpdate({
            target: brandKit.companyId,
            set: { ...changes, updatedById: context.membership.id, updatedAt: new Date() },
          });
        return loadBrandKit(tx, companyId);
      });
      await announce(context, {
        type: "company.changed",
        workspaceId: context.workspaceId,
        companyId: input.companyId,
      });
      return kit;
    }),

  /** Puts a logo on a company's brand kit: PNG, JPEG, WebP or SVG, up to 5 MB. */
  uploadLogo: teamProcedure
    .route({
      method: "POST",
      path: "/companies/{companyId}/brand-kit/logo",
      summary: "Upload a brand kit's logo",
    })
    .input(
      z.object({ companyId: z.uuid(), file: z.file().max(5_000_000, "Logos are up to 5 MB.") }),
    )
    .output(BrandKit)
    .handler(async ({ input, context }) => {
      requirePermission(context, "brandkit.manage");
      if (!LOGO_TYPES.has(input.file.type)) {
        throw new ORPCError("BAD_REQUEST", { message: "Give the logo as PNG, JPEG, WebP or SVG." });
      }
      const bytes = new Uint8Array(await input.file.arrayBuffer());
      const key = newKey(context.workspaceId, "brand");
      await fileStore(context).put(key, bytes, input.file.type);
      return context.inWorkspace(async (tx) => {
        await loadBrandKit(tx, input.companyId);
        const logo = {
          logoKey: key,
          logoName: input.file.name || "logo",
          logoType: input.file.type,
        };
        await tx
          .insert(brandKit)
          .values({
            companyId: input.companyId,
            workspaceId: context.workspaceId,
            updatedById: context.membership.id,
            ...logo,
          })
          .onConflictDoUpdate({
            target: brandKit.companyId,
            set: { ...logo, updatedById: context.membership.id, updatedAt: new Date() },
          });
        return loadBrandKit(tx, input.companyId);
      });
    }),

  /** A brand kit's logo file. */
  logo: teamProcedure
    .route({
      method: "GET",
      path: "/companies/{companyId}/brand-kit/logo",
      summary: "A brand kit's logo",
    })
    .input(z.object({ companyId: z.uuid() }))
    .output(z.file())
    .handler(async ({ input, context }) => {
      requireAny(context, READERS);
      const [row] = await context.inWorkspace((tx) =>
        tx.select().from(brandKit).where(eq(brandKit.companyId, input.companyId)),
      );
      const bytes = row?.logoKey ? await fileStore(context).get(row.logoKey) : null;
      if (!row || !bytes) {
        throw new ORPCError("NOT_FOUND", { message: "This brand kit has no logo." });
      }
      return new File([new Uint8Array(bytes)], row.logoName ?? "logo", {
        type: row.logoType ?? "application/octet-stream",
      });
    }),
};
