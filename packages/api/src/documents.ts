// Documents and signing (CONTEXT.md: Document, Version, Signer, Signature, Document event;
// docs/adr/0015-documents-and-signing.md).
//
// Who may do what:
// - document.view.all sees every document, document.view.project those of their projects,
//   document.view.own those they made and those of deals they own. Row-level security narrows
//   every query to that (docs/database-roles.md), so a document out of reach is "not found".
// - document.create drafts, fills, uploads and asks for review; document.review sets the green,
//   yellow or red flag; document.send sends and withdraws; document.void voids and expires.
// - document.sign_on_behalf signs for the agency, in the app or by uploading a signed scan. Only
//   a person: a request from an AI agent (`agentBehind`) is refused, whatever its permissions.
// - Client members with portal.documents.sign sign for their company in the portal (portal.ts).
// - Agents may draft and comment; their comments are marked. They never sign or send.
import type { Transaction } from "@basewyse/db";
import {
  canMove,
  EDITABLE_STATUSES,
  FIELD_KEY,
  REVIEW_FLAGS,
  SIGNING_STATUSES,
  TEMPLATE_KINDS,
  DOCUMENT_STATUSES,
} from "@basewyse/db/documents";
import type {
  DocumentStatus,
  DocumentCommentAnchor,
  FieldDefinition,
  FieldValue,
  FilledFields,
  JsonObject,
  RestrictedKind,
} from "@basewyse/db/documents";
import {
  company,
  deal,
  document,
  documentComment,
  documentEvent,
  documentSignature,
  documentSigner,
  documentVersion,
  invoice,
  membership,
  programme,
  project,
  template,
  templateVersion,
  user,
  workspace,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { countryChecks } from "@basewyse/db/countries";

import { clientResourceReaders } from "./client-resource.ts";
import type { ClientResource } from "./client-resource.ts";
import { selectContact } from "./contacts.ts";
import type { ApiContext } from "./context.ts";
import { queueDocumentReminder } from "./document-reminders.ts";
import { agentBehind } from "./extensions.ts";
import { endStage } from "./pipeline.ts";
import { audit, countryName, loadParty, partyData, restrictedOf } from "./parties.ts";
import { activeMember, can, requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import { programmeOf } from "./programmes.ts";
import { agencyCountry, companyFacts } from "./records.ts";
import type { Certificate, PartyData } from "./render.ts";
import {
  documentProject,
  factAt,
  isPdf,
  partySlug,
  pdfPageCount,
  uploadedProject,
} from "./render.ts";
import {
  Pdf,
  pdfFile,
  sha256,
  templateLibrary,
  typstFailed,
  versionForRender,
} from "./templates.ts";
import { renderPdf } from "./typst.ts";
import type { Caller } from "./work.ts";
import { announce } from "./work.ts";

// ---------------------------------------------------------------------------------------------
// Shapes

const Status = z.enum(DOCUMENT_STATUSES);
const Flag = z.enum(REVIEW_FLAGS);
const Kind = z.enum(TEMPLATE_KINDS);
const Ref = z.object({ id: z.uuid(), name: z.string() });
const Day = z.iso.date();
const Title = z.string().trim().min(1).max(200);
/** PDFs are up to 25 MB. */
const MAX_PDF = 25_000_000;

const MoneyInput = z.object({
  amountMinor: z.number().int().min(0).max(1_000_000_000_000_000),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
});
const FieldInput = z.union([z.string().max(50_000), MoneyInput]);
const FieldValues = z
  .record(z.string().regex(FIELD_KEY), FieldInput.nullable())
  .refine((value) => Object.keys(value).length <= 60, "Up to 60 fields.");

export const DocumentSummary = z.object({
  id: z.uuid(),
  title: z.string(),
  kind: Kind,
  status: Status,
  review: Flag.nullable(),
  company: Ref.nullable(),
  deal: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  project: Ref.nullable(),
  programme: Ref.nullable(),
  /** Direct attachment. Empty when inherited from the project. */
  programmeId: z.uuid().nullable(),
  /** The template and version it was made from; null for an uploaded PDF. */
  template: z.object({ id: z.uuid(), name: z.string(), version: z.number().int() }).nullable(),
  /** `onPaper`: executed from a signed scan, so its signatures are on the paper, not counted here. */
  signers: z.object({ signed: z.number().int(), total: z.number().int(), onPaper: z.boolean() }),
  sentAt: z.date().nullable(),
  executedAt: z.date().nullable(),
  expiresOn: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type DocumentSummary = z.infer<typeof DocumentSummary>;

const Signature = z.object({
  typedName: z.string(),
  method: z.enum(["portal", "agency", "scan"]),
  signedAt: z.date(),
  ip: z.string().nullable(),
});

export const Signer = z.object({
  id: z.uuid(),
  side: z.enum(["agency", "party"]),
  companyId: z.uuid().nullable(),
  contactId: z.uuid().nullable(),
  name: z.string(),
  email: z.string(),
  title: z.string(),
  membershipId: z.uuid().nullable(),
  /** Their signature on the version out for signing, if they signed it. */
  signature: Signature.nullable(),
});

export const VersionLine = z.object({
  id: z.uuid(),
  number: z.number().int(),
  kind: z.enum(["rendered", "uploaded", "signed_scan", "executed"]),
  fileName: z.string(),
  sha256: z.string(),
  createdAt: z.date(),
});

const PageAnchor = z.object({
  kind: z.literal("page"),
  versionId: z.uuid(),
  page: z.number().int().positive(),
  quote: z.string().trim().min(1).max(500).optional(),
});
const FieldAnchor = z.object({ kind: z.literal("field"), fieldKey: z.string().regex(FIELD_KEY) });
const CommentAnchor = z.discriminatedUnion("kind", [PageAnchor, FieldAnchor]);

const Comment = z.object({
  id: z.uuid(),
  body: z.string(),
  flag: Flag.nullable(),
  byAgent: z.boolean(),
  anchor: z
    .discriminatedUnion("kind", [PageAnchor, FieldAnchor.extend({ templateVersionId: z.uuid() })])
    .nullable(),
  author: z.string(),
  createdAt: z.date(),
});

const EventLine = z.object({
  id: z.uuid(),
  type: z.string(),
  by: z.string().nullable(),
  memberId: z.uuid().nullable(),
  detail: z.custom<JsonObject>((value) => typeof value === "object" && value !== null),
  ip: z.string().nullable(),
  createdAt: z.date(),
});

const DocumentPage = DocumentSummary.extend({
  fields: z.array(z.custom<FieldDefinition>()),
  values: z.record(z.string(), FieldInput),
  /** The parties: the document's company and every party a field names. */
  parties: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      kind: z.string(),
      country: z.string().nullable(),
      countryName: z.string(),
    }),
  ),
  signersList: z.array(Signer),
  /** A signer for a secondary company needs a paper signing workflow. */
  paperOnly: z.boolean(),
  versions: z.array(VersionLine),
  currentVersionId: z.uuid().nullable(),
  executedVersionId: z.uuid().nullable(),
  templateVersionId: z.uuid().nullable(),
  comments: z.array(Comment),
  events: z.array(EventLine),
  invoice: z.object({ id: z.uuid(), number: z.number().int().nullable() }).nullable(),
  amends: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  supersedes: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  supersededBy: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  winsDeal: z.boolean(),
  effectiveOn: z.string().nullable(),
  voidReason: z.string().nullable(),
  executedSha256: z.string().nullable(),
  reviewedBy: z.string().nullable(),
  /**
   * The country rules' add-ons for its parties (starter pack, not legal advice), each with
   * whether the party already has a document made from a template of that key.
   */
  checklist: z.array(
    z.object({
      partyId: z.uuid(),
      partyName: z.string(),
      country: z.string(),
      rule: z.string(),
      key: z.string(),
      label: z.string(),
      why: z.string(),
      applies: z.enum(["yes", "if_processing"]),
      satisfied: z.boolean(),
    }),
  ),
  /** What the caller may do with it now. */
  can: z.object({
    edit: z.boolean(),
    review: z.boolean(),
    comment: z.boolean(),
    remind: z.boolean(),
    send: z.boolean(),
    withdraw: z.boolean(),
    signForAgency: z.boolean(),
    uploadSigned: z.boolean(),
    void: z.boolean(),
    expire: z.boolean(),
    remove: z.boolean(),
    toSow: z.boolean(),
  }),
  /** The company facts its fields read, as they stand on its date: shown, not typed. */
  facts: z.record(z.string(), z.string()),
});
export type DocumentPage = z.infer<typeof DocumentPage>;

const SignerInput = z.object({
  side: z.enum(["agency", "party"]),
  companyId: z.uuid().nullable().optional(),
  contactId: z.uuid().nullable().optional(),
  name: z.string().trim().max(200).default(""),
  email: z.union([z.email().max(254), z.literal("")]).default(""),
  title: z.string().trim().max(120).default(""),
  membershipId: z.uuid().nullable().optional(),
});

const Filters = z
  .object({
    status: z.union([Status, z.literal("open")]).optional(),
    kind: Kind.optional(),
    companyId: z.uuid().optional(),
    dealId: z.uuid().optional(),
    projectId: z.uuid().optional(),
    q: z.string().trim().max(100).optional(),
  })
  .default({});

// ---------------------------------------------------------------------------------------------
// Rules

/** Anyone who sees some documents. */
const VIEW = ["document.view.own", "document.view.project", "document.view.all"] as const;

/** Refuses a request an AI agent made: agents never sign or send (ADR 0015). */
export async function refuseAgent(context: Pick<ApiContext, "headers">, what: string) {
  const agent = await agentBehind(context.headers);
  if (agent) {
    throw new ORPCError("FORBIDDEN", {
      message: `AI agents never ${what}: a person has to. (${agent})`,
      data: { agent },
    });
  }
}

function refuseMove(from: DocumentStatus, to: DocumentStatus) {
  if (!canMove(from, to)) {
    throw new ORPCError("CONFLICT", {
      message: `A document that is ${from.replace("_", " ")} cannot become ${to.replace("_", " ")}.`,
    });
  }
}

function refuseUnlessEditable(status: DocumentStatus) {
  if (!EDITABLE_STATUSES.includes(status)) {
    throw new ORPCError("CONFLICT", {
      message: "Only a draft or a document in review changes. Withdraw it first.",
    });
  }
}

/** Values checked against a version's fields: unknown keys and wrong kinds are refused. */
function checkValues(
  fields: Array<FieldDefinition>,
  values: Record<string, FieldValue | null>,
): FilledFields {
  const byKey = new Map(fields.map((one) => [one.key, one]));
  const clean: FilledFields = {};
  for (const [key, value] of Object.entries(values)) {
    const field = byKey.get(key);
    if (!field) {
      throw new ORPCError("BAD_REQUEST", { message: `The template has no field ${key}.` });
    }
    if (value === null || value === "" || field.kind === "company_fact") {
      continue;
    }
    const wrong = (what: string) =>
      new ORPCError("BAD_REQUEST", { message: `${field.label}: ${what}` });
    if (field.kind === "money") {
      if (typeof value !== "object") {
        throw wrong("give an amount and a currency.");
      }
    } else if (typeof value !== "string") {
      throw wrong("give text.");
    } else if (field.kind === "date" && !Day.safeParse(value).success) {
      throw wrong("give a date as YYYY-MM-DD.");
    } else if (field.kind === "party" && !z.uuid().safeParse(value).success) {
      throw wrong("choose a party.");
    } else if (field.kind === "text" && value.length > 5000) {
      throw wrong("up to 5,000 characters.");
    }
    clean[key] = value;
  }
  return clean;
}

/** The required fields still empty. Company facts count as filled: Records fills them. */
const missingFields = (fields: Array<FieldDefinition>, values: Record<string, FieldValue>) =>
  fields.filter(
    (one) => one.required && one.kind !== "company_fact" && (values[one.key] ?? "") === "",
  );

/** The parties a document names: its company and every party field's value. */
function partyIdsOf(
  row: { companyId: string | null; fields: Record<string, FieldValue> },
  defs: Array<FieldDefinition>,
) {
  const ids = new Set<string>();
  if (row.companyId) {
    ids.add(row.companyId);
  }
  for (const field of defs) {
    const value = row.fields[field.key];
    if (field.kind === "party" && typeof value === "string") {
      ids.add(value);
    }
  }
  return [...ids];
}

// ---------------------------------------------------------------------------------------------
// Reading

const signedCount = sql<number>`(select count(distinct s.signer_id)::int from document_signature s where s.document_id = ${document.id} and s.version_id = ${document.currentVersionId})`;
const signerCount = sql<number>`(select count(*)::int from document_signer s where s.document_id = ${document.id})`;
const onPaper = sql<boolean>`exists (select 1 from document_version v where v.id = ${document.executedVersionId} and v.kind = 'signed_scan')`;

/** Documents matching `where` that the transaction may see, newest change first. */
/**
 * Documents out for signing with a line the member may sign for the agency and has not signed on
 * the version that was sent: theirs by name, or open to anyone allowed to sign for the agency.
 * The caller checks document.sign_on_behalf first.
 */
export function toSignBy(membershipId: string): SQL | undefined {
  return and(
    inArray(document.status, SIGNING_STATUSES),
    sql`(${document.expiresOn} is null or ${document.expiresOn} >= ${utcDay()}::date)`,
    sql`exists (
      select 1 from ${documentSigner} as s
      where s.document_id = ${document.id}
        and s.side = 'agency'
        and (s.membership_id is null or s.membership_id = ${membershipId})
        and not exists (
          select 1 from ${documentSignature} as g
          where g.signer_id = s.id and g.version_id = ${document.currentVersionId}
        )
    )`,
  );
}

export async function loadDocuments(tx: Transaction, where?: SQL): Promise<Array<DocumentSummary>> {
  const rows = await tx
    .select({
      id: document.id,
      title: document.title,
      kind: document.kind,
      status: document.status,
      review: document.review,
      companyId: company.id,
      companyName: company.name,
      dealId: deal.id,
      dealTitle: deal.title,
      projectId: project.id,
      projectName: project.name,
      programmeId: document.programmeId,
      effectiveProgrammeId: programme.id,
      programmeName: programme.name,
      templateId: template.id,
      templateName: template.name,
      templateVersion: templateVersion.version,
      signed: signedCount,
      total: signerCount,
      onPaper,
      sentAt: document.sentAt,
      executedAt: document.executedAt,
      expiresOn: document.expiresOn,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
    })
    .from(document)
    .leftJoin(company, eq(company.id, document.companyId))
    .leftJoin(deal, eq(deal.id, document.dealId))
    .leftJoin(project, eq(project.id, document.projectId))
    .leftJoin(
      programme,
      eq(programme.id, sql`coalesce(${document.programmeId}, ${project.programmeId})`),
    )
    .leftJoin(templateVersion, eq(templateVersion.id, document.templateVersionId))
    .leftJoin(template, eq(template.id, templateVersion.templateId))
    .where(where)
    .orderBy(desc(document.updatedAt))
    .limit(500);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    kind: row.kind,
    status: row.status,
    review: row.review,
    company: row.companyId ? { id: row.companyId, name: row.companyName ?? "" } : null,
    deal: row.dealId ? { id: row.dealId, title: row.dealTitle ?? "" } : null,
    project: row.projectId ? { id: row.projectId, name: row.projectName ?? "" } : null,
    programme: row.effectiveProgrammeId
      ? { id: row.effectiveProgrammeId, name: row.programmeName ?? "" }
      : null,
    programmeId: row.programmeId,
    template:
      row.templateId && row.templateVersion
        ? { id: row.templateId, name: row.templateName ?? "", version: row.templateVersion }
        : null,
    signers: {
      signed: row.status === "draft" ? 0 : row.signed,
      total: row.total,
      onPaper: row.onPaper,
    },
    sentAt: row.sentAt,
    executedAt: row.executedAt,
    expiresOn: row.expiresOn,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

/** One document's row, or NOT_FOUND if the transaction may not see it. */
export async function documentRow(tx: Transaction, id: string, lock: boolean | "share" = false) {
  const query = tx.select().from(document).where(eq(document.id, id));
  const [row] = lock ? await query.for(lock === "share" ? "share" : "update") : await query;
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such document." });
  }
  return row;
}
export type DocumentRow = Awaited<ReturnType<typeof documentRow>>;

export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

export function signingOpen(row: DocumentRow) {
  return SIGNING_STATUSES.includes(row.status) && (!row.expiresOn || row.expiresOn >= utcDay());
}

/** The last signer, if every line on the pending version has signed. The caller holds the row. */
export async function signedToCompletion(tx: Transaction, row: DocumentRow) {
  if (!SIGNING_STATUSES.includes(row.status) || !row.currentVersionId) {
    return null;
  }
  const [actor] = await tx
    .select({ id: documentSignature.membershipId })
    .from(documentSignature)
    .where(
      and(
        eq(documentSignature.documentId, row.id),
        eq(documentSignature.versionId, row.currentVersionId),
        sql`not exists (
          select 1 from ${documentSigner} s where s.document_id = ${row.id}
            and not exists (
              select 1 from ${documentSignature} g
              where g.signer_id = s.id and g.version_id = ${row.currentVersionId}
            )
        )`,
      ),
    )
    .orderBy(desc(documentSignature.signedAt), desc(documentSignature.id))
    .limit(1);
  return actor ?? null;
}

/** A document's signers with their signatures on the version out for signing. */
export async function signersOf(tx: Transaction, row: DocumentRow) {
  const signers = await tx
    .select({
      id: documentSigner.id,
      side: documentSigner.side,
      companyId: documentSigner.companyId,
      contactId: documentSigner.contactId,
      name: documentSigner.name,
      email: documentSigner.email,
      title: documentSigner.title,
      membershipId: documentSigner.membershipId,
    })
    .from(documentSigner)
    .where(eq(documentSigner.documentId, row.id))
    .orderBy(asc(documentSigner.position), asc(documentSigner.createdAt));
  const signatures = row.currentVersionId
    ? await tx
        .select({
          signerId: documentSignature.signerId,
          typedName: documentSignature.typedName,
          method: documentSignature.method,
          signedAt: documentSignature.signedAt,
          ip: documentSignature.ip,
        })
        .from(documentSignature)
        .where(
          and(
            eq(documentSignature.documentId, row.id),
            eq(documentSignature.versionId, row.currentVersionId),
          ),
        )
    : [];
  const bySigner = new Map(signatures.map((one) => [one.signerId, one]));
  return signers.map((one) => {
    const signed = bySigner.get(one.id);
    return {
      ...one,
      signature: signed
        ? {
            typedName: signed.typedName,
            method: signed.method,
            signedAt: signed.signedAt,
            ip: signed.ip,
          }
        : null,
    };
  });
}

export async function versionsOf(tx: Transaction, documentId: string) {
  return tx
    .select({
      id: documentVersion.id,
      number: documentVersion.number,
      kind: documentVersion.kind,
      fileName: documentVersion.fileName,
      sha256: documentVersion.sha256,
      createdAt: documentVersion.createdAt,
    })
    .from(documentVersion)
    .where(eq(documentVersion.documentId, documentId))
    .orderBy(desc(documentVersion.number));
}

const personName = sql<string>`coalesce(nullif(${user.name}, ''), split_part(${user.email}, '@', 1))`;

export async function eventsOf(tx: Transaction, documentId: string) {
  return tx
    .select({
      id: documentEvent.id,
      type: documentEvent.type,
      by: sql<string | null>`case when ${user.id} is null then null else ${personName} end`,
      memberId: documentEvent.membershipId,
      detail: documentEvent.detail,
      ip: documentEvent.ip,
      createdAt: documentEvent.createdAt,
    })
    .from(documentEvent)
    .leftJoin(membership, eq(membership.id, documentEvent.membershipId))
    .leftJoin(user, eq(user.id, membership.userId))
    .where(eq(documentEvent.documentId, documentId))
    .orderBy(asc(documentEvent.createdAt));
}

/** The fields of the version a document is made from; none for an uploaded PDF. */
async function fieldsOf(tx: Transaction, row: DocumentRow) {
  if (!row.templateVersionId) {
    return [];
  }
  const [version] = await tx
    .select({ fields: templateVersion.fields })
    .from(templateVersion)
    .where(eq(templateVersion.id, row.templateVersionId));
  return version?.fields ?? [];
}

async function loadPage(tx: Transaction, caller: Caller, id: string): Promise<DocumentPage> {
  const row = await documentRow(tx, id);
  const [summary] = await loadDocuments(tx, eq(document.id, id));
  const fields = await fieldsOf(tx, row);
  const partyIds = partyIdsOf(row, fields);
  const parties = partyIds.length
    ? await tx
        .select({
          id: company.id,
          name: company.name,
          kind: company.kind,
          country: company.country,
        })
        .from(company)
        .where(inArray(company.id, partyIds))
    : [];
  const comments = await tx
    .select({
      id: documentComment.id,
      body: documentComment.body,
      flag: documentComment.flag,
      byAgent: documentComment.byAgent,
      anchor: documentComment.anchor,
      author: personName,
      createdAt: documentComment.createdAt,
    })
    .from(documentComment)
    .innerJoin(membership, eq(membership.id, documentComment.authorId))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(documentComment.documentId, id))
    .orderBy(asc(documentComment.createdAt));
  const related = async (docId: string | null) => {
    if (!docId) {
      return null;
    }
    const [one] = await tx
      .select({ id: document.id, title: document.title })
      .from(document)
      .where(eq(document.id, docId));
    return one ?? null;
  };
  const [supersededBy] = await tx
    .select({ id: document.id, title: document.title })
    .from(document)
    .where(and(eq(document.supersedesId, id), eq(document.status, "executed")));
  const [linkedInvoice] = row.invoiceId
    ? await tx
        .select({ id: invoice.id, number: invoice.number })
        .from(invoice)
        .where(eq(invoice.id, row.invoiceId))
    : [];
  const [reviewer] = row.reviewedById
    ? await tx
        .select({ name: personName })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(eq(membership.id, row.reviewedById))
    : [];
  const editable = EDITABLE_STATUSES.includes(row.status);
  const signing = signingOpen(row);
  const signers = await signersOf(tx, row);
  return {
    ...summary,
    fields,
    values: row.fields,
    parties: parties.map((one) => ({ ...one, countryName: countryName(one.country) })),
    signersList: signers,
    paperOnly: needsSignedScan(signers, row.companyId),
    versions: await versionsOf(tx, id),
    currentVersionId: row.currentVersionId,
    executedVersionId: row.executedVersionId,
    templateVersionId: row.templateVersionId,
    comments,
    events: await eventsOf(tx, id),
    invoice: linkedInvoice ?? null,
    amends: await related(row.amendsId),
    supersedes: await related(row.supersedesId),
    supersededBy: supersededBy ?? null,
    winsDeal: row.winsDeal,
    effectiveOn: row.effectiveOn,
    voidReason: row.voidReason,
    executedSha256: row.executedSha256,
    reviewedBy: reviewer?.name ?? null,
    checklist: await checklistFor(tx, row, parties),
    can: {
      edit: editable && can(caller, "document.create"),
      review: editable && can(caller, "document.review"),
      comment: can(caller, "document.create") || can(caller, "document.review"),
      remind:
        signing &&
        row.review !== "red" &&
        signers.some((one) => !one.signature) &&
        can(caller, "document.send"),
      send: editable && can(caller, "document.send"),
      withdraw:
        (row.status === "sent" || row.status === "in_review") && can(caller, "document.send"),
      signForAgency:
        signing &&
        can(caller, "document.sign_on_behalf") &&
        signers.some(
          (one) =>
            one.side === "agency" &&
            !one.signature &&
            (one.membershipId === null || one.membershipId === caller.membership.id),
        ),
      uploadSigned: (editable || signing) && can(caller, "document.sign_on_behalf"),
      void:
        [...EDITABLE_STATUSES, ...SIGNING_STATUSES].includes(row.status) &&
        can(caller, "document.void"),
      expire: canMove(row.status, "expired") && can(caller, "document.void"),
      remove: row.status === "draft" && can(caller, "document.create"),
      toSow: row.kind === "proposal" && row.status !== "void" && can(caller, "document.create"),
    },
    facts: await factsShown(tx, row, fields),
  };
}

