// The workspace's name, logo and accent colour: what the portal shows its clients (a small
// white-label hook in the AGPL core; full white-label branding is a paid feature for ee/, ADR 0004).
import { workspace } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { requirePermission, workspaceProcedure } from "./procedures.ts";

export const Brand = z.object({
  id: z.uuid(),
  name: z.string(),
  /** An image address, or an uploaded image as a `data:` URL. Null shows the name alone. */
  logo: z.string().nullable(),
  /** `#rrggbb`. Null keeps Basewyse's own accent. */
  accentColor: z.string().nullable(),
});

/** The text on accent buttons is ink (ADR 0013), so an accent must be light enough to read it on. */
const INK = "#141416";
const MIN_CONTRAST = 4.5;

function luminance(hex: string) {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast between two `#rrggbb` colours, 1 to 21. */
export function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const AccentColor = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, { message: "Give the accent colour as #rrggbb." })
  .refine((hex) => contrast(hex, INK) >= MIN_CONTRAST, {
    message:
      "Pick a lighter accent colour: buttons put dark text on it, and it must stay readable.",
  });

/**
 * An uploaded logo is kept in the workspace row, so it stays small: the invite and sign-in pages
 * show it before anyone signs in, without reaching the file store (docs/adr/0018-production.md).
 */
export const MAX_LOGO_DATA_URL = 400_000;

const IMAGE_SIGNATURES = new Map<string, (bytes: Uint8Array) => boolean>([
  ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  [
    "image/webp",
    (b) =>
      String.fromCodePoint(...b.slice(0, 4)) === "RIFF" &&
      String.fromCodePoint(...b.slice(8, 12)) === "WEBP",
  ],
]);

/** A PNG, JPEG or WebP as a base64 `data:` URL whose bytes really are that kind of image. */
function isImageDataUrl(value: string) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/]+={0,2})$/i.exec(value);
  if (!match) {
    return false;
  }
  const bytes = Uint8Array.from(Buffer.from(match[2].slice(0, 32), "base64"));
  return IMAGE_SIGNATURES.get(match[1].toLowerCase())?.(bytes) ?? false;
}

const Logo = z
  .string()
  .trim()
  .max(MAX_LOGO_DATA_URL, { message: "That logo is too big: keep an upload under 250 KB." })
  .refine(
    (value) => {
      if (value.startsWith("data:")) {
        return isImageDataUrl(value);
      }
      try {
        const url = new URL(value);
        return (url.protocol === "https:" || url.protocol === "http:") && value.length <= 2000;
      } catch {
        return false;
      }
    },
    { message: "Give the logo as an https address, or upload a PNG, JPEG or WebP image." },
  );

export const brandProcedures = {
  /** The workspace's name, logo and accent colour, for every member: the portal shows them. */
  brand: workspaceProcedure
    .route({ method: "GET", path: "/workspace", summary: "The workspace's name, logo and accent" })
    .output(Brand)
    .handler(async ({ context }) => {
      const [row] = await context.inWorkspace((tx) =>
        tx
          .select({
            id: workspace.id,
            name: workspace.name,
            logo: workspace.logo,
            accentColor: workspace.accentColor,
          })
          .from(workspace)
          .where(eq(workspace.id, context.workspaceId)),
      );
      return row;
    }),

  /**
   * Changes the workspace's name, logo or accent colour (owners and admins). `null` clears the
   * logo or the accent. The accent must leave dark button text readable.
   */
  update: workspaceProcedure
    .route({ method: "POST", path: "/workspace", summary: "Change the workspace's settings" })
    .input(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        logo: Logo.nullable().optional(),
        accentColor: AccentColor.nullable().optional(),
      }),
    )
    .output(Brand)
    .handler(async ({ input, context }) => {
      requirePermission(context, "workspace.settings");
      const changes = Object.fromEntries(
        Object.entries({
          name: input.name,
          logo: input.logo,
          accentColor: input.accentColor,
        }).filter(([, value]) => value !== undefined),
      );
      const columns = {
        id: workspace.id,
        name: workspace.name,
        logo: workspace.logo,
        accentColor: workspace.accentColor,
      };
      // As basewyse_server: the workspace row is Better Auth's table (docs/database-roles.md).
      const [row] =
        Object.keys(changes).length > 0
          ? await context.database.db
              .update(workspace)
              .set(changes)
              .where(eq(workspace.id, context.workspaceId))
              .returning(columns)
          : await context.database.db
              .select(columns)
              .from(workspace)
              .where(eq(workspace.id, context.workspaceId));
      return row;
    }),
};
