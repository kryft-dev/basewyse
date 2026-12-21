// Document links (docs/api.md, "Document links"): one document's PDF for a page or browser with
// no session to send along, such as an <iframe> preview on the web or the system browser the
// phone app hands a PDF to.
//
// As with print links, the address carries a token the instance signed, naming the workspace,
// the document, the version (or none, for the newest) and the member who asked, and lasting a few
// minutes. Opening it shows that PDF as that member would see it now: a removed member, or one
// who can no longer see the document, gets nothing. Programme documents and restricted issuers
// also require the issuer's session.
import { createHmac, timingSafeEqual } from "node:crypto";

import { can as allows } from "@basewyse/db/permissions";
import { membership } from "@basewyse/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import {
  hasLinkIssuerSession,
  linkRequiresSession,
  resourceLinkRequiresSession,
} from "./link-session.ts";
import { documentPdf, documentRow, pdfOf } from "./documents.ts";
import {
  accessFor,
  activeMember,
  API_LIMITS,
  portalProcedure,
  requireAny,
  requirePermission,
  scopeFor,
  teamProcedure,
} from "./procedures.ts";
import type { Caller } from "./work.ts";

const VIEW = ["document.view.own", "document.view.project", "document.view.all"] as const;

/** How long a document link works. */
export const DOCUMENT_LINK_SECONDS = 10 * 60;

const Claims = z.object({
  w: z.uuid(),
  d: z.uuid(),
  v: z.uuid().nullable(),
  m: z.uuid(),
  e: z.number().int(),
  sessionBound: z.literal(true).optional(),
});
type Claims = z.infer<typeof Claims>;

async function signingKey(context: Pick<ApiContext, "auth">) {
  const { secret } = await context.auth.$context;
  return createHmac("sha256", secret).update("basewyse document links").digest();
}

const sign = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest();

async function linkFor(
  context: Pick<ApiContext, "auth">,
  caller: Caller & { membership: { programmeIds: Array<string> | null } },
  documentId: string,
  versionId: string | null,
  programmeOwned: boolean,
) {
  const expires = Math.floor(Date.now() / 1000) + DOCUMENT_LINK_SECONDS;
  const requiresSession = linkRequiresSession(caller.membership, programmeOwned);
  const claims: Claims = {
    w: caller.workspaceId,
    d: documentId,
    v: versionId,
    m: caller.membership.id,
    e: expires,
    sessionBound: requiresSession ? true : undefined,
  };
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = sign(await signingKey(context), body).toString("base64url");
  return {
    path: `/api/documents/file/${body}.${signature}`,
    expiresAt: new Date(expires * 1000),
    requiresSession,
  };
}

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
  try {
    const claims = Claims.safeParse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    return claims.success && claims.data.e * 1000 >= Date.now() ? claims.data : null;
  } catch {
    return null;
  }
}

const Link = z.object({ path: z.string(), expiresAt: z.date(), requiresSession: z.boolean() });
const LinkInput = z.object({ id: z.uuid(), versionId: z.uuid().optional() });

export const documentLinkProcedures = {
  /** A link to open a document's PDF without a session, for a few minutes. */
  link: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/link", summary: "A link to a document's PDF" })
    .input(LinkInput)
    .output(Link)
    .handler(async ({ input, context }) => {
      requireAny(context, VIEW);
      const programmeOwned = await context.inWorkspace(async (tx) =>
        resourceLinkRequiresSession(tx, await documentRow(tx, input.id, "share")),
      );
      return linkFor(context, context, input.id, input.versionId ?? null, programmeOwned);
    }),
};

export const portalDocumentLinkProcedures = {
  /** The same, for a client member and one of their company's documents. */
  link: portalProcedure
    .route({
      method: "POST",
      path: "/portal/documents/{id}/link",
      summary: "A link to a document's PDF",
    })
    .input(LinkInput)
    .output(Link)
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.documents.view");
      const programmeOwned = await context.inWorkspace(async (tx) =>
        resourceLinkRequiresSession(tx, await documentRow(tx, input.id, "share")),
      );
      return linkFor(context, context, input.id, input.versionId ?? null, programmeOwned);
    }),
};

/**
 * Opens a document link: the PDF and its file name, or null if the token is bad, expired, or its
 * member can no longer see the document. Served by the app at `/api/documents/file/<token>`.
 */
export async function openDocumentLink(
  context: ApiContext,
  token: string,
): Promise<{ pdf: Uint8Array; fileName: string } | null> {
  if (
    context.clientAddress &&
    !(await context.limiter.allow(
      `api:document-link:${context.clientAddress}`,
      API_LIMITS.unsigned.max,
      API_LIMITS.unsigned.windowSeconds,
    ))
  ) {
    return null;
  }
  const claims = await verify(context, token);
  if (!claims) {
    return null;
  }
  const [member] = await context.database.db
    .select({
      id: membership.id,
      owner: membership.owner,
      client: membership.client,
      companyId: membership.companyId,
      userId: membership.userId,
      programmeIds: membership.programmeIds,
    })
    .from(membership)
    .where(and(eq(membership.id, claims.m), eq(membership.workspaceId, claims.w), activeMember));
  if (!member) {
    return null;
  }
  const access = await accessFor(context, claims.w, member);
  const seeing = member.client
    ? allows(access, "portal.documents.view")
    : VIEW.some((one) => allows(access, one));
  if (!seeing) {
    return null;
  }
  const issuerSession = await hasLinkIssuerSession(context, member.userId);
  if (!issuerSession && linkRequiresSession(member, claims.sessionBound === true)) {
    return null;
  }
  const caller: Caller & { clientAddress?: string } = {
    workspaceId: claims.w,
    membership: { id: member.id, client: member.client, companyId: member.companyId },
    access,
    clientAddress: context.clientAddress,
  };
  try {
    const found = await context.database.withWorkspace(
      claims.w,
      async (tx) => {
        const row = await documentRow(tx, claims.d, "share");
        if (
          (member.client && row.companyId !== member.companyId) ||
          (!issuerSession && (await resourceLinkRequiresSession(tx, row)))
        ) {
          return null;
        }
        return documentPdf(tx, caller, claims.d, claims.v ?? undefined);
      },
      scopeFor(member, access),
    );
    return found ? await pdfOf(found) : null;
  } catch {
    return null;
  }
}