/** The company facts a document's fields read, written out as text. */
async function factsShown(tx: Transaction, row: DocumentRow, fields: Array<FieldDefinition>) {
  const wanted = fields.filter((one) => one.kind === "company_fact");
  if (wanted.length === 0) {
    return {};
  }
  const facts = await companyFacts(
    tx,
    row.workspaceId,
    row.effectiveOn ?? new Date().toISOString().slice(0, 10),
  );
  const shown: Record<string, string> = {};
  for (const field of wanted) {
    const key = field.fact ?? field.key;
    const value = factAt(facts, key);
    shown[key] =
      value === undefined || value === null
        ? ""
        : typeof value === "string"
          ? value
          : JSON.stringify(value);
  }
  return shown;
}

/** Each party's country add-ons, and whether a document of that template key covers it. */
async function checklistFor(
  tx: Transaction,
  row: DocumentRow,
  parties: Array<{ id: string; name: string; country: string | null }>,
) {
  const home = await agencyCountry(tx, row.workspaceId);
  const lines = [];
  for (const party of parties) {
    for (const check of countryChecks(party.country, home)) {
      const [covered] = await tx
        .select({ id: document.id })
        .from(document)
        .innerJoin(templateVersion, eq(templateVersion.id, document.templateVersionId))
        .innerJoin(template, eq(template.id, templateVersion.templateId))
        .where(
          and(
            eq(document.companyId, party.id),
            eq(template.key, check.addOn.key),
            inArray(document.status, ["draft", "in_review", "sent", "partly_signed", "executed"]),
          ),
        )
        .limit(1);
      lines.push({
        partyId: party.id,
        partyName: party.name,
        country: check.country,
        rule: check.rule,
        key: check.addOn.key,
        label: check.addOn.label,
        why: check.addOn.why,
        applies: check.applies,
        satisfied: Boolean(covered),
      });
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// Writing

/** Writes one line of a document's audit trail. */
export async function documentEventLine(
  tx: Transaction,
  context: { workspaceId: string; membership?: { id: string } | null; clientAddress?: string },
  documentId: string,
  type: string,
  detail: JsonObject = {},
) {
  await tx.insert(documentEvent).values({
    workspaceId: context.workspaceId,
    documentId,
    membershipId: context.membership?.id ?? null,
    type,
    detail,
    ip: context.clientAddress ?? null,
  });
}

/** Tells everyone who does the work, and the document's company's client members once it is out. */
export async function announceDocument(
  context: Pick<ApiContext, "realtime">,
  workspaceId: string,
  documentId: string,
  clients: Array<string> = [],
) {
  await announce(context, { type: "document.changed", workspaceId, documentId });
  if (clients.length > 0) {
    await announce(context, { type: "document.changed", workspaceId, documentId, to: clients });
  }
}

async function nextVersionNumber(tx: Transaction, documentId: string) {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${documentVersion.number}), 0)::int` })
    .from(documentVersion)
    .where(eq(documentVersion.documentId, documentId));
  return (row?.n ?? 0) + 1;
}

/** Adds a frozen version. The database checks its hash and never lets it change. */
export async function addVersion(
  tx: Transaction,
  workspaceId: string,
  documentId: string,
  version: {
    kind: "rendered" | "uploaded" | "signed_scan" | "executed";
    fileName: string;
    pdf: Uint8Array;
    createdById: string | null;
  },
) {
  const id = crypto.randomUUID();
  const hash = sha256(version.pdf);
  await tx.insert(documentVersion).values({
    id,
    workspaceId,
    documentId,
    number: await nextVersionNumber(tx, documentId),
    kind: version.kind,
    fileName: version.fileName,
    pdf: version.pdf,
    sha256: hash,
    createdById: version.createdById,
  });
  return { id, sha256: hash };
}

/** A file name from a title: letters, digits and dashes. */
export const fileNameOf = (title: string, suffix = "") =>
  `${
    title
      .normalize("NFKD")
      .replaceAll(/[^A-Za-z0-9]+/g, "-")
      .replaceAll(/^-|-$/g, "")
      .slice(0, 80) || "document"
  }${suffix}.pdf`;

/** Whether a template uses a party's identity number. */
const mentionsIdentity = (text: string) => /\bid_number\b/.test(text);

/**
 * Whether a template uses a party's identity number: in its own source, or in a template file it
 * imports (`/lib/parties.typ`, say), which is where a contracts repository keeps party blocks.
 */
function usesIdentity(
  source: string,
  library: ReadonlyArray<{ path: string; content: Uint8Array }>,
) {
  if (mentionsIdentity(source)) {
    return true;
  }
  const decoder = new TextDecoder();
  return library.some(
    (file) =>
      file.path.endsWith(".typ") &&
      source.includes(`/${file.path}`) &&
      mentionsIdentity(decoder.decode(file.content)),
  );
}

/**
 * Renders a template-made document: DRAFT across it unless `draft` is false. Identity numbers go
 * in only when the template uses them and `identity` allows it; otherwise they read [restricted].
 */
export async function renderDocument(
  tx: Transaction,
  caller: Caller & Pick<ApiContext, "clientAddress">,
  row: DocumentRow,
  options: { draft: boolean; identity: boolean },
) {
  if (!row.templateVersionId) {
    throw new ORPCError("CONFLICT", { message: "An uploaded document is not rendered." });
  }
  const version = await versionForRender(tx, row.templateVersionId);
  const ids = partyIdsOf(row, version.fields);
  const parties = new Map<string, PartyData>();
  const taken = new Set<string>();
  const library = await templateLibrary(tx);
  const identityUsed = usesIdentity(version.source, library);
  let included = false;
  for (const id of ids) {
    const party = await loadParty(tx, id);
    let numbers: Array<{ label: string; value: string }> = [];
    if (identityUsed) {
      if (options.identity) {
        const kinds: Array<RestrictedKind> = ["identity"];
        numbers = await restrictedOf(tx, id, kinds);
        if (numbers.length > 0) {
          included = true;
          await audit(
            tx,
            caller,
            "party.restricted.used",
            { type: "company", id },
            {
              document: row.id,
              labels: numbers.map((one) => one.label),
            },
          );
        }
      } else {
        numbers = [{ label: "[restricted]", value: "[restricted]" }];
      }
      // A party with no number on record still renders, with a gap to fill in, rather than
      // failing on a key the template reads.
      if (numbers.length === 0) {
        const kind = party.details.id_type;
        numbers = [{ label: typeof kind === "string" ? kind : "[ID type]", value: "[ID number]" }];
      }
    }
    parties.set(id, partyData(party, partySlug(party.name, taken), numbers));
  }
  const day = row.effectiveOn ?? new Date().toISOString().slice(0, 10);
  const project = documentProject({
    template: version,
    library,
    company: await companyFacts(tx, row.workspaceId, day),
    parties,
    values: row.fields,
    draft: options.draft,
    createdAt: row.sentAt ?? row.createdAt,
  });
  return { project, included };
}

/** The PDF bytes of a version, checked against its hash: a mismatch is never handed out. */
export async function versionBytes(tx: Transaction, documentId: string, versionId: string) {
  const [row] = await tx
    .select({
      pdf: documentVersion.pdf,
      sha256: documentVersion.sha256,
      fileName: documentVersion.fileName,
      kind: documentVersion.kind,
    })
    .from(documentVersion)
    .where(and(eq(documentVersion.id, versionId), eq(documentVersion.documentId, documentId)));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such version." });
  }
  if (sha256(row.pdf) !== row.sha256) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "This file no longer matches the hash it was locked with. Nothing was shown.",
    });
  }
  return row;
}

async function anchorFor(
  tx: Transaction,
  row: DocumentRow,
  anchor: z.infer<typeof CommentAnchor> | undefined,
): Promise<DocumentCommentAnchor | null> {
  if (!anchor) {
    return null;
  }
  if (anchor.kind === "field") {
    const fields = await fieldsOf(tx, row);
    if (!row.templateVersionId || !fields.some((one) => one.key === anchor.fieldKey)) {
      throw new ORPCError("BAD_REQUEST", { message: "Select a field on this template version." });
    }
    return { ...anchor, templateVersionId: row.templateVersionId };
  }
  const { pdf } = await versionBytes(tx, row.id, anchor.versionId);
  if (anchor.page > (await pdfPageCount(pdf))) {
    throw new ORPCError("BAD_REQUEST", { message: "That page does not exist in this version." });
  }
  return anchor;
}

/**
 * The PDF a member opens for a document: a draft rendered now, marked DRAFT; otherwise the newest
 * version, or the one asked for.
 */
export async function documentPdf(
  tx: Transaction,
  caller: Caller & Pick<ApiContext, "clientAddress">,
  id: string,
  versionId?: string,
) {
  const row = await documentRow(tx, id);
  if (!versionId && EDITABLE_STATUSES.includes(row.status) && row.templateVersionId) {
    const { project } = await renderDocument(tx, caller, row, {
      draft: true,
      identity: can(caller, "party.identity.view"),
    });
    return { kind: "render" as const, project, fileName: fileNameOf(row.title, "-draft") };
  }
  const chosen = versionId ?? row.executedVersionId ?? row.currentVersionId;
  const latest = chosen ?? (await versionsOf(tx, id))[0]?.id;
  if (!latest) {
    throw new ORPCError("NOT_FOUND", { message: "This document has no PDF yet." });
  }
  const bytes = await versionBytes(tx, id, latest);
  if (caller.membership.client) {
    if (bytes.kind === "uploaded" && row.currentVersionId !== latest) {
      throw new ORPCError("NOT_FOUND", { message: "No such version." });
    }
    await recordDocumentView(tx, caller, id, latest);
  }
  return { kind: "frozen" as const, versionId: latest, pdf: bytes.pdf, fileName: bytes.fileName };
}

/** Consecutive requests for one version record its first view once per portal membership. */
export async function recordDocumentView(
  tx: Transaction,
  context: Caller & Pick<ApiContext, "clientAddress">,
  documentId: string,
  versionId: string,
) {
  const key = `document-view:${context.membership.id}:${versionId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  const [seen] = await tx
    .select({ id: documentEvent.id })
    .from(documentEvent)
    .where(
      and(
        eq(documentEvent.documentId, documentId),
        eq(documentEvent.type, "viewed"),
        eq(documentEvent.membershipId, context.membership.id),
        sql`${documentEvent.detail}->>'version' = ${versionId}`,
      ),
    )
    .limit(1);
  if (!seen) {
    await documentEventLine(tx, context, documentId, "viewed", { version: versionId });
  }
}

/** Turns what `documentPdf` found into PDF bytes, rendering a draft if that is what it is. */
export async function pdfOf(found: Awaited<ReturnType<typeof documentPdf>>) {
  if (found.kind === "frozen") {
    return { pdf: found.pdf, fileName: found.fileName };
  }
  return { pdf: await renderPdf(found.project).catch(typstFailed), fileName: found.fileName };
}

const UTC = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

/**
 * The instance's own step after a signature: if every signer has now signed the version out for
 * signing, the executed PDF is made from that version's pages and the signing record, hashed and
 * locked; the document it supersedes becomes superseded; and its deal is won if it says so.
 * Otherwise a sent document becomes partly signed. Runs as the server's own work, locking the
 * document's row, so two last signatures at once execute it once.
 */
export async function executeIfSigned(
  context: Pick<ApiContext, "database" | "realtime">,
  workspaceId: string,
  documentId: string,
  actor: { id: string },
) {
  const outcome = await context.database.withWorkspace(
    workspaceId,
    async (tx) => {
      const row = await documentRow(tx, documentId, true);
      if (!SIGNING_STATUSES.includes(row.status) || !row.currentVersionId) {
        return null;
      }
      const signers = await signersOf(tx, row);
      const signed = signers.filter((one) => one.signature);
      if (signed.length === 0) {
        return null;
      }
      const at = { workspaceId, membership: actor };
      if (signed.length < signers.length) {
        if (row.status === "sent") {
          await tx
            .update(document)
            .set({ status: "partly_signed" })
            .where(eq(document.id, documentId));
        }
        return { executed: false, scope: row, dealId: row.dealId };
      }
      const current = await versionBytes(tx, documentId, row.currentVersionId);
      const pages = await pdfPageCount(current.pdf);
      const [agency] = await tx
        .select({ name: workspace.name })
        .from(workspace)
        .where(eq(workspace.id, workspaceId));
      const names = new Map<string, string>();
      for (const one of signers) {
        if (one.companyId && !names.has(one.companyId)) {
          names.set(one.companyId, (await loadParty(tx, one.companyId)).name);
        }
      }
      const executedAt = new Date();
      const certificate: Certificate = {
        title: row.title,
        signedSha256: sha256(current.pdf),
        executedAt: `${UTC.format(executedAt)} UTC`,
        signatures: signed.map((one) => ({
          name: one.signature?.typedName ?? one.name,
          for: one.companyId ? (names.get(one.companyId) ?? "") : (agency?.name ?? "The agency"),
          method: one.signature?.method ?? "portal",
          signedAt: one.signature ? `${UTC.format(one.signature.signedAt)}` : "",
          ip: one.signature?.ip ?? null,
        })),
      };
      const pdf = await renderPdf(
        uploadedProject({
          pdf: current.pdf,
          pages: Math.max(pages, 1),
          draft: false,
          certificate,
          createdAt: executedAt,
        }),
      );
      const version = await addVersion(tx, workspaceId, documentId, {
        kind: "executed",
        fileName: fileNameOf(row.title, "-executed"),
        pdf,
        createdById: null,
      });
      await lockExecuted(tx, at, row, version, executedAt);
      return { executed: true, scope: row, dealId: row.dealId };
    },
    { membershipId: actor.id },
  );
  if (outcome) {
    await afterExecution(context, workspaceId, documentId, outcome);
  }
  return outcome;
}

/** Marks a document executed with its locked version, and does what executing it means. */
async function lockExecuted(
  tx: Transaction,
  at: { workspaceId: string; membership: { id: string }; clientAddress?: string },
  row: DocumentRow,
  version: { id: string; sha256: string },
  executedAt: Date,
) {
  if (row.status === "draft" || row.status === "in_review") {
    await tx
      .update(document)
      .set({ status: "sent", sentAt: executedAt })
      .where(eq(document.id, row.id));
  }
  await tx
    .update(document)
    .set({
      status: "executed",
      executedVersionId: version.id,
      executedSha256: version.sha256,
      executedAt,
    })
    .where(eq(document.id, row.id));
  await documentEventLine(tx, at, row.id, "executed", { sha256: version.sha256 });
  if (row.supersedesId) {
    const [old] = await tx
      .update(document)
      .set({ status: "superseded" })
      .where(and(eq(document.id, row.supersedesId), eq(document.status, "executed")))
      .returning({ id: document.id });
    if (old) {
      await documentEventLine(tx, at, old.id, "superseded", { by: row.id });
    }
  }
  if (row.winsDeal && row.dealId) {
    await tx
      .update(deal)
      .set({
        stageId: await endStage(tx, "won"),
        outcome: "won",
        closedAt: executedAt,
        closedReason: `Signed: ${row.title}`,
        lostReasonId: null,
      })
      .where(and(eq(deal.id, row.dealId), eq(deal.outcome, "open")));
  }
}

async function afterExecution(
  context: Pick<ApiContext, "database" | "realtime">,
  workspaceId: string,
  documentId: string,
  outcome: { executed: boolean; scope: ClientResource; dealId: string | null },
) {
  const clients = await context.database.withWorkspace(workspaceId, (tx) =>
    clientResourceReaders(tx, outcome.scope, "portal.documents.view"),
  );
  await announceDocument(context, workspaceId, documentId, clients);
  if (outcome.executed && outcome.dealId) {
    await announce(context, { type: "deal.changed", workspaceId, dealId: outcome.dealId });
  }
}

/** Signers to start a document with: one for the agency, one for its company if it has one. */
async function defaultSigners(tx: Transaction, companyId: string | null) {
  const signers: Array<z.infer<typeof SignerInput>> = [
    { side: "agency", name: "", email: "", title: "" },
  ];
  if (companyId) {
    const party = await loadParty(tx, companyId);
    signers.push({
      side: "party",
      companyId,
      name: party.signatoryName,
      email: "",
      title: party.signatoryTitle,
    });
  }
  return signers;
}

async function replaceSigners(
  tx: Transaction,
  caller: Caller,
  documentId: string,
  signers: Array<z.infer<typeof SignerInput>>,
) {
  const contacts = new Set<string>();
  const members = new Set<string>();
  const existing = signers.some((one) => one.contactId)
    ? await tx.select().from(documentSigner).where(eq(documentSigner.documentId, documentId))
    : [];
  const rows: Array<typeof documentSigner.$inferInsert> = [];
  for (const [position, one] of signers.entries()) {
    if (one.side === "party" && !one.companyId) {
      throw new ORPCError("BAD_REQUEST", { message: "A party's signer names the party." });
    }
    if (one.side === "agency" && (one.companyId || one.contactId)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "An agency signer cannot name a party or contact.",
      });
    }
    if (
      (one.contactId && contacts.has(one.contactId)) ||
      (one.membershipId && members.has(one.membershipId))
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "A contact or member may be chosen only once.",
      });
    }
    if (one.contactId) {
      contacts.add(one.contactId);
    }
    if (one.membershipId) {
      members.add(one.membershipId);
    }
    const previous = one.contactId
      ? existing.find(
          (line) =>
            line.contactId === one.contactId &&
            line.companyId === one.companyId &&
            line.name === one.name &&
            line.email === one.email &&
            line.title === one.title,
        )
      : undefined;
    let details: Pick<typeof one, "name" | "email" | "title"> = previous ?? one;
    if (one.contactId && !previous) {
      requirePermission(caller, "contact.view.all");
      const selected = await selectContact(tx, one.contactId, one.companyId ?? undefined);
      if (!selected.email) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Add an email address to this contact before choosing them as a signer.",
        });
      }
      details = { name: selected.name, email: selected.email, title: selected.title };
    }
    if (one.membershipId) {
      const [member] = await tx
        .select({ client: membership.client, companyId: membership.companyId, email: user.email })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(and(eq(membership.id, one.membershipId), activeMember));
      const fits =
        member &&
        (one.side === "agency"
          ? !member.client
          : member.client && member.companyId === one.companyId);
      if (!fits) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            one.side === "agency"
              ? "The agency's signer is a team member."
              : "A party's signer is a client member of that party.",
        });
      }
      if (
        one.contactId &&
        previous?.membershipId !== one.membershipId &&
        (!details.email || member.email.trim().toLowerCase() !== details.email)
      ) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Choose the client member with this contact's email.",
        });
      }
    }
    rows.push({
      workspaceId: caller.workspaceId,
      documentId,
      side: one.side,
      companyId: one.side === "party" ? (one.companyId ?? null) : null,
      contactId: one.contactId ?? null,
      name: details.name,
      email: details.email,
      title: details.title,
      membershipId: one.membershipId ?? null,
      position,
    });
  }
  await tx.delete(documentSigner).where(eq(documentSigner.documentId, documentId));
  if (rows.length > 0) {
    await tx.insert(documentSigner).values(rows);
  }
}

