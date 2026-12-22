import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  jsonb,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { PARTY_KINDS } from "../documents.ts";
import type { JsonObject } from "../documents.ts";
import { membership, workspace } from "./auth.ts";
import {
  clientCompanyId,
  clientProgrammeAllows,
  currentMembershipId,
  forClients,
  forStaff,
  inWorkspace,
  notForClients,
  scopeOf,
} from "./rls.ts";

const id = () =>
  uuid("id")
    .default(sql`pg_catalog.gen_random_uuid()`)
    .primaryKey();
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();

/** What a company is to the agency as a party to documents (CONTEXT.md, Party). */
export const partyKind = pgEnum("party_kind", PARTY_KINDS);

/**
 * An organisation in the CRM (CONTEXT.md). A client is a company with a won deal or a project.
 * As a party to documents it also carries its public details: only what the party could share
 * publicly in its country. Identity and tax numbers never live here: they go in
 * `party_restricted`, behind their own permissions (docs/adr/0015-documents-and-signing.md).
 */
export const company = pgTable(
  "company",
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    kind: partyKind("kind").default("client").notNull(),
    /** A person rather than an organisation, such as a contractor working alone. */
    individual: boolean("individual").default(false).notNull(),
    /** ISO 3166-1 alpha-2, such as GB. Its country rules say what its documents need. */
    country: text("country"),
    /**
     * Whether the party is on its tax authority's active taxpayer list (`filer`, `non_filer`):
     * public, and what sets the rate withheld from it (packages/db/src/tax.ts).
     */
    taxStatus: text("tax_status"),
    /** The name documents use, if not `name`. */
    legalName: text("legal_name").default("").notNull(),
    address: text("address").default("").notNull(),
    email: text("email").default("").notNull(),
    website: text("website").default("").notNull(),
    /** A public company registration number, not a person's identity number. */
    registrationNumber: text("registration_number").default("").notNull(),
    signatoryName: text("signatory_name").default("").notNull(),
    signatoryTitle: text("signatory_title").default("").notNull(),
    /** Other public details a template reads from the party, by name. */
    details: jsonb("details").$type<JsonObject>().default({}).notNull(),
    /** The agency member responsible for the client's relationship. */
    ownerId: uuid("owner_id"),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Lets projects require that their company is in their own workspace.
    unique("company_workspace_id_key").on(t.workspaceId, t.id),
    check("company_country_check", sql`${t.country} ~ '^[A-Z]{2}$'`),
    foreignKey({
      name: "company_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "company_owner_fk",
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("company_in_workspace", t.workspaceId),
    forClients("company_client", sql`${t.id} = ${clientCompanyId}`),
  ],
);

/** A programme groups a company's related work, such as a retainer or framework agreement. */
export const programme = pgTable(
  "programme",
  {
    id: id(),
    workspaceId: workspaceId(),
    companyId: uuid("company_id").notNull(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("programme_workspace_id_key").on(t.workspaceId, t.id),
    unique("programme_workspace_company_id_key").on(t.workspaceId, t.companyId, t.id),
    index("programme_company_idx").on(t.workspaceId, t.companyId),
    foreignKey({
      name: "programme_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    inWorkspace("programme_in_workspace", t.workspaceId),
    forClients(
      "programme_client",
      sql`${t.companyId} = ${clientCompanyId} and ${clientProgrammeAllows(currentMembershipId, t.companyId, t.id)}`,
      sql`false`,
    ),
  ],
);

/** Where a project is: running, paused for now, or finished (CONTEXT.md, Project status). */
export const projectStatus = pgEnum("project_status", ["active", "on_hold", "done"]);
export type ProjectStatus = (typeof projectStatus.enumValues)[number];

export const projectType = pgEnum("project_type", ["general", "website", "mobile", "video"]);
export const projectHealth = pgEnum("project_health", ["on_track", "at_risk", "off_track"]);

/** The spine of the work (CONTEXT.md). No company makes it an internal project. */
export const project = pgTable(
  "project",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** The client's company. Client members reach the project through it (ADR 0003). */
    companyId: uuid("company_id"),
    programmeId: uuid("programme_id"),
    name: text("name").notNull(),
    status: projectStatus("status").default("active").notNull(),
    type: projectType("type").default("general").notNull(),
    leadId: uuid("lead_id"),
    startedOn: date("started_on"),
    dueOn: date("due_on"),
    websiteStagingUrl: text("website_staging_url"),
    websiteProductionUrl: text("website_production_url"),
    mobileBetaUrl: text("mobile_beta_url"),
    mobileStoreUrl: text("mobile_store_url"),
    clientTeamVisible: boolean("client_team_visible").default(false).notNull(),
    /**
     * Under an NDA: its assets are seen only by the people on it, whatever else they may see,
     * and never go into chat (docs/adr/0018-production.md).
     */
    nda: boolean("nda").default(false).notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "project_programme_company_check",
      sql`${t.programmeId} is null or ${t.companyId} is not null`,
    ),
    check("project_dates_check", sql`${t.startedOn} <= ${t.dueOn}`),
    unique("project_workspace_id_key").on(t.workspaceId, t.id),
    unique("project_workspace_company_id_key").on(t.workspaceId, t.companyId, t.id),
    index("project_workspace_company_idx").on(t.workspaceId, t.companyId),
    foreignKey({
      name: "project_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    foreignKey({
      name: "project_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "project_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "project_programme_fk",
      columns: [t.workspaceId, t.companyId, t.programmeId],
      foreignColumns: [programme.workspaceId, programme.companyId, programme.id],
    }),
    inWorkspace("project_in_workspace", t.workspaceId),
    // A client sees their own company's projects (ADR 0003).
    forClients(
      "project_client",
      sql`${t.companyId} = ${clientCompanyId} and ${clientProgrammeAllows(currentMembershipId, t.companyId, t.programmeId)}`,
    ),
    // Every project with project.view.all. With project.view.project, the projects they are on,
    // and the name of one a task of theirs or a deal they own is on, as the API shows it beside
    // those (docs/api.md, "Who sees what").
    forStaff(
      "project_staff",
      sql`${scopeOf("projects")} = 'all' or (${scopeOf("projects")} = 'member' and staff_sees_project(${t.id}))`,
    ),
  ],
);

/** What a member can do on one project (CONTEXT.md). Clients never hold one (ADR 0003). */
export const projectRole = pgEnum("project_role", ["manager", "contributor", "viewer"]);
export type ProjectRole = (typeof projectRole.enumValues)[number];

/** A member on a project, with their project role. */
export const projectMember = pgTable(
  "project_member",
  {
    workspaceId: workspaceId(),
    projectId: uuid("project_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    role: projectRole("role").default("contributor").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "project_member_pkey", columns: [t.projectId, t.membershipId] }),
    index("project_member_membership_idx").on(t.workspaceId, t.membershipId),
    foreignKey({
      name: "project_member_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "project_member_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [membership.workspaceId, membership.id],
    }).onDelete("cascade"),
    inWorkspace("project_member_in_workspace", t.workspaceId),
    // The portal reads only opted-in names through client_project_team (ADR 0003).
    notForClients("project_member_client"),
    // Who is on the projects a team member sees.
    forStaff(
      "project_member_staff",
      sql`${scopeOf("projects")} = 'all' or (${scopeOf("projects")} = 'member' and staff_on_project(${t.projectId}))`,
    ),
  ],
);

/** A written report of project health for the agency team at a specific time. */
export const projectUpdate = pgTable(
  "project_update",
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: uuid("project_id").notNull(),
    authorId: uuid("author_id").notNull(),
    health: projectHealth("health").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("project_update_project_idx").on(t.workspaceId, t.projectId, t.createdAt.desc()),
    foreignKey({
      name: "project_update_project_fk",
      columns: [t.workspaceId, t.projectId],
      foreignColumns: [project.workspaceId, project.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "project_update_author_fk",
      columns: [t.workspaceId, t.authorId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("project_update_in_workspace", t.workspaceId),
    notForClients("project_update_client"),
    forStaff(
      "project_update_staff",
      sql`${scopeOf("projects")} = 'all' or (${scopeOf("projects")} = 'member' and staff_on_project(${t.projectId}))`,
    ),
  ],
);
