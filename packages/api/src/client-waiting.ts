import type { Transaction } from "@basewyse/db";
import { SIGNING_STATUSES } from "@basewyse/db/documents";
import {
  approval,
  company,
  document,
  documentSignature,
  documentSigner,
  membership,
  project,
  user,
} from "@basewyse/db/schema";
import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";

import { can } from "./procedures.ts";
import { displayName } from "./work.ts";
import type { Caller } from "./work.ts";

/** Reviews and signatures still waiting on the client, within the team member's access. */
export async function waitingOnClientResponses(
  tx: Transaction,
  caller: Caller,
  companyId?: string,
) {
  const reviews = await tx
    .select({
      company: { id: company.id, name: company.name },
      id: approval.id,
      title: approval.title,
      projectId: project.id,
      since: approval.createdAt,
      name: user.name,
      email: user.email,
    })
    .from(approval)
    .innerJoin(project, eq(project.id, approval.projectId))
    .innerJoin(company, eq(company.id, project.companyId))
    .innerJoin(membership, eq(membership.id, approval.approverId))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(
      and(
        eq(approval.status, "pending"),
        eq(membership.client, true),
        companyId ? eq(company.id, companyId) : undefined,
        can(caller, "production.view.all")
          ? undefined
          : eq(approval.requestedById, caller.membership.id),
      ),
    );

  const unsignedParty = tx
    .select({ id: documentSigner.id })
    .from(documentSigner)
    .leftJoin(
      documentSignature,
      and(
        eq(documentSignature.signerId, documentSigner.id),
        eq(documentSignature.versionId, document.currentVersionId),
      ),
    )
    .where(
      and(
        eq(documentSigner.documentId, document.id),
        eq(documentSigner.companyId, document.companyId),
        eq(documentSigner.side, "party"),
        isNull(documentSignature.id),
      ),
    );
  const documents =
    can(caller, "document.view.own") ||
    can(caller, "document.view.project") ||
    can(caller, "document.view.all")
      ? await tx
          .select({
            company: { id: company.id, name: company.name },
            id: document.id,
            title: document.title,
            projectId: document.projectId,
            since: sql<Date>`coalesce(${document.sentAt}, ${document.updatedAt})`.mapWith(
              document.updatedAt,
            ),
          })
          .from(document)
          .innerJoin(company, eq(company.id, document.companyId))
          .where(
            and(
              inArray(document.status, SIGNING_STATUSES),
              companyId ? eq(company.id, companyId) : undefined,
              exists(unsignedParty),
            ),
          )
      : [];
  return [
    ...reviews.map(({ company, name, email, ...row }) => ({
      company,
      item: { ...row, kind: "approval" as const, on: displayName(name, email) },
    })),
    ...documents.map(({ company, ...row }) => ({
      company,
      item: { ...row, kind: "document" as const, on: company.name },
    })),
  ];
}