/** A signer for a party must name the document's company or a party field. */
function checkSignerParties(
  signers: Array<Pick<z.infer<typeof SignerInput>, "side" | "companyId">>,
  parties: Array<string>,
) {
  if (signers.some((one) => one.side === "party" && !parties.includes(one.companyId ?? ""))) {
    throw new ORPCError("BAD_REQUEST", {
      message: "A party signer must belong to a party named on this document.",
    });
  }
}

/** The portal reaches only the document's primary company. */
function needsSignedScan(
  signers: Array<Pick<z.infer<typeof SignerInput>, "side" | "companyId">>,
  companyId: string | null,
) {
  return signers.some((one) => one.side === "party" && one.companyId !== companyId);
}

/** Checks a link to a deal, project, invoice or another document is one the caller can see. */
async function checkLinks(
  tx: Transaction,
  links: {
    dealId?: string | null;
    projectId?: string | null;
    invoiceId?: string | null;
    companyId?: string | null;
    amendsId?: string | null;
    supersedesId?: string | null;
  },
) {
  const exists = async (
    table: typeof deal | typeof project | typeof invoice | typeof company | typeof document,
    id: string | null | undefined,
    what: string,
  ) => {
    if (!id) {
      return;
    }
    const [row] = await tx.select({ id: table.id }).from(table).where(eq(table.id, id));
    if (!row) {
      throw new ORPCError("BAD_REQUEST", { message: `No such ${what} you can see.` });
    }
  };
  await exists(deal, links.dealId, "deal");
  await exists(project, links.projectId, "project");
  await exists(invoice, links.invoiceId, "invoice");
  await exists(company, links.companyId, "party");
  for (const [id, what] of [
    [links.amendsId, "amended"],
    [links.supersedesId, "superseded"],
  ] as const) {
    if (id) {
      const [row] = await tx
        .select({ status: document.status })
        .from(document)
        .where(eq(document.id, id));
      if (!row || row.status !== "executed") {
        throw new ORPCError("BAD_REQUEST", {
          message: `The ${what} document must be an executed one you can see.`,
        });
      }
    }
  }
}

