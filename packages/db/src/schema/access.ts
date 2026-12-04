// Roles and who holds them (docs/adr/0014-roles-and-permissions.md, CONTEXT.md: Role, Permission).
// The permissions themselves are a catalogue in code, `../permissions.ts`.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership, workspace } from "./auth.ts";
import { currentMembershipId, forClients, inWorkspace, serverRole } from "./rls.ts";

/**
 * A named set of permissions in one workspace. Every workspace starts with the preset roles, which
 * it may change; a client role holds only `portal.*` permissions and a team role never does, which
 * `role_permissions_ok` (migration 0014) checks.
 */
export const role = pgTable(
  "role",
  {
    id: uuid("id")
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").default("").notNull(),
    /** A client role: offered only portal permissions, held only by client members. */
    client: boolean("client").default(false).notNull(),
    /** The preset it started as (`PRESET_ROLES` in permissions.ts). Null for a role made from scratch. */
    preset: text("preset"),
    permissions: text("permissions")
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    unique("role_workspace_id_client_key").on(t.workspaceId, t.id, t.client),
    unique("role_name_key").on(t.workspaceId, t.name),
    unique("role_preset_key").on(t.workspaceId, t.preset),
    check("role_name_check", sql`char_length(${t.name}) between 1 and 60`),
    check("role_permissions_check", sql`role_permissions_ok(${t.client}, ${t.permissions})`),
    inWorkspace("role_in_workspace", t.workspaceId),
    // A client sees the client roles: the names of what they and their colleagues hold.
    forClients("role_client", sql`${t.client}`),
    // The server reads roles to work out a member's permissions before any workspace transaction.
    pgPolicy("role_server", { for: "select", to: serverRole, using: sql`true` }),
  ],
);

/** A role one member holds. A member may hold several; their permissions add up. */
export const membershipRole = pgTable(
  "membership_role",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    membershipId: uuid("membership_id").notNull(),
    roleId: uuid("role_id").notNull(),
    /** The member's and the role's kind, which must match: client roles for client members only. */
    client: boolean("client").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "membership_role_pkey", columns: [t.membershipId, t.roleId] }),
    index("membership_role_role_idx").on(t.workspaceId, t.roleId),
    foreignKey({
      name: "membership_role_membership_fk",
      columns: [t.workspaceId, t.membershipId, t.client],
      foreignColumns: [membership.workspaceId, membership.id, membership.client],
    }).onDelete("cascade"),
    foreignKey({
      name: "membership_role_role_fk",
      columns: [t.workspaceId, t.roleId, t.client],
      foreignColumns: [role.workspaceId, role.id, role.client],
    }).onDelete("cascade"),
    inWorkspace("membership_role_in_workspace", t.workspaceId),
    // A client sees only their own roles.
    forClients("membership_role_client", sql`${t.membershipId} = ${currentMembershipId}`),
    // Accepting an invite, as the server, gives the new member their roles.
    pgPolicy("membership_role_server", {
      for: "all",
      to: serverRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);
