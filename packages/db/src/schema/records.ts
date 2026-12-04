// Records (CONTEXT.md: Legal profile, Company fact, Statutory record, Resolution, Policy;
// docs/adr/0015-documents-and-signing.md, "Records"): the agency's own legal paperwork.
//
// - Company facts make up the legal profile: dated values such as the registered office, the
//   partners, registrations, tax IDs and bank accounts. A change is a new dated row, so history
//   stays and a document reads the facts as they stood on its date. Templates read them through
//   `record_facts_on` (migration 0018), whatever the reader's own permissions.
// - Statutory records are files issued to the agency by authorities, kept under their original
//   names in the file store, with their SHA-256.
// - Resolutions are numbered in order and link to what they authorise.
// - Policies are versioned; members acknowledge a version.
import { sql } from "drizzle-orm";
import {
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  check,
} from "drizzle-orm/pg-core";

import type { Json } from "../documents.ts";
import { membership } from "./auth.ts";
import { createdAt, id, updatedAt, workspaceId } from "./columns.ts";
import { inWorkspace, notForClients, forStaff, scopeOf } from "./rls.ts";

const seesRecords = sql`${scopeOf("records")} = 'all'`;

export const factCategory = pgEnum("fact_category", [
  "identity",
  "address",
  "partner",
  "registration",
  "tax",
  "bank",
  "contact",
  "other",
]);

/** One dated value of the legal profile. Never changed: a new value is a new row. */
export const recordFact = pgTable(
  "record_fact",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** Dotted for nested values, such as `registered_office` or `tax.ntn`. */
    key: text("key").notNull(),
    category: factCategory("category").default("other").notNull(),
    /** Any JSON: a string, or an address or list of partners as a template reads it. Null removes it. */
    value: jsonb("value").$type<Json>(),
    /** From when it holds. */
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    note: text("note").default("").notNull(),
    enteredById: uuid("entered_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("record_fact_key_idx").on(t.workspaceId, t.key, t.validFrom),
    check(
      "record_fact_key_check",
      sql`${t.key} ~ '^[a-z][a-z0-9_]*(\\.[a-z0-9_]+)*$' and char_length(${t.key}) <= 120`,
    ),
    foreignKey({
      name: "record_fact_entered_by_fk",
      columns: [t.workspaceId, t.enteredById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("record_fact_in_workspace", t.workspaceId),
    notForClients("record_fact_client"),
    forStaff("record_fact_staff", seesRecords),
  ],
);

export const recordCategory = pgEnum("record_category", [
  "registration",
  "certificate",
  "filing",
  "approval",
  "tax",
  "bank",
  "other",
]);

/** A file issued to the agency by an authority, under its original name. */
export const recordFile = pgTable(
  "record_file",
  {
    id: id(),
    workspaceId: workspaceId(),
    title: text("title").notNull(),
    category: recordCategory("category").default("other").notNull(),
    authority: text("authority").default("").notNull(),
    /** The authority's reference or application number. */
    reference: text("reference").default("").notNull(),
    issuedOn: date("issued_on", { mode: "string" }),
    /** The name it came with. */
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    /** Where its bytes are in the file store. */
    storageKey: text("storage_key").notNull(),
    /** The legal profile's facts it proves, such as `tax.ntn`. */
    factKeys: text("fact_keys")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    uploadedById: uuid("uploaded_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("record_file_workspace_id_key").on(t.workspaceId, t.id),
    check("record_file_title_check", sql`char_length(${t.title}) between 1 and 200`),
    foreignKey({
      name: "record_file_uploaded_by_fk",
      columns: [t.workspaceId, t.uploadedById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("record_file_in_workspace", t.workspaceId),
    notForClients("record_file_client"),
    forStaff("record_file_staff", seesRecords),
  ],
);

/** A numbered decision of the partners or directors, such as opening a bank account. */
export const resolution = pgTable(
  "resolution",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** 1, 2, 3, … per workspace, with no gaps. */
    number: integer("number").notNull(),
    title: text("title").notNull(),
    body: text("body").default("").notNull(),
    passedOn: date("passed_on", { mode: "string" }).notNull(),
    /** The signed resolution, if it is a document in Basewyse. */
    documentId: uuid("document_id"),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("resolution_workspace_id_key").on(t.workspaceId, t.id),
    unique("resolution_number_key").on(t.workspaceId, t.number),
    check("resolution_number_check", sql`${t.number} >= 1`),
    check("resolution_title_check", sql`char_length(${t.title}) between 1 and 200`),
    foreignKey({
      name: "resolution_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("resolution_in_workspace", t.workspaceId),
    notForClients("resolution_client"),
    forStaff("resolution_staff", seesRecords),
  ],
);

/** What a resolution authorises: a document, deal, project, invoice, record, or a line of text. */
export const resolutionLink = pgTable(
  "resolution_link",
  {
    id: id(),
    workspaceId: workspaceId(),
    resolutionId: uuid("resolution_id").notNull(),
    kind: text("kind").notNull(),
    targetId: uuid("target_id"),
    note: text("note").default("").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "resolution_link_kind_check",
      sql`${t.kind} in ('document', 'deal', 'project', 'invoice', 'record_file', 'note')`,
    ),
    check("resolution_link_target_check", sql`(${t.kind} = 'note') = (${t.targetId} is null)`),
    foreignKey({
      name: "resolution_link_resolution_fk",
      columns: [t.workspaceId, t.resolutionId],
      foreignColumns: [resolution.workspaceId, resolution.id],
    }).onDelete("cascade"),
    inWorkspace("resolution_link_in_workspace", t.workspaceId),
    notForClients("resolution_link_client"),
    forStaff("resolution_link_staff", seesRecords),
  ],
);

/** A policy of the agency, such as on communication or security. Its text is in its versions. */
export const policy = pgTable(
  "policy",
  {
    id: id(),
    workspaceId: workspaceId(),
    key: text("key").notNull(),
    title: text("title").notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("policy_workspace_id_key").on(t.workspaceId, t.id),
    unique("policy_key_key").on(t.workspaceId, t.key),
    foreignKey({
      name: "policy_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("policy_in_workspace", t.workspaceId),
    notForClients("policy_client"),
  ],
);

/** One version of a policy. Never changed: a new text is a new version, acknowledged afresh. */
export const policyVersion = pgTable(
  "policy_version",
  {
    id: id(),
    workspaceId: workspaceId(),
    policyId: uuid("policy_id").notNull(),
    version: integer("version").notNull(),
    summary: text("summary").default("").notNull(),
    body: text("body").notNull(),
    effectiveOn: date("effective_on", { mode: "string" }).notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("policy_version_workspace_id_key").on(t.workspaceId, t.id),
    unique("policy_version_number_key").on(t.policyId, t.version),
    foreignKey({
      name: "policy_version_policy_fk",
      columns: [t.workspaceId, t.policyId],
      foreignColumns: [policy.workspaceId, policy.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "policy_version_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("policy_version_in_workspace", t.workspaceId),
    notForClients("policy_version_client"),
  ],
);

/** A member read and accepted a policy version. Never changed. */
export const policyAck = pgTable(
  "policy_ack",
  {
    workspaceId: workspaceId(),
    policyVersionId: uuid("policy_version_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "policy_ack_pkey", columns: [t.policyVersionId, t.membershipId] }),
    foreignKey({
      name: "policy_ack_version_fk",
      columns: [t.workspaceId, t.policyVersionId],
      foreignColumns: [policyVersion.workspaceId, policyVersion.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "policy_ack_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("policy_ack_in_workspace", t.workspaceId),
    notForClients("policy_ack_client"),
  ],
);