/** Creates a draft document. Shared by `document.create` and proposals made from deals. */
export async function createDocument(
  tx: Transaction,
  caller: Caller,
  input: {
    templateVersionId: string;
    title?: string;
    companyId?: string | null;
    dealId?: string | null;
    projectId?: string | null;
    programmeId?: string | null;
    invoiceId?: string | null;
    amendsId?: string | null;
    supersedesId?: string | null;
    winsDeal?: boolean;
    fields?: Record<string, FieldValue | null>;
    kind?: (typeof TEMPLATE_KINDS)[number];
  },
) {
  const version = await versionForRender(tx, input.templateVersionId);
  await checkLinks(tx, input);
  await programmeOf(
    tx,
    input.companyId ?? null,
    input.projectId ?? null,
    input.programmeId ?? null,
  );
  const fields = checkValues(version.fields, input.fields ?? {});
  // A first party field takes the document's company, if it has one and the field is empty.
  const firstParty = version.fields.find((one) => one.kind === "party");
  if (firstParty && input.companyId && !fields[firstParty.key]) {
    fields[firstParty.key] = input.companyId;
  }
  const kind = input.kind ?? version.kind;
  const id = crypto.randomUUID();
  await tx.insert(document).values({
    id,
    workspaceId: caller.workspaceId,
    title: input.title ?? version.name,
    kind,
    templateVersionId: version.id,
    fields,
    companyId: input.companyId ?? null,
    dealId: input.dealId ?? null,
    projectId: input.projectId ?? null,
    programmeId: input.programmeId ?? null,
    invoiceId: input.invoiceId ?? null,
    amendsId: input.amendsId ?? null,
    supersedesId: input.supersedesId ?? null,
    winsDeal: input.winsDeal ?? (Boolean(input.dealId) && (kind === "sow" || kind === "contract")),
    createdById: caller.membership.id,
  });
  await replaceSigners(tx, caller, id, await defaultSigners(tx, input.companyId ?? null));
  await documentEventLine(tx, caller, id, "created", {
    template: version.name,
    version: version.version,
  });
  return id;
}

