// Documents and signing (CONTEXT.md: Document, Version, Signer, Signature, Document event;
// docs/adr/0015-documents-and-signing.md).
//
// A document is a template version bound to its parties with filled fields, or an uploaded PDF,
// linked to a company, deal, project or invoice. Its versions are frozen PDFs with their SHA-256;
// signatures are made against one version; when every signer has signed, the executed PDF is
// added as a last version and the document is locked. The database enforces it (migration 0017):
// versions, signatures and events are never changed or deleted, a document's status only moves
// as `DOCUMENT_MOVES` says, and an executed document never changes except to be superseded or
// to expire.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { DOCUMENT_STATUSES, REVIEW_FLAGS } from "../documents.ts";
import type { DocumentCommentAnchor, FieldValue, JsonObject } from "../documents.ts";
import { membership } from "./auth.ts";
import { bytea, createdAt, id, updatedAt, workspaceId } from "./columns.ts";
import { contact } from "./contacts.ts";
import { deal } from "./deal.ts";
import { invoice } from "./money.ts";
import { company, programme, project } from "./project.ts";
import {
  clientCompanyId,
  clientResourceAllows,
  currentMembershipId,
  forClients,
  forStaff,
  inWorkspace,
  notForClients,
  scopeOf,
} from "./rls.ts";
import { templateKind, templateVersion } from "./templates.ts";

export const documentStatus = pgEnum("document_status", DOCUMENT_STATUSES);
export const reviewFlag = pgEnum("review_flag", REVIEW_FLAGS);
/** Which side a signer signs for: the agency, or one of the parties. */
export const signerSide = pgEnum("signer_side", ["agency", "party"]);
/** How a version came to be (CONTEXT.md, Version). */
export const versionKind = pgEnum("document_version_kind", [
  /** Rendered from the template when the document was sent. */
  "rendered",
  /** A PDF someone uploaded as the document itself. */
  "uploaded",
  /** A scan of the document signed on paper: executed as it is. */
  "signed_scan",
  /** The signed version with the signing record added: the executed document. */
  "executed",
]);
/** How a signature was made. */
export const signMethod = pgEnum("sign_method", ["portal", "agency", "scan"]);

/** What a team member's transaction may see of documents (docs/database-roles.md). */
const staffSeesDocument = (t: {
  createdById: AnyPgColumn;
  dealId: AnyPgColumn;
  projectId: AnyPgColumn;
}) =>
  sql`${scopeOf("documents")} = 'all'
    or (${scopeOf("documents")} in ('own', 'project') and (${t.createdById} = ${currentMembershipId}
      or exists (select 1 from "deal" d where d."id" = ${t.dealId} and d."owner_id" = ${currentMembershipId})))
    or (${scopeOf("documents")} = 'project' and ${t.projectId} is not null and staff_on_project(${t.projectId}))`;

