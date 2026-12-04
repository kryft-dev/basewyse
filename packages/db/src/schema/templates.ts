// Templates (CONTEXT.md: Template, Template version, Field), rendered by Typst on the server
// (docs/adr/0015-documents-and-signing.md). A template's terms live in its versions, which are
// never changed: different terms are a new version, so a signed document's terms can never move.
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import type { FieldDefinition } from "../documents.ts";
import { TEMPLATE_KINDS } from "../documents.ts";
import { membership } from "./auth.ts";
import { bytea, createdAt, id, updatedAt, workspaceId } from "./columns.ts";
import { inWorkspace, notForClients } from "./rls.ts";

export const templateKind = pgEnum("template_kind", TEMPLATE_KINDS);

/** A named kind of document the agency makes, such as its MSA. Its terms are in its versions. */
export const template = pgTable(
  "template",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** Its folder in a Typst project: `templates/<key>/v<N>.typ`. */
    key: text("key").notNull(),
    name: text("name").notNull(),
    kind: templateKind("kind").default("contract").notNull(),
    description: text("description").default("").notNull(),
    /** The starter it was added from, if any (`STARTER_TEMPLATES` in the API). */
    starter: text("starter"),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("template_workspace_id_key").on(t.workspaceId, t.id),
    unique("template_key_key").on(t.workspaceId, t.key),
    check("template_key_check", sql`${t.key} ~ '^[a-z][a-z0-9_]{0,59}$'`),
    check("template_name_check", sql`char_length(${t.name}) between 1 and 120`),
    foreignKey({
      name: "template_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("template_in_workspace", t.workspaceId),
    notForClients("template_client"),
  ],
);

/**
 * One frozen version of a template: its Typst source and the fields it declares. Never changed
 * or deleted once made (migration 0015), so the documents pinned to it keep their terms.
 */
export const templateVersion = pgTable(
  "template_version",
  {
    id: id(),
    workspaceId: workspaceId(),
    templateId: uuid("template_id").notNull(),
    version: integer("version").notNull(),
    /** The Typst file `templates/<key>/v<N>.typ`. It defines `render(...)`, one parameter per field. */
    source: text("source").notNull(),
    fields: jsonb("fields").$type<Array<FieldDefinition>>().default([]).notNull(),
    /** What changed from the version before. */
    notes: text("notes").default("").notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("template_version_workspace_id_key").on(t.workspaceId, t.id),
    unique("template_version_number_key").on(t.templateId, t.version),
    check("template_version_number_check", sql`${t.version} >= 1`),
    check("template_version_source_check", sql`octet_length(${t.source}) <= 1000000`),
    foreignKey({
      name: "template_version_template_fk",
      columns: [t.workspaceId, t.templateId],
      foreignColumns: [template.workspaceId, template.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "template_version_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("template_version_in_workspace", t.workspaceId),
    notForClients("template_version_client"),
  ],
);

/**
 * A file every template in the workspace can use: shared Typst under `lib/` (letterheads, clauses,
 * signature blocks), images under `assets/`, fonts under `fonts/`. Imported Typst projects keep
 * their `/lib/...` imports working unchanged.
 */
export const templateFile = pgTable(
  "template_file",
  {
    id: id(),
    workspaceId: workspaceId(),
    path: text("path").notNull(),
    content: bytea("content").notNull(),
    sha256: text("sha256").notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("template_file_path_key").on(t.workspaceId, t.path),
    check(
      "template_file_path_check",
      sql`${t.path} ~ '^(lib|assets|fonts|data)/[A-Za-z0-9_.-]+(/[A-Za-z0-9_.-]+)*$' and ${t.path} !~ '\\.\\.'`,
    ),
    check("template_file_size_check", sql`octet_length(${t.content}) <= 10000000`),
    foreignKey({
      name: "template_file_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("template_file_in_workspace", t.workspaceId),
    notForClients("template_file_client"),
  ],
);
