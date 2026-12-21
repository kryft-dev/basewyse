import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";

import { createdAt, id, updatedAt, workspaceId } from "./columns.ts";
import { company } from "./project.ts";
import { forStaff, inWorkspace, notForClients, scopeOf } from "./rls.ts";

/** A person at a company, independent of the company's legal details and portal membership. */
export const contact = pgTable(
  "contact",
  {
    id: id(),
    workspaceId: workspaceId(),
    companyId: uuid("company_id").notNull(),
    name: text("name").notNull(),
    email: text("email"),
    title: text("title").default("").notNull(),
    phone: text("phone").default("").notNull(),
    active: boolean("active").default(true).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("contact_workspace_company_id_key").on(t.workspaceId, t.companyId, t.id),
    unique("contact_workspace_company_email_key").on(t.workspaceId, t.companyId, t.email),
    check("contact_name_check", sql`length(trim(${t.name})) between 1 and 200`),
    check(
      "contact_email_check",
      sql`${t.email} is null or (length(${t.email}) between 1 and 254 and ${t.email} = lower(trim(${t.email})))`,
    ),
    foreignKey({
      name: "contact_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [company.workspaceId, company.id],
    }),
    inWorkspace("contact_in_workspace", t.workspaceId),
    notForClients("contact_client"),
    forStaff(
      "contact_staff",
      sql`${scopeOf("contacts")} in ('all', 'manage')`,
      sql`${scopeOf("contacts")} = 'manage'`,
    ),
  ],
);