/** A contract, proposal or other document a party signs (CONTEXT.md, Document). */
export const document = pgTable(
  "document",
  {
    id: id(),
    workspaceId: workspaceId(),
    title: text("title").notNull(),
    kind: templateKind("kind").default("contract").notNull(),
    /** The template version it is made from. Null for an uploaded PDF. */
    templateVersionId: uuid("template_version_id"),
    /** The filled fields, by key: strings, money as `{ amountMinor, currency }`, parties by id. */
    fields: jsonb("fields").$type<Record<string, FieldValue>>().default({}).notNull(),
    status: documentStatus("status").default("draft").notNull(),
    /** The party the portal shows it to: its client members see and sign it. */
    companyId: uuid("company_id"),
    dealId: uuid("deal_id"),
    projectId: uuid("project_id"),
    programmeId: uuid("programme_id"),
    invoiceId: uuid("invoice_id"),
    /** The executed document this one amends. That one stays in force alongside it. */
    amendsId: uuid("amends_id"),
    /** The document this one replaces. It becomes superseded when this one is executed. */
    supersedesId: uuid("supersedes_id"),
    /** When it is executed, win its deal (CONTEXT.md, Deal: won when its SOW is signed). */
    winsDeal: boolean("wins_deal").default(false).notNull(),
    review: reviewFlag("review"),
    reviewedById: uuid("reviewed_by_id"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** The day its company facts are read as of. Set to the day it is sent if empty. */
    effectiveOn: date("effective_on", { mode: "string" }),
    expiresOn: date("expires_on", { mode: "string" }),
    /** Whether the version sent includes a party's identity number. */
    identityIncluded: boolean("identity_included").default(false).notNull(),
    /** The version out for signing: what signers see and sign. */
    currentVersionId: uuid("current_version_id"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** The executed PDF and its SHA-256, locked: the database refuses any change after. */
    executedVersionId: uuid("executed_version_id"),
    executedSha256: text("executed_sha256"),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("document_workspace_id_key").on(t.workspaceId, t.id),
    index("document_workspace_status_idx").on(t.workspaceId, t.status),
    index("document_workspace_company_idx").on(t.workspaceId, t.companyId),
    index("document_workspace_deal_idx").on(t.workspaceId, t.dealId),
    index("document_workspace_project_idx").on(t.workspaceId, t.projectId),
    check("document_title_check", sql`char_length(${t.title}) between 1 and 200`),
    check(
      "document_executed_check",
      sql`(${t.status} in ('executed', 'superseded') or (${t.status} = 'expired' and ${t.executedAt} is not null)) = (${t.executedSha256} is not null and ${t.executedVersionId} is not null and ${t.executedAt} is not null)`,
    ),
    check("document_void_check", sql`${t.status} <> 'void' or ${t.voidReason} is not null`),
    index("document_due_expiry_idx")
      .on(t.expiresOn, t.workspaceId)
      .where(
        sql`${t.expiresOn} is not null and ${t.status} in ('sent', 'partly_signed', 'executed')`,
      ),
    foreignKey({
      name: "document_template_version_fk",
      columns: [t.workspaceId, t.templateVersionId],
      foreignColumns: [templateVersion.workspaceId, templateVersion.id],
    }),
    foreignKey({
      name: "document_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    foreignKey({
      name: "document_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deal.workspaceId, deal.id],
    }),
    foreignKey({
      name: "document_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }),
    foreignKey({
      name: "document_invoice_fk",
      columns: [t.workspaceId, t.invoiceId],
      foreignColumns: [invoice.workspaceId, invoice.id],
    }),
    foreignKey({
      name: "document_amends_fk",
      columns: [t.workspaceId, t.amendsId],
      foreignColumns: [t.workspaceId, t.id],
    }),
    foreignKey({
      name: "document_supersedes_fk",
      columns: [t.workspaceId, t.supersedesId],
      foreignColumns: [t.workspaceId, t.id],
    }),
    foreignKey({
      name: "document_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "document_reviewed_by_fk",
      columns: [t.workspaceId, t.reviewedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    check(
      "document_programme_owner_check",
      sql`${t.programmeId} is null or (${t.companyId} is not null and ${t.projectId} is null)`,
    ),
    foreignKey({
      name: "document_programme_fk",
      columns: [t.workspaceId, t.companyId, t.programmeId],
      foreignColumns: [programme.workspaceId, programme.companyId, programme.id],
    }),
    // Installed NOT VALID in 0049 so a mismatched historical reference cannot block upgrade.
    foreignKey({
      name: "document_project_company_fk",
      columns: [t.workspaceId, t.companyId, t.projectId],
      foreignColumns: [project.workspaceId, project.companyId, project.id],
    }),
    inWorkspace("document_in_workspace", t.workspaceId),
    // A client sees their own company's documents once they are sent, never drafts (ADR 0003).
    forClients(
      "document_client",
      sql`${t.companyId} = ${clientCompanyId} and ${clientResourceAllows(t.companyId, t.projectId, t.programmeId)} and ${t.status} not in ('draft', 'in_review')`,
    ),
    forStaff("document_staff", staffSeesDocument(t)),
  ],
);

/** What may be seen of a document's rows: whatever may be seen of the document itself. */
const ofVisibleDocument = (documentId: AnyPgColumn) =>
  sql`exists (select 1 from "document" d where d."id" = ${documentId})`;

/** One frozen PDF of a document, with its SHA-256. Never changed or deleted. */
export const documentVersion = pgTable(
  "document_version",
  {
    id: id(),
    workspaceId: workspaceId(),
    documentId: uuid("document_id").notNull(),
    number: integer("number").notNull(),
    kind: versionKind("kind").notNull(),
    fileName: text("file_name").notNull(),
    pdf: bytea("pdf").notNull(),
    sha256: text("sha256").notNull(),
    createdById: uuid("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("document_version_workspace_id_key").on(t.workspaceId, t.id),
    unique("document_version_number_key").on(t.documentId, t.number),
    check("document_version_sha256_check", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("document_version_hash_check", sql`${t.sha256} = encode(sha256(${t.pdf}), 'hex')`),
    check("document_version_size_check", sql`octet_length(${t.pdf}) <= 30000000`),
    foreignKey({
      name: "document_version_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [document.workspaceId, document.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_version_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("document_version_in_workspace", t.workspaceId),
    forClients("document_version_client", ofVisibleDocument(t.documentId)),
    forStaff("document_version_staff", ofVisibleDocument(t.documentId)),
  ],
);

/** Someone asked to sign a document, for the agency or for one of the parties (CONTEXT.md, Signer). */
export const documentSigner = pgTable(
  "document_signer",
  {
    id: id(),
    workspaceId: workspaceId(),
    documentId: uuid("document_id").notNull(),
    side: signerSide("side").notNull(),
    /** The party they sign for. Null on the agency's side. */
    companyId: uuid("company_id"),
    /** Source of the draft signer details. Name, email and title are their own snapshot. */
    contactId: uuid("contact_id"),
    name: text("name").default("").notNull(),
    email: text("email").default("").notNull(),
    title: text("title").default("").notNull(),
    /**
     * Who signs in Basewyse: a client member of the party, or a member allowed to sign for the
     * agency. Null lets anyone so allowed on that side sign.
     */
    membershipId: uuid("membership_id"),
    position: integer("position").default(0).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("document_signer_workspace_id_key").on(t.workspaceId, t.id),
    index("document_signer_document_idx").on(t.workspaceId, t.documentId),
    check(
      "document_signer_contact_company_check",
      sql`${t.contactId} is null or ${t.companyId} is not null`,
    ),
    check("document_signer_side_check", sql`(${t.side} = 'agency') = (${t.companyId} is null)`),
    foreignKey({
      name: "document_signer_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [document.workspaceId, document.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_signer_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    foreignKey({
      name: "document_signer_contact_fk",
      columns: [t.workspaceId, t.companyId, t.contactId],
      foreignColumns: [contact.workspaceId, contact.companyId, contact.id],
    }),
    foreignKey({
      name: "document_signer_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("document_signer_in_workspace", t.workspaceId),
    forClients("document_signer_client", ofVisibleDocument(t.documentId)),
    forStaff("document_signer_staff", ofVisibleDocument(t.documentId)),
  ],
);

/**
 * One signature, made against one version: who, how, when, from where, and the hash of what they
 * saw. Never changed or deleted. A new version sent for signing needs new signatures.
 */
export const documentSignature = pgTable(
  "document_signature",
  {
    id: id(),
    workspaceId: workspaceId(),
    documentId: uuid("document_id").notNull(),
    signerId: uuid("signer_id").notNull(),
    versionId: uuid("version_id").notNull(),
    /** The SHA-256 of the version signed. */
    sha256: text("sha256").notNull(),
    method: signMethod("method").notNull(),
    /** The member who signed, as the API knew them. */
    membershipId: uuid("membership_id").notNull(),
    /** The name as they typed it. */
    typedName: text("typed_name").notNull(),
    /** They ticked that they agree to sign electronically. Always true: the API refuses otherwise. */
    consent: boolean("consent").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    signedAt: timestamp("signed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("document_signature_once_key").on(t.signerId, t.versionId),
    check("document_signature_consent_check", sql`${t.consent}`),
    check(
      "document_signature_name_check",
      sql`char_length(btrim(${t.typedName})) between 2 and 120`,
    ),
    foreignKey({
      name: "document_signature_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [document.workspaceId, document.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_signature_signer_fk",
      columns: [t.workspaceId, t.signerId],
      foreignColumns: [documentSigner.workspaceId, documentSigner.id],
    }),
    foreignKey({
      name: "document_signature_version_fk",
      columns: [t.workspaceId, t.versionId],
      foreignColumns: [documentVersion.workspaceId, documentVersion.id],
    }),
    foreignKey({
      name: "document_signature_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("document_signature_in_workspace", t.workspaceId),
    forClients("document_signature_client", ofVisibleDocument(t.documentId)),
    forStaff("document_signature_staff", ofVisibleDocument(t.documentId)),
  ],
);

/** Review discussion on a document before it is sent. An AI agent may write these, marked. */
export const documentComment = pgTable(
  "document_comment",
  {
    id: id(),
    workspaceId: workspaceId(),
    documentId: uuid("document_id").notNull(),
    authorId: uuid("author_id").notNull(),
    body: text("body").notNull(),
    /** The flag the comment suggests. Only a person sets the document's own review. */
    flag: reviewFlag("flag"),
    anchor: jsonb("anchor").$type<DocumentCommentAnchor>(),
    /** Written through an AI agent's request. */
    byAgent: boolean("by_agent").default(false).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("document_comment_document_idx").on(t.workspaceId, t.documentId),
    check("document_comment_body_check", sql`char_length(${t.body}) between 1 and 10000`),
    foreignKey({
      name: "document_comment_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [document.workspaceId, document.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_comment_author_fk",
      columns: [t.workspaceId, t.authorId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("document_comment_in_workspace", t.workspaceId),
    notForClients("document_comment_client"),
    forStaff("document_comment_staff", ofVisibleDocument(t.documentId)),
  ],
);

/** Durable, per-recipient signing reminders. Never exposed to client readers. */
export const documentReminder = pgTable(
  "document_reminder",
  {
    id: id(),
    workspaceId: workspaceId(),
    documentId: uuid("document_id").notNull(),
    versionId: uuid("version_id").notNull(),
    recipientId: uuid("recipient_id").notNull(),
    signingStartedAt: timestamp("signing_started_at", { withTimezone: true }).notNull(),
    sentDay: date("sent_day", { mode: "string" }).notNull(),
    status: text("status").default("queued").notNull(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("document_reminder_daily_key").on(t.versionId, t.recipientId, t.sentDay),
    index("document_reminder_pending_idx")
      .on(t.workspaceId, t.nextAttemptAt, t.id)
      .where(sql`${t.status} in ('queued', 'sending')`),
    check(
      "document_reminder_status_check",
      sql`${t.status} in ('queued', 'sending', 'sent', 'skipped', 'failed', 'unconfirmed')`,
    ),
    foreignKey({
      name: "document_reminder_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [document.workspaceId, document.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_reminder_version_fk",
      columns: [t.workspaceId, t.versionId],
      foreignColumns: [documentVersion.workspaceId, documentVersion.id],
    }),
    foreignKey({
      name: "document_reminder_recipient_fk",
      columns: [t.workspaceId, t.recipientId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("document_reminder_in_workspace", t.workspaceId),
    notForClients("document_reminder_client"),
    forStaff("document_reminder_staff", ofVisibleDocument(t.documentId)),
  ],
);

/** One line of a document's legal audit trail (CONTEXT.md, Document event). Never changed. */
export const documentEvent = pgTable(
  "document_event",
  {
    id: id(),
    workspaceId: workspaceId(),
    documentId: uuid("document_id").notNull(),
    membershipId: uuid("membership_id"),
    /** created, changed, review_requested, reviewed, sent, withdrawn, viewed, signed, executed, superseded, voided, expired. */
    type: text("type").notNull(),
    detail: jsonb("detail").$type<JsonObject>().default({}).notNull(),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [
    index("document_event_document_idx").on(t.workspaceId, t.documentId, t.createdAt),
    foreignKey({
      name: "document_event_document_fk",
      columns: [t.workspaceId, t.documentId],
      foreignColumns: [document.workspaceId, document.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "document_event_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("document_event_in_workspace", t.workspaceId),
    forClients("document_event_client", ofVisibleDocument(t.documentId)),
    forStaff("document_event_staff", ofVisibleDocument(t.documentId)),
  ],
);
