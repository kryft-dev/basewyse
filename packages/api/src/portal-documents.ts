// Documents in the portal (CONTEXT.md: Portal, Document, Signer; docs/adr/0015).
//
// A client member sees their company's documents once they are sent, never drafts, reviews or
// comments; row-level security holds them to that too. With portal.documents.sign they sign for
// their company: on a signer line that names them, or that names nobody for their company. Each
// signature records the typed name, their consent, the time, their address and the hash of the
// version they saw. AI agents never sign.
import type { Transaction } from "@basewyse/db";
import { SIGNING_STATUSES } from "@basewyse/db/documents";
import { document, documentEvent, documentSignature, documentSigner } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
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

const PortalDocumentSummary = DocumentSummary.omit({ review: true, deal: true, template: true });
const PortalSigner = Signer.omit({ email: true, membershipId: true, contactId: true }).extend({
  signature: Signer.shape.signature.unwrap().omit({ ip: true }).nullable(),
});
const PortalDocument = PortalDocumentSummary.extend({
  signersList: z.array(PortalSigner),
  versions: z.array(VersionLine),
  /** The signer line the caller may sign now, if any. */
  mySignerId: z.uuid().nullable(),
  executedSha256: z.string().nullable(),
});

const companyOf = (caller: Caller) => caller.membership.companyId ?? null;

export const PortalSignature = PortalDocumentSummary.pick({
  id: true,
  title: true,
  project: true,
  programme: true,
  expiresOn: true,
});

type SignerCaller = Caller & { user: { email: string; emailVerified: boolean } };
type Candidate = Pick<
  typeof documentSigner.$inferSelect,
  "side" | "companyId" | "membershipId" | "contactId" | "email"
>;

function signerBelongsTo(caller: SignerCaller, one: Candidate) {
  if (one.side !== "party" || one.companyId !== caller.membership.companyId) {
    return false;
  }
  if (one.membershipId) {
    return one.membershipId === caller.membership.id;
  }
  // A contact-backed signer keeps the address chosen on the draft, even before they join.
  return (
    !one.contactId ||
    (caller.user.emailVerified && one.email === caller.user.email.trim().toLowerCase())
  );
}

export async function loadPortalSignatures(tx: Transaction, caller: SignerCaller) {
  const companyId = companyOf(caller);
  if (
    !companyId ||
    !can(caller, "portal.documents.view") ||
    !can(caller, "portal.documents.sign")
  ) {
    return [];
  }
  const rows = await tx
    .select({
      documentId: document.id,
      side: documentSigner.side,
      companyId: documentSigner.companyId,
      membershipId: documentSigner.membershipId,
      contactId: documentSigner.contactId,
      email: documentSigner.email,
    })
    .from(document)
    .innerJoin(documentSigner, eq(documentSigner.documentId, document.id))
    .leftJoin(
      documentSignature,
      and(
        eq(documentSignature.signerId, documentSigner.id),
        eq(documentSignature.versionId, document.currentVersionId),
      ),
    )
    .where(
      and(
        eq(document.companyId, companyId),
        eq(documentSigner.side, "party"),
        inArray(document.status, SIGNING_STATUSES),
        isNotNull(document.currentVersionId),
        isNull(documentSignature.id),
      ),
    )
    .orderBy(asc(document.expiresOn), asc(document.id));
  const ids = [
    ...new Set(rows.filter((one) => signerBelongsTo(caller, one)).map((one) => one.documentId)),
  ];
  if (ids.length === 0) {
    return [];
  }
  const documents = await loadDocuments(tx, inArray(document.id, ids));
  return documents.map((one) => PortalSignature.parse(one));
}

export const portalDocumentProcedures = {
  /** The company's documents that were sent to it, newest change first. */
  list: portalProcedure
    .route({ method: "GET", path: "/portal/documents", summary: "Your documents" })
    .output(z.array(PortalDocumentSummary))
    .handler(async ({ context }) => {
      requirePermission(context, "portal.documents.view");
      const companyId = companyOf(context);
      if (!companyId) {
        return [];
      }
      const rows = await context.inWorkspace((tx) =>
        loadDocuments(tx, eq(document.companyId, companyId)),
      );
      return rows.map((one) => PortalDocumentSummary.parse(one));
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
        return PortalDocument.parse({
          ...summary,
          signersList: signers,
          versions: (await versionsOf(tx, row.id)).filter(
            (one) => one.kind !== "uploaded" || row.currentVersionId === one.id,
          ),
          mySignerId: mine?.id ?? null,
          executedSha256: row.executedSha256,
        });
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
  caller: SignerCaller,
  status: (typeof SIGNING_STATUSES)[number] | string,
  signers: Awaited<ReturnType<typeof signersOf>>,
) {
  if (!(SIGNING_STATUSES as ReadonlyArray<string>).includes(status)) {
    return undefined;
  }
  return signers.find((one) => !one.signature && signerBelongsTo(caller, one));
}
