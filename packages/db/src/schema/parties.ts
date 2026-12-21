// Parties' restricted numbers and the audit log (docs/adr/0015-documents-and-signing.md, "Parties").
//
// A party's public details sit on its company row. Identity numbers (a passport, a national ID)
// and tax numbers live here instead, each kind behind its own permission, never in the portal,
// each entry with the reason it was recorded. Rows are never changed: a correction is a new row,
// and the newest row per party, kind and label is the one in force. Every read and write is in
// the audit log.
import { sql } from "drizzle-orm";
import { check, foreignKey, index, jsonb, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { RESTRICTED_KINDS } from "../documents.ts";
import type { JsonObject } from "../documents.ts";
import { membership } from "./auth.ts";
import { createdAt, id, workspaceId } from "./columns.ts";
import { company } from "./project.ts";
import { currentMembershipId, forStaff, inWorkspace, notForClients, scopeOf } from "./rls.ts";

export const restrictedKind = pgEnum("restricted_kind", RESTRICTED_KINDS);

/** One identity or tax number of a party, with why it was recorded. */
export const partyRestricted = pgTable(
  "party_restricted",
  {
    id: id(),
    workspaceId: workspaceId(),
    companyId: uuid("company_id").notNull(),
    kind: restrictedKind("kind").notNull(),
    /** What the number is, such as Passport, National ID or VAT number. */
    label: text("label").notNull(),
    /** The number. Empty when a later row removes it. */
    value: text("value").notNull(),
    /** Why the agency holds it, such as: the contractor agreement asks for it. Always given. */
    reason: text("reason").notNull(),
    enteredById: uuid("entered_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("party_restricted_company_idx").on(t.workspaceId, t.companyId, t.kind, t.label),
    check("party_restricted_reason_check", sql`char_length(btrim(${t.reason})) between 3 and 500`),
    check("party_restricted_label_check", sql`char_length(${t.label}) between 1 and 60`),
    check("party_restricted_value_check", sql`char_length(${t.value}) <= 120`),
    foreignKey({
      name: "party_restricted_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "party_restricted_entered_by_fk",
      columns: [t.workspaceId, t.enteredById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("party_restricted_in_workspace", t.workspaceId),
    notForClients("party_restricted_client"),
    // Identity numbers with party.identity.view, tax numbers with party.tax.view, nothing else.
    forStaff(
      "party_restricted_staff",
      sql`(${t.kind} = 'identity' and ${scopeOf("party_identity")} = 'all') or (${t.kind} = 'tax' and ${scopeOf("party_tax")} = 'all')`,
    ),
  ],
);

/**
 * The audit log: who looked at or changed something sensitive, when and from where. Written by
 * the API, never changed. Read with audit.view.
 */
export const auditEvent = pgTable(
  "audit_event",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** Who did it. Null for the instance's own work. */
    membershipId: uuid("membership_id"),
    /** What happened, such as `party.restricted.viewed`. */
    action: text("action").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: uuid("subject_id").notNull(),
    detail: jsonb("detail").$type<JsonObject>().default({}).notNull(),
    /** The caller's address, as the API saw it. */
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_event_subject_idx").on(t.workspaceId, t.subjectType, t.subjectId),
    foreignKey({
      name: "audit_event_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("audit_event_in_workspace", t.workspaceId),
    notForClients("audit_event_client"),
    // Read with audit.view; anyone may add their own line.
    forStaff(
      "audit_event_staff",
      sql`${scopeOf("audit")} = 'all'`,
      sql`${t.membershipId} = ${currentMembershipId}`,
    ),
  ],
);