/** The template version proposals are written from by default: a proposal template, else a SOW. */
async function proposalTemplate(tx: Transaction) {
  const [found] = await tx
    .select({ id: templateVersion.id })
    .from(templateVersion)
    .innerJoin(template, eq(template.id, templateVersion.templateId))
    .where(inArray(template.kind, ["proposal", "sow"]))
    .orderBy(sql`${template.kind} = 'proposal' desc`, desc(templateVersion.version))
    .limit(1);
  return found?.id;
}

// ---------------------------------------------------------------------------------------------
// Procedures

const IdInput = z.object({ id: z.uuid() });
export const SignInput = IdInput.extend({
  expectedVersionId: z.uuid(),
  typedName: z.string().trim().min(2).max(120),
  consent: z.literal(true, "Tick that you agree to sign electronically."),
});

export function requireSigningVersion(row: DocumentRow, expectedVersionId: string) {
  if (row.currentVersionId !== expectedVersionId) {
    throw new ORPCError("CONFLICT", {
      message: "The version awaiting signature changed. Open it and review it before signing.",
    });
  }
}

export const documentProcedures = {
  /** The documents the caller may see, newest change first, filtered. */
  list: teamProcedure
    .route({ method: "GET", path: "/documents", summary: "List documents" })
    .input(Filters)
    .output(z.array(DocumentSummary))
    .handler(({ input, context }) => {
      requireAny(context, VIEW);
      return context.inWorkspace((tx) =>
        loadDocuments(
          tx,
          and(
            input.status === "open"
              ? inArray(document.status, ["draft", "in_review", "sent", "partly_signed"])
              : input.status
                ? eq(document.status, input.status)
                : undefined,
            input.kind ? eq(document.kind, input.kind) : undefined,
            input.companyId ? eq(document.companyId, input.companyId) : undefined,
            input.dealId ? eq(document.dealId, input.dealId) : undefined,
            input.projectId ? eq(document.projectId, input.projectId) : undefined,
            input.q
              ? or(ilike(document.title, `%${input.q}%`), ilike(company.name, `%${input.q}%`))
              : undefined,
          ),
        ),
      );
    }),

  /** One document: its fields, parties, signers, versions, review and audit trail. */
  get: teamProcedure
    .route({ method: "GET", path: "/documents/{id}", summary: "A document" })
    .input(IdInput)
    .output(DocumentPage)
    .handler(({ input, context }) => {
      requireAny(context, VIEW);
      return context.inWorkspace((tx) => loadPage(tx, context, input.id));
    }),

  /**
   * Drafts a document from a template version, for a party (`companyId`), optionally linked to a
   * deal, project or invoice, amending or superseding an executed document. It starts with a
   * signer for the agency and one for the party.
   */
  create: teamProcedure
    .route({ method: "POST", path: "/documents", summary: "Draft a document" })
    .input(
      z.object({
        templateVersionId: z.uuid(),
        title: Title.optional(),
        companyId: z.uuid().nullable().optional(),
        dealId: z.uuid().nullable().optional(),
        projectId: z.uuid().nullable().optional(),
        programmeId: z.uuid().nullable().optional(),
        invoiceId: z.uuid().nullable().optional(),
        amendsId: z.uuid().nullable().optional(),
        supersedesId: z.uuid().nullable().optional(),
        winsDeal: z.boolean().optional(),
        fields: FieldValues.optional(),
      }),
    )
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.create");
      const page = await context.inWorkspace(async (tx) =>
        loadPage(tx, context, await createDocument(tx, context, input)),
      );
      await announceDocument(context, context.workspaceId, page.id);
      return page;
    }),

  /** Adds a PDF made elsewhere as a draft document, to send for signing or to file signed. */
  upload: teamProcedure
    .route({ method: "POST", path: "/documents/upload", summary: "Upload a PDF as a document" })
    .input(
      z.object({
        title: Title,
        file: z.file(),
        kind: Kind.default("contract"),
        companyId: z.uuid().nullable().optional(),
        dealId: z.uuid().nullable().optional(),
        projectId: z.uuid().nullable().optional(),
        programmeId: z.uuid().nullable().optional(),
      }),
    )
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.create");
      const pdf = await readPdf(input.file);
      const page = await context.inWorkspace(async (tx) => {
        await checkLinks(tx, input);
        await programmeOf(
          tx,
          input.companyId ?? null,
          input.projectId ?? null,
          input.programmeId ?? null,
        );
        const id = crypto.randomUUID();
        await tx.insert(document).values({
          id,
          workspaceId: context.workspaceId,
          title: input.title,
          kind: input.kind,
          companyId: input.companyId ?? null,
          dealId: input.dealId ?? null,
          projectId: input.projectId ?? null,
          programmeId: input.programmeId ?? null,
          createdById: context.membership.id,
        });
        const version = await addVersion(tx, context.workspaceId, id, {
          kind: "uploaded",
          fileName: input.file.name || fileNameOf(input.title),
          pdf,
          createdById: context.membership.id,
        });
        await replaceSigners(tx, context, id, await defaultSigners(tx, input.companyId ?? null));
        await documentEventLine(tx, context, id, "created", { uploaded: version.sha256 });
        return loadPage(tx, context, id);
      });
      await announceDocument(context, context.workspaceId, page.id);
      return page;
    }),

  /**
   * Changes a draft or a document in review: its title, fields, party, links, dates, or the
   * template version it is made from (a newer one of the same template).
   */
  update: teamProcedure
    .route({ method: "PATCH", path: "/documents/{id}", summary: "Change a draft" })
    .input(
      z.object({
        id: z.uuid(),
        title: Title.optional(),
        fields: FieldValues.optional(),
        companyId: z.uuid().nullable().optional(),
        dealId: z.uuid().nullable().optional(),
        projectId: z.uuid().nullable().optional(),
        programmeId: z.uuid().nullable().optional(),
        invoiceId: z.uuid().nullable().optional(),
        effectiveOn: Day.nullable().optional(),
        expiresOn: Day.nullable().optional(),
        winsDeal: z.boolean().optional(),
        templateVersionId: z.uuid().optional(),
      }),
    )
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.create");
      const page = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        refuseUnlessEditable(row.status);
        await checkLinks(tx, input);
        if (
          input.companyId !== undefined ||
          input.projectId !== undefined ||
          input.programmeId !== undefined
        ) {
          await programmeOf(
            tx,
            input.companyId === undefined ? row.companyId : input.companyId,
            input.projectId === undefined ? row.projectId : input.projectId,
            input.programmeId === undefined ? row.programmeId : input.programmeId,
          );
        }
        let versionId = row.templateVersionId;
        if (input.templateVersionId && input.templateVersionId !== versionId) {
          const [now, next] = await Promise.all([
            versionId ? versionForRender(tx, versionId) : null,
            versionForRender(tx, input.templateVersionId),
          ]);
          if (!now || now.templateId !== next.templateId) {
            throw new ORPCError("BAD_REQUEST", {
              message: "A document moves only to another version of its own template.",
            });
          }
          versionId = next.id;
        }
        const defs = versionId ? (await versionForRender(tx, versionId)).fields : [];
        const merged = { ...row.fields, ...input.fields };
        const fields = checkValues(
          defs,
          Object.fromEntries(
            Object.entries(merged).filter(([key]) => defs.some((one) => one.key === key)),
          ),
        );
        await tx
          .update(document)
          .set({
            title: input.title,
            fields,
            templateVersionId: versionId,
            companyId: input.companyId,
            dealId: input.dealId,
            projectId: input.projectId,
            programmeId: input.programmeId,
            invoiceId: input.invoiceId,
            effectiveOn: input.effectiveOn,
            expiresOn: input.expiresOn,
            winsDeal: input.winsDeal,
          })
          .where(eq(document.id, input.id));
        await documentEventLine(tx, context, input.id, "changed", {
          what: Object.keys(input).filter((key) => key !== "id"),
        });
        return loadPage(tx, context, input.id);
      });
      await announceDocument(context, context.workspaceId, input.id);
      return page;
    }),

  /** Sets who signs, in order: the agency's signers and each party's. Drafts and reviews only. */
  setSigners: teamProcedure
    .route({ method: "PUT", path: "/documents/{id}/signers", summary: "Set the signers" })
    .input(z.object({ id: z.uuid(), signers: z.array(SignerInput).min(1).max(20) }))
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.create");
      const page = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        refuseUnlessEditable(row.status);
        checkSignerParties(input.signers, partyIdsOf(row, await fieldsOf(tx, row)));
        await replaceSigners(tx, context, input.id, input.signers);
        await tx.update(document).set({ updatedAt: new Date() }).where(eq(document.id, input.id));
        await documentEventLine(tx, context, input.id, "changed", { what: ["signers"] });
        return loadPage(tx, context, input.id);
      });
      await announceDocument(context, context.workspaceId, input.id);
      return page;
    }),

  /** Puts a draft in review, for someone with document.review to flag it. */
  requestReview: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/review-request", summary: "Ask for a review" })
    .input(IdInput)
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.create");
      const page = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        refuseMove(row.status, "in_review");
        await tx.update(document).set({ status: "in_review" }).where(eq(document.id, input.id));
        await documentEventLine(tx, context, input.id, "review_requested");
        return loadPage(tx, context, input.id);
      });
      await announceDocument(context, context.workspaceId, input.id);
      return page;
    }),

  /**
   * Flags a draft or document in review green, yellow or red, with a comment. A red document is
   * not sent until someone flags it again. Only a person sets the flag; an agent comments.
   */
  review: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/review", summary: "Flag a document" })
    .input(
      z.object({ id: z.uuid(), flag: Flag, comment: z.string().trim().max(10_000).optional() }),
    )
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.review");
      await refuseAgent(context, "set a document's review flag; they may comment");
      const page = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        refuseUnlessEditable(row.status);
        await tx
          .update(document)
          .set({ review: input.flag, reviewedById: context.membership.id, reviewedAt: new Date() })
          .where(eq(document.id, input.id));
        if (input.comment) {
          await tx.insert(documentComment).values({
            workspaceId: context.workspaceId,
            documentId: input.id,
            authorId: context.membership.id,
            body: input.comment,
            flag: input.flag,
          });
        }
        await documentEventLine(tx, context, input.id, "reviewed", { flag: input.flag });
        return loadPage(tx, context, input.id);
      });
      await announceDocument(context, context.workspaceId, input.id);
      return page;
    }),

  /**
   * A review comment, optionally suggesting a flag. AI agents may write these: they are marked
   * as an agent's, and never change the document's own flag.
   */
  comment: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/comments", summary: "Comment on a document" })
    .input(
      z.object({
        id: z.uuid(),
        body: z.string().trim().min(1).max(10_000),
        flag: Flag.optional(),
        anchor: CommentAnchor.optional(),
      }),
    )
    .output(Comment)
    .handler(async ({ input, context }) => {
      requireAny(context, ["document.create", "document.review"]);
      const agent = await agentBehind(context.headers);
      const made = await context.inWorkspace(async (tx) => {
        const doc = await documentRow(tx, input.id, "share");
        const anchor = await anchorFor(tx, doc, input.anchor);
        const [row] = await tx
          .insert(documentComment)
          .values({
            workspaceId: context.workspaceId,
            documentId: input.id,
            authorId: context.membership.id,
            body: input.body,
            flag: input.flag ?? null,
            anchor,
            byAgent: agent !== null,
          })
          .returning({
            id: documentComment.id,
            body: documentComment.body,
            flag: documentComment.flag,
            byAgent: documentComment.byAgent,
            anchor: documentComment.anchor,
            createdAt: documentComment.createdAt,
          });
        return {
          ...row,
          author: agent ? `${context.membership.name} (via ${agent})` : context.membership.name,
        };
      });
      await announceDocument(context, context.workspaceId, input.id);
      return made;
    }),

  remind: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/remind", summary: "Remind pending signers" })
    .input(IdInput)
    .output(z.object({ queued: z.number().int().nonnegative() }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.send");
      await refuseAgent(context, "send signing reminders");
      const queued = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        return queueDocumentReminder(tx, context, row);
      });
      if (queued > 0) {
        await announceDocument(context, context.workspaceId, input.id);
      }
      return { queued };
    }),

  /**
   * Sends a document for signing: renders it without DRAFT, freezes that PDF as a version with
   * its hash, and shows it to the signers. Every required field must be filled, there must be
   * signers, and a red review stops it. Never by an AI agent.
   */
  send: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/send", summary: "Send for signing" })
    .input(IdInput)
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requireAny(context, ["document.send", "proposal.send"]);
      await refuseAgent(context, "send documents");
      const prepared = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, "share");
        if (row.kind !== "proposal") {
          requirePermission(context, "document.send");
        }
        refuseMove(row.status, "sent");
        if (row.review === "red") {
          throw new ORPCError("CONFLICT", {
            message: "The review flagged this red. Fix it and flag it again before sending.",
          });
        }
        const defs = await fieldsOf(tx, row);
        const missing = missingFields(defs, row.fields);
        if (missing.length > 0) {
          throw new ORPCError("BAD_REQUEST", {
            message: `Fill in ${missing.map((one) => one.label).join(", ")} first.`,
          });
        }
        const signers = await signersOf(tx, row);
        if (signers.length === 0) {
          throw new ORPCError("BAD_REQUEST", { message: "Add who signs first." });
        }
        if (signers.some((one) => one.side === "party") && !row.companyId) {
          throw new ORPCError("BAD_REQUEST", { message: "Choose the party it is for first." });
        }
        checkSignerParties(signers, partyIdsOf(row, defs));
        if (needsSignedScan(signers, row.companyId)) {
          throw new ORPCError("BAD_REQUEST", {
            message:
              "Secondary parties sign on paper. Collect all signatures and file a signed scan.",
          });
        }
        const signerIds = signers.map((one) => one.id);
        const effectiveOn = row.effectiveOn ?? new Date().toISOString().slice(0, 10);
        if (!row.templateVersionId) {
          return { row: { ...row, effectiveOn }, project: null, included: false, signerIds };
        }
        const { project, included } = await renderDocument(
          tx,
          context,
          { ...row, effectiveOn, sentAt: new Date() },
          { draft: false, identity: can(context, "party.identity.view") },
        );
        return { row: { ...row, effectiveOn }, project, included, signerIds };
      });
      const pdf = prepared.project ? await renderPdf(prepared.project).catch(typstFailed) : null;
      const page = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        refuseMove(row.status, "sent");
        if (row.review === "red") {
          throw new ORPCError("CONFLICT", {
            message: "The review flagged this red. Fix it and flag it again before sending.",
          });
        }
        const signers = await signersOf(tx, row);
        if (
          row.updatedAt.getTime() !== prepared.row.updatedAt.getTime() ||
          signers.length !== prepared.signerIds.length ||
          signers.some((one, index) => one.id !== prepared.signerIds[index])
        ) {
          throw new ORPCError("CONFLICT", { message: "Someone changed it meanwhile. Try again." });
        }
        let versionId: string;
        if (pdf) {
          versionId = (
            await addVersion(tx, context.workspaceId, input.id, {
              kind: "rendered",
              fileName: fileNameOf(row.title),
              pdf,
              createdById: context.membership.id,
            })
          ).id;
        } else {
          const [uploaded] = await versionsOf(tx, input.id);
          if (!uploaded) {
            throw new ORPCError("BAD_REQUEST", { message: "Upload the PDF first." });
          }
          versionId = uploaded.id;
        }
        await tx
          .update(document)
          .set({
            status: "sent",
            sentAt: new Date(),
            currentVersionId: versionId,
            effectiveOn: prepared.row.effectiveOn,
            identityIncluded: prepared.included,
          })
          .where(eq(document.id, input.id));
        await documentEventLine(tx, context, input.id, "sent", { version: versionId });
        return {
          page: await loadPage(tx, context, input.id),
          clients: await clientResourceReaders(tx, row, "portal.documents.view"),
        };
      });
      await announceDocument(context, context.workspaceId, input.id, page.clients);
      return page.page;
    }),

  /** Takes a sent document or one in review back to draft, to change it. Signatures made lapse. */
  withdraw: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/withdraw", summary: "Withdraw to draft" })
    .input(IdInput)
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.send");
      const result = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        refuseMove(row.status, "draft");
        await tx
          .update(document)
          .set({ status: "draft", currentVersionId: null, sentAt: null })
          .where(eq(document.id, input.id));
        await documentEventLine(tx, context, input.id, "withdrawn");
        return {
          page: await loadPage(tx, context, input.id),
          clients:
            row.status === "in_review"
              ? []
              : await clientResourceReaders(tx, row, "portal.documents.view"),
        };
      });
      await announceDocument(context, context.workspaceId, input.id);
      if (result.clients.length > 0) {
        await announce(context, {
          type: "access.changed",
          workspaceId: context.workspaceId,
          membershipIds: result.clients,
        });
      }
      return result.page;
    }),

  /**
   * Signs for the agency, as a member with document.sign_on_behalf: on the agency's signer line
   * that names them, or names nobody. Never by an AI agent. If it was the last signature, the
   * document is executed and locked.
   */
  sign: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/sign", summary: "Sign for the agency" })
    .input(SignInput)
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.sign_on_behalf");
      await refuseAgent(context, "sign documents");
      await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        if (!signingOpen(row) || !row.currentVersionId) {
          throw new ORPCError("CONFLICT", { message: "Only a sent document is signed." });
        }
        requireSigningVersion(row, input.expectedVersionId);
        const signers = await signersOf(tx, row);
        const line = signers.find(
          (one) =>
            one.side === "agency" &&
            !one.signature &&
            (one.membershipId === null || one.membershipId === context.membership.id),
        );
        if (!line) {
          throw new ORPCError("FORBIDDEN", {
            message: "There is no line for you to sign for the agency on this document.",
          });
        }
        await recordSignature(tx, context, row, line.id, "agency", input.typedName);
      });
      await executeIfSigned(context, context.workspaceId, input.id, context.membership);
      return context.inWorkspace((tx) => loadPage(tx, context, input.id));
    }),

  /**
   * Files a scan of the document signed on paper as the executed copy, as it is: its SHA-256 is
   * the lock. Needs document.sign_on_behalf, since it says the agency signed. Never by an agent.
   */
  uploadSigned: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/signed", summary: "File a signed scan" })
    .input(z.object({ id: z.uuid(), file: z.file() }))
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.sign_on_behalf");
      await refuseAgent(context, "sign documents");
      const pdf = await readPdf(input.file);
      const outcome = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        if (![...EDITABLE_STATUSES, ...SIGNING_STATUSES].includes(row.status)) {
          throw new ORPCError("CONFLICT", { message: "This document is finished." });
        }
        const version = await addVersion(tx, context.workspaceId, input.id, {
          kind: "signed_scan",
          fileName: input.file.name || fileNameOf(row.title, "-signed"),
          pdf,
          createdById: context.membership.id,
        });
        await lockExecuted(tx, context, row, version, new Date());
        return { executed: true, scope: row, dealId: row.dealId };
      });
      await afterExecution(context, context.workspaceId, input.id, outcome);
      return context.inWorkspace((tx) => loadPage(tx, context, input.id));
    }),

  /** Voids a document not yet executed, saying why. It stays, with its trail. */
  void: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/void", summary: "Void a document" })
    .input(z.object({ id: z.uuid(), reason: z.string().trim().min(1).max(500) }))
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.void");
      const result = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        refuseMove(row.status, "void");
        await tx
          .update(document)
          .set({ status: "void", voidReason: input.reason })
          .where(eq(document.id, input.id));
        await documentEventLine(tx, context, input.id, "voided", { reason: input.reason });
        return {
          page: await loadPage(tx, context, input.id),
          clients: await clientResourceReaders(tx, row, "portal.documents.view"),
        };
      });
      await announceDocument(context, context.workspaceId, input.id, result.clients);
      return result.page;
    }),

  /** Marks a sent or executed document expired: its term ended, or it was never signed. */
  expire: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/expire", summary: "Mark a document expired" })
    .input(IdInput)
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.void");
      const result = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id, true);
        refuseMove(row.status, "expired");
        if (await signedToCompletion(tx, row)) {
          throw new ORPCError("CONFLICT", { message: "All signers signed. Wait for the seal." });
        }
        await tx.update(document).set({ status: "expired" }).where(eq(document.id, input.id));
        await documentEventLine(tx, context, input.id, "expired");
        return {
          page: await loadPage(tx, context, input.id),
          clients: await clientResourceReaders(tx, row, "portal.documents.view"),
        };
      });
      await announceDocument(context, context.workspaceId, input.id, result.clients);
      return result.page;
    }),

  /** Deletes a draft. Anything sent stays: void it instead. */
  remove: teamProcedure
    .route({ method: "DELETE", path: "/documents/{id}", summary: "Delete a draft" })
    .input(IdInput)
    .output(IdInput)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.create");
      await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        if (row.status !== "draft") {
          throw new ORPCError("CONFLICT", { message: "Only a draft is deleted. Void it instead." });
        }
        await tx.delete(document).where(eq(document.id, input.id));
      });
      await announceDocument(context, context.workspaceId, input.id);
      return { id: input.id };
    }),

  /**
   * Writes a proposal for a deal (CONTEXT.md, Proposal): a document of kind proposal for the
   * deal's company, from a template (by default the newest version of the starter SOW, or of any
   * template of kind proposal or sow), with the deal's title and value filled in where the
   * template has fields for them. Needs proposal.create or document.create, and the deal in reach.
   */
  fromDeal: teamProcedure
    .route({ method: "POST", path: "/deals/{dealId}/proposal", summary: "Write a proposal" })
    .input(z.object({ dealId: z.uuid(), templateVersionId: z.uuid().optional() }))
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requireAny(context, ["proposal.create", "document.create"]);
      const page = await context.inWorkspace(async (tx) => {
        const [found] = await tx
          .select({
            id: deal.id,
            title: deal.title,
            companyId: deal.companyId,
            valueMinor: deal.valueMinor,
            currency: deal.currency,
          })
          .from(deal)
          .where(eq(deal.id, input.dealId));
        if (!found) {
          throw new ORPCError("NOT_FOUND", { message: "No such deal." });
        }
        const versionId = input.templateVersionId ?? (await proposalTemplate(tx));
        if (!versionId) {
          throw new ORPCError("PRECONDITION_FAILED", {
            message: "Add a template of kind proposal or SOW first, such as the starter SOW.",
          });
        }
        const version = await versionForRender(tx, versionId);
        const fields: Record<string, FieldValue> = {};
        for (const field of version.fields) {
          if (field.kind === "money" && found.valueMinor > 0 && !fields[field.key]) {
            fields[field.key] = { amountMinor: found.valueMinor, currency: found.currency };
          } else if (field.kind === "text" && /project|title|name/.test(field.key)) {
            fields[field.key] = found.title;
          }
        }
        const id = await createDocument(tx, context, {
          templateVersionId: versionId,
          title: `Proposal: ${found.title}`,
          companyId: found.companyId,
          dealId: found.id,
          kind: "proposal",
          winsDeal: false,
          fields,
        });
        return loadPage(tx, context, id);
      });
      await announceDocument(context, context.workspaceId, page.id);
      return page;
    }),

  /**
   * Makes a proposal the statement of work, once the deal is won or about to be: a draft or one
   * in review simply becomes the SOW; a proposal already sent or accepted stays as it was, and a
   * new SOW draft is made from it with the same fields. Signing the SOW wins the deal if it is
   * still open.
   */
  toSow: teamProcedure
    .route({ method: "POST", path: "/documents/{id}/sow", summary: "Make a proposal the SOW" })
    .input(IdInput)
    .output(DocumentPage)
    .handler(async ({ input, context }) => {
      requirePermission(context, "document.create");
      const page = await context.inWorkspace(async (tx) => {
        const row = await documentRow(tx, input.id);
        if (row.kind !== "proposal") {
          throw new ORPCError("CONFLICT", { message: "Only a proposal becomes a SOW." });
        }
        const title = row.title.replace(/^Proposal: /, "Statement of work: ");
        if (EDITABLE_STATUSES.includes(row.status)) {
          await tx
            .update(document)
            .set({ kind: "sow", title, winsDeal: Boolean(row.dealId) })
            .where(eq(document.id, row.id));
          await documentEventLine(tx, context, row.id, "changed", { what: ["became the SOW"] });
          return loadPage(tx, context, row.id);
        }
        if (!row.templateVersionId) {
          throw new ORPCError("CONFLICT", {
            message: "An uploaded proposal has no fields to copy.",
          });
        }
        const id = await createDocument(tx, context, {
          templateVersionId: row.templateVersionId,
          title,
          companyId: row.companyId,
          dealId: row.dealId,
          projectId: row.projectId,
          programmeId: row.programmeId,
          kind: "sow",
          fields: row.fields,
        });
        await documentEventLine(tx, context, row.id, "changed", {
          what: ["became a SOW"],
          sow: id,
        });
        await documentEventLine(tx, context, id, "changed", {
          what: ["made from a proposal"],
          proposal: row.id,
        });
        return loadPage(tx, context, id);
      });
      await announceDocument(context, context.workspaceId, page.id);
      return page;
    }),

  /**
   * A document's PDF: a draft rendered now with DRAFT across it, or the newest frozen version, or
   * the version asked for. Frozen versions are checked against their hash before they are handed
   * out.
   */
  pdf: teamProcedure
    .route({ method: "GET", path: "/documents/{id}/pdf", summary: "A document's PDF" })
    .input(z.object({ id: z.uuid(), versionId: z.uuid().optional() }))
    .output(Pdf)
    .handler(async ({ input, context }) => {
      requireAny(context, VIEW);
      const found = await context.inWorkspace((tx) =>
        documentPdf(tx, context, input.id, input.versionId),
      );
      const { pdf, fileName } = await pdfOf(found);
      return pdfFile(pdf, fileName);
    }),
};

