// Print links: a way to open one invoice's printable page in a browser that has no session, such
// as the system browser the phone app hands it to (docs/api.md, Print links).
//
// The link carries a token the instance signed, naming the workspace, the invoice and the member
// who asked, and lasting a few minutes. Opening it shows that invoice and nothing else, as that
// member would see it now: owners and admins get the agency's sheet, a client member their
// portal's, and anyone removed or moved out of reach in the meantime gets nothing.
import { createHmac, timingSafeEqual } from "node:crypto";

import { invoice, membership } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { InvoiceState, loadPage, moneyProcedure } from "./money.ts";
import { portalInvoicePage } from "./portal.ts";
import { activeMember, API_LIMITS, base, isClient, portalProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { leadsWorkspace } from "./work.ts";

/** How long a print link works: long enough to open it, too short to be worth passing around. */
export const PRINT_LINK_SECONDS = 5 * 60;

/** What a token says, signed. */
const Claims = z.object({
  /** The workspace. */
  w: z.uuid(),
  /** The invoice. */
  i: z.uuid(),
  /** The membership that asked for it. */
  m: z.uuid(),
  /** When it stops working, in seconds since 1970. */
  e: z.number().int(),
});
type Claims = z.infer<typeof Claims>;

async function signingKey(context: Pick<ApiContext, "auth">) {
  const { secret } = await context.auth.$context;
  // A key of its own, derived from the instance's secret, so these signatures mean nothing else.
  return createHmac("sha256", secret).update("basewyse print links").digest();
}

const sign = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest();

/** A print link's path for one invoice and the member asking, and when it stops working. */
export async function printLink(context: Pick<ApiContext, "auth">, caller: Caller, id: string) {
  const expires = Math.floor(Date.now() / 1000) + PRINT_LINK_SECONDS;
  const claims: Claims = { w: caller.workspaceId, i: id, m: caller.membership.id, e: expires };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = sign(await signingKey(context), body).toString("base64url");
  return { path: `/print/link/${body}.${signature}`, expiresAt: new Date(expires * 1000) };
}

/** The claims of a token this instance signed and that has not expired, or null. */
async function verify(context: Pick<ApiContext, "auth">, token: string): Promise<Claims | null> {
  const [body, signature, ...rest] = token.split(".");
  if (!body || !signature || rest.length > 0) {
    return null;
  }
  const expected = sign(await signingKey(context), body);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const claims = Claims.safeParse(parsed);
  if (!claims.success || claims.data.e * 1000 < Date.now()) {
    return null;
  }
  return claims.data;
}

export const PrintPath = z.object({
  /** The page to open: `<instance><path>`. */
  path: z.string(),
  expiresAt: z.date(),
});

/** What a printed invoice shows, the same for the agency and in the portal. */
const Printable = z.object({
  id: z.uuid(),
  number: z.number().int().nullable(),
  state: InvoiceState,
  overdue: z.boolean(),
  issuedOn: z.string().nullable(),
  dueOn: z.string().nullable(),
  from: z.string(),
  company: z.object({ name: z.string() }),
  project: z.object({ name: z.string() }).nullable(),
  currency: z.string(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      description: z.string(),
      quantity: z.number(),
      unitPriceMinor: z.number().int(),
      amountMinor: z.number().int(),
    }),
  ),
  totalMinor: z.number().int(),
  paidMinor: z.number().int(),
  dueMinor: z.number().int(),
  notes: z.string(),
});

const EXPIRED = "This link has expired. Open the invoice in the app and print it again.";

export const printProcedures = {
  /**
   * The invoice a print link names, for printing. Needs no session: the link is the proof, and it
   * works only for a few minutes and only while its member may still see the invoice.
   */
  invoice: base
    .route({ method: "GET", path: "/print/{token}", summary: "The invoice a print link opens" })
    .input(z.object({ token: z.string().max(1000) }))
    .output(Printable)
    .handler(async ({ input, context }) => {
      if (
        context.clientAddress &&
        !(await context.limiter.allow(
          `api:print:${context.clientAddress}`,
          API_LIMITS.unsigned.max,
          API_LIMITS.unsigned.windowSeconds,
        ))
      ) {
        throw new ORPCError("TOO_MANY_REQUESTS", { message: "Too many requests. Wait a minute." });
      }
      const claims = await verify(context, input.token);
      if (!claims) {
        throw new ORPCError("NOT_FOUND", { message: EXPIRED });
      }
      const workspaceId = claims.w;
      // The member as they are now: still in the workspace, and with what role.
      const [member] = await context.database.db
        .select({ role: membership.role, companyId: membership.companyId })
        .from(membership)
        .where(
          and(eq(membership.id, claims.m), eq(membership.workspaceId, workspaceId), activeMember),
        );
      if (!member) {
        throw new ORPCError("NOT_FOUND", { message: EXPIRED });
      }
      if (isClient(member.role)) {
        return context.database.withWorkspace(
          workspaceId,
          (tx) => portalInvoicePage(tx, member.companyId, claims.i),
          { client: true, clientCompanyId: member.companyId },
        );
      }
      if (!leadsWorkspace(member.role)) {
        throw new ORPCError("NOT_FOUND", { message: EXPIRED });
      }
      return context.database.withWorkspace(workspaceId, async (tx) => {
        const [exists] = await tx
          .select({ id: invoice.id })
          .from(invoice)
          .where(eq(invoice.id, claims.i));
        if (!exists) {
          throw new ORPCError("NOT_FOUND", { message: EXPIRED });
        }
        return loadPage(tx, claims.i);
      });
    }),
};

/** Asks for a print link for an invoice the agency sees. Owners and admins. */
export const invoicePrintLink = moneyProcedure
  .route({
    method: "POST",
    path: "/invoices/{id}/print-link",
    summary: "A link that opens the invoice for printing, for a few minutes",
  })
  .input(z.object({ id: z.uuid() }))
  .output(PrintPath)
  .handler(async ({ input, context }) => {
    await context.inWorkspace(async (tx) => {
      const [found] = await tx
        .select({ id: invoice.id })
        .from(invoice)
        .where(eq(invoice.id, input.id));
      if (!found) {
        throw new ORPCError("NOT_FOUND", { message: "No such invoice in this workspace." });
      }
    });
    return printLink(context, context, input.id);
  });

/** Asks for a print link for one of the client's own sent invoices. Client members. */
export const portalPrintLink = portalProcedure
  .route({
    method: "POST",
    path: "/portal/invoices/{id}/print-link",
    summary: "A link that opens a portal invoice for printing, for a few minutes",
  })
  .input(z.object({ id: z.uuid() }))
  .output(PrintPath)
  .handler(async ({ input, context }) => {
    await context.inWorkspace((tx) =>
      portalInvoicePage(tx, context.membership.companyId ?? null, input.id),
    );
    return printLink(context, context, input.id);
  });
