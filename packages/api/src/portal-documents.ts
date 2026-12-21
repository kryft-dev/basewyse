// Documents in the portal (CONTEXT.md: Portal, Document, Signer; docs/adr/0015).
//
// A client member sees their company's documents once they are sent, never drafts, reviews or
// comments; row-level security holds them to that too. With portal.documents.sign they sign for
// their company: on a signer line that names them, or that names nobody for their company. Each
// signature records the typed name, their consent, the time, their address and the hash of the
// version they saw. AI agents never sign.
import { SIGNING_STATUSES } from "@basewyse/db/documents";
import { document, documentEvent } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import {
  documentEventLine,
  documentPdf,
  documentRow,
  DocumentSummary,
  executeIfSigned,
  loadDocuments,
  pdfOf,
  recordSignature,
  refuseAgent,
  Signer,
  signersOf,
  VersionLine,
  versionsOf,
} from "./documents.ts";
import { can, portalProcedure, requirePermission } from "./procedures.ts";
import { Pdf, pdfFile } from "./templates.ts";
import type { Caller } from "./work.ts";

const PortalDocument = DocumentSummary.extend({
  signersList: z.array(Signer.omit({ email: true, membershipId: true, contactId: true })),
  versions: z.array(VersionLine),
  /** The signer line the caller may sign now, if any. */
  mySignerId: z.uuid().nullable(),
  executedSha256: z.string().nullable(),
});

const companyOf = (caller: Caller) => caller.membership.companyId ?? null;

export const portalDocumentProcedures = {
  /** The company's documents that were sent to it, newest change first. */
  list: portalProcedure
    .route({ method: "GET", path: "/portal/documents", summary: "Your documents" })
    .output(z.array(DocumentSummary))
    .handler(({ context }) => {
      requirePermission(context, "portal.documents.view");
      const companyId = companyOf(context);
      if (!companyId) {
        return [];
      }
      return context.inWorkspace((tx) => loadDocuments(tx, eq(document.companyId, companyId)));
    }),

  /** One of the company's documents: who signs, its versions, and whether the caller may sign. */
  get: portalProcedure
    .route({ method: "GET", path: "/portal/documents/{id}", summary: "A document in the portal" })
    .input(z.object({ id: z.uuid() }))
    .output(PortalDocument)
    .handler(({ input, context }) => {
      requirePermission(context, "portal.documents.view");
      return context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        if (row.companyId !== companyOf(context)) {
          throw new ORPCError("NOT_FOUND", { message: "No such document." });
        }
        const [summary] = await loadDocuments(tx, eq(document.id, input.id));
        const signers = await signersOf(tx, row);
        // The first time someone opens a version, it goes on the trail as viewed.
        if (row.currentVersionId) {
          const [seen] = await tx
            .select({ id: documentEvent.id })
            .from(documentEvent)
            .where(
              and(
                eq(documentEvent.documentId, row.id),
                eq(documentEvent.type, "viewed"),
                eq(documentEvent.membershipId, context.membership.id),
              ),
            )
            .limit(1);
          if (!seen) {
            await documentEventLine(tx, context, row.id, "viewed", {
              version: row.currentVersionId,
            });
          }
        }
        const mine = can(context, "portal.documents.sign")
          ? mySigner(context, row.status, signers)
          : undefined;
        return {
          ...summary,
          signersList: signers.map(
            ({ email: _email, membershipId: _member, contactId: _contact, ...rest }) => rest,
          ),
          versions: (await versionsOf(tx, row.id)).filter(
            (one) => one.kind !== "uploaded" || row.currentVersionId === one.id,
          ),
          mySignerId: mine?.id ?? null,
          executedSha256: row.executedSha256,
        };
      });
    }),

  /** The PDF: the version out for signing, or the executed one, checked against its hash. */
  pdf: portalProcedure
    .route({ method: "GET", path: "/portal/documents/{id}/pdf", summary: "A document's PDF" })
    .input(z.object({ id: z.uuid(), versionId: z.uuid().optional() }))
    .output(Pdf)
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.documents.view");
      const found = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        if (row.companyId !== companyOf(context)) {
          throw new ORPCError("NOT_FOUND", { message: "No such document." });
        }
        return documentPdf(tx, context, input.id, input.versionId);
      });
      const { pdf, fileName } = await pdfOf(found);
      return pdfFile(pdf, fileName);
    }),

  /**
   * Signs for the company: the typed name, consent to sign electronically, the time and the
   * caller's address are kept with the hash of the version signed. When it is the last
   * signature, the document is executed and locked.
   */
  sign: portalProcedure
    .route({ method: "POST", path: "/portal/documents/{id}/sign", summary: "Sign a document" })
    .input(
      z.object({
        id: z.uuid(),
        typedName: z.string().trim().min(2).max(120),
        consent: z.literal(true, "Tick that you agree to sign electronically."),
      }),
    )
    .output(z.object({ id: z.uuid(), status: z.string() }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "portal.documents.sign");
      await refuseAgent(context, "sign documents");
      await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        if (row.companyId !== companyOf(context)) {
          throw new ORPCError("NOT_FOUND", { message: "No such document." });
        }
        const line = mySigner(context, row.status, await signersOf(tx, row));
        if (!line) {
          throw new ORPCError("FORBIDDEN", {
            message: "There is no line for you to sign on this document.",
          });
        }
        await recordSignature(tx, context, row, line.id, "portal", input.typedName);
      });
      await executeIfSigned(context, context.workspaceId, input.id, context.membership);
      const [after] = await context.inWorkspace((tx) =>
        tx
          .select({ id: document.id, status: document.status })
          .from(document)
          .where(eq(document.id, input.id)),
      );
      return after;
    }),
};

/** An unsigned line for the caller's company, while signing is open. */
function mySigner(
  caller: Caller & { user: { email: string; emailVerified: boolean } },
  status: (typeof SIGNING_STATUSES)[number] | string,
  signers: Awaited<ReturnType<typeof signersOf>>,
) {
  if (!(SIGNING_STATUSES as ReadonlyArray<string>).includes(status)) {
    return undefined;
  }
  const email = caller.user.emailVerified ? caller.user.email.trim().toLowerCase() : null;
  return signers.find((one) => {
    if (one.side !== "party" || one.signature || one.companyId !== caller.membership.companyId) {
      return false;
    }
    if (one.membershipId) {
      return one.membershipId === caller.membership.id;
    }
    // Contact-backed signer lines keep the email chosen on the draft. A later invite can give
    // that account a membership, but another member of the company cannot take their place.
    return !one.contactId || one.email === email;
  });
}
