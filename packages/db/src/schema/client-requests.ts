import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership } from "./auth.ts";
import { createdAt, id, workspaceId } from "./columns.ts";
import { contact } from "./contacts.ts";
import { company, project } from "./project.ts";
import {
  clientCompanyId,
  currentMembershipId,
  forClients,
  forStaff,
  inWorkspace,
  notForClients,
  scopeOf,
} from "./rls.ts";
import type { clientProjectAllows } from "./rls.ts";

type ScopeArgument = Parameters<typeof clientProjectAllows>[0];

/** The contact still controls an active portal account with access to this exact scope. */
export const clientRequestRecipientAllows = (
  member: ScopeArgument,
  company: ScopeArgument,
  project: ScopeArgument,
  contact: ScopeArgument,
) => sql<boolean>`client_request_recipient_allows(${member}, ${company}, ${project}, ${contact})`;

export const clientRequest = pgTable(
  "client_request",
  {
    id: id(),
    workspaceId: workspaceId(),
    companyId: uuid("company_id").notNull(),
    projectId: uuid("project_id"),
    contactId: uuid("contact_id").notNull(),
    contactName: text("contact_name").notNull(),
    ownerId: uuid("owner_id").notNull(),
    title: text("title").notNull(),
    description: text("description").default("").notNull(),
    dueOn: date("due_on"),
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    unique("client_request_workspace_id_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "client_request_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    foreignKey({
      name: "client_request_project_fk",
      columns: [t.workspaceId, t.companyId, t.projectId],
      foreignColumns: [project.workspaceId, project.companyId, project.id],
    }),
    foreignKey({
      name: "client_request_contact_fk",
      columns: [t.workspaceId, t.companyId, t.contactId],
      foreignColumns: [contact.workspaceId, contact.companyId, contact.id],
    }),
    foreignKey({
      name: "client_request_owner_fk",
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    check("client_request_title_check", sql`length(trim(${t.title})) between 1 and 200`),
    check("client_request_description_check", sql`length(${t.description}) <= 5000`),
    index("client_request_open_idx")
      .on(t.workspaceId, t.companyId, t.projectId, t.createdAt)
      .where(sql`${t.resolvedAt} is null`),
    inWorkspace("client_request_in_workspace", t.workspaceId),
    forClients(
      "client_request_client",
      sql`${t.companyId} = ${clientCompanyId} and ${t.ownerId} = ${currentMembershipId}
        and ${clientRequestRecipientAllows(t.ownerId, t.companyId, t.projectId, t.contactId)}`,
    ),
    forStaff(
      "client_request_staff",
      sql`case when ${t.projectId} is null then
        (member_holds(${currentMembershipId}, array['company.view.all']::text[])
          or (${currentMembershipId} is null and ${scopeOf("projects")} = 'all'))
      else ${scopeOf("projects")} = 'all'
        or (${scopeOf("projects")} = 'member' and staff_on_project(${t.projectId}))
      end`,
    ),
  ],
);

/** Kept in a staff-only table so the portal cannot read these notes even in a raw select. */
export const clientRequestPrivate = pgTable(
  "client_request_private",
  {
    requestId: uuid("request_id").primaryKey(),
    workspaceId: workspaceId(),
    notes: text("notes").notNull(),
  },
  (t) => [
    foreignKey({
      name: "client_request_private_request_fk",
      columns: [t.workspaceId, t.requestId],
      foreignColumns: [clientRequest.workspaceId, clientRequest.id],
    }).onDelete("cascade"),
    check("client_request_private_notes_check", sql`length(${t.notes}) <= 5000`),
    inWorkspace("client_request_private_in_workspace", t.workspaceId),
    notForClients("client_request_private_client"),
    forStaff(
      "client_request_private_staff",
      sql`exists (select 1 from ${clientRequest} r where r.id = ${t.requestId})`,
    ),
  ],
);

export const CLIENT_REQUEST_REMINDER_STATUSES = [
  "queued",
  "sending",
  "sent",
  "failed",
  "unconfirmed",
  "skipped",
] as const;

export const clientRequestReminder = pgTable(
  "client_request_reminder",
  {
    id: id(),
    workspaceId: workspaceId(),
    requestId: uuid("request_id").notNull(),
    /** One nudge per UTC day per request, even if the caller retries. */
    day: date("day")
      .default(sql`(now() at time zone 'UTC')::date`)
      .notNull(),
    status: text("status", { enum: CLIENT_REQUEST_REMINDER_STATUSES }).default("queued").notNull(),
    createdAt: createdAt(),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "client_request_reminder_request_fk",
      columns: [t.workspaceId, t.requestId],
      foreignColumns: [clientRequest.workspaceId, clientRequest.id],
    }).onDelete("cascade"),
    unique("client_request_reminder_day_key").on(t.workspaceId, t.requestId, t.day),
    check(
      "client_request_reminder_status_check",
      sql`${t.status} in ('queued', 'sending', 'sent', 'failed', 'unconfirmed', 'skipped')`,
    ),
    check(
      "client_request_reminder_sent_check",
      sql`(${t.sentAt} is not null) = (${t.status} = 'sent')`,
    ),
    index("client_request_reminder_pending_idx")
      .on(t.nextAttemptAt, t.workspaceId)
      .where(sql`${t.status} in ('queued', 'sending')`),
    inWorkspace("client_request_reminder_in_workspace", t.workspaceId),
    notForClients("client_request_reminder_client"),
    forStaff(
      "client_request_reminder_staff",
      sql`exists (select 1 from ${clientRequest} r where r.id = ${t.requestId})`,
    ),
  ],
);