/** Records one signature, with its trail line. */
export async function recordSignature(
  tx: Transaction,
  context: Caller & Pick<ApiContext, "clientAddress" | "headers">,
  row: DocumentRow,
  signerId: string,
  method: "portal" | "agency",
  typedName: string,
) {
  const current = await versionBytes(tx, row.id, row.currentVersionId!);
  await tx.insert(documentSignature).values({
    workspaceId: context.workspaceId,
    documentId: row.id,
    signerId,
    versionId: row.currentVersionId!,
    sha256: current.sha256,
    method,
    membershipId: context.membership.id,
    typedName,
    consent: true,
    ip: context.clientAddress ?? null,
    userAgent: context.headers.get("user-agent")?.slice(0, 300) ?? null,
  });
  await documentEventLine(tx, context, row.id, "signed", {
    signer: signerId,
    method,
    sha256: current.sha256,
  });
}

/** A PDF from an upload, refused if it is not one or is too large. */
export async function readPdf(file: Blob) {
  if (file.size > MAX_PDF) {
    throw new ORPCError("PAYLOAD_TOO_LARGE", { message: "PDFs are up to 25 MB." });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPdf(bytes)) {
    throw new ORPCError("BAD_REQUEST", { message: "That is not a PDF." });
  }
  return bytes;
}
