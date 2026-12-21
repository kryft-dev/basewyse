import type { Transaction } from "@basewyse/db";
import { company, contact } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { requirePermission, teamProcedure } from "./procedures.ts";

export const Contact = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  title: z.string(),
  phone: z.string(),
  active: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const ContactEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const ContactFields = {
  name: z.string().trim().min(1).max(200),
  email: ContactEmail.nullable().optional(),
  title: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(60).optional(),
};

const contactColumns = {
  id: contact.id,
  companyId: contact.companyId,
  name: contact.name,
  email: contact.email,
  title: contact.title,
  phone: contact.phone,
  active: contact.active,
  createdAt: contact.createdAt,
  updatedAt: contact.updatedAt,
};

export async function findContact(tx: Transaction, id: string) {
  const [found] = await tx.select(contactColumns).from(contact).where(eq(contact.id, id));
  return found;
}

export function emailFromLead(value: string) {
  return ContactEmail.safeParse(value).data ?? null;
}

export function loadContacts(tx: Transaction, companyId?: string, includeInactive = false) {
  return tx
    .select(contactColumns)
    .from(contact)
    .where(
      and(
        companyId ? eq(contact.companyId, companyId) : undefined,
        includeInactive ? undefined : eq(contact.active, true),
      ),
    )
    .orderBy(asc(sql`lower(${contact.name})`), asc(contact.id));
}

/** Resolve a new reference within the caller's workspace and, when known, its company. */
export async function selectContact(tx: Transaction, id: string, companyId?: string) {
  const [found] = await tx
    .select(contactColumns)
    .from(contact)
    .where(
      and(
        eq(contact.id, id),
        eq(contact.active, true),
        companyId ? eq(contact.companyId, companyId) : undefined,
      ),
    );
  if (!found) {
    throw new ORPCError("BAD_REQUEST", { message: "Choose an active contact for this company." });
  }
  return found;
}

const duplicateEmail = () =>
  new ORPCError("CONFLICT", { message: "This company already has a contact with that email." });

export async function addContact(tx: Transaction, values: typeof contact.$inferInsert) {
  const [added] = await tx
    .insert(contact)
    .values(values)
    .onConflictDoNothing({ target: [contact.workspaceId, contact.companyId, contact.email] })
    .returning(contactColumns);
  if (!added) {
    throw duplicateEmail();
  }
  return added;
}

function isDuplicateEmail(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const detail = error as Error & { code?: string; constraint_name?: string };
  return (
    (detail.code === "23505" && detail.constraint_name === "contact_workspace_company_email_key") ||
    isDuplicateEmail(error.cause)
  );
}

export const contactProcedures = {
  list: teamProcedure
    .route({ method: "GET", path: "/contacts", summary: "List company contacts" })
    .input(
      z
        .object({ companyId: z.uuid().optional(), includeInactive: z.boolean().optional() })
        .default({}),
    )
    .output(z.array(Contact))
    .handler(({ input, context }) => {
      requirePermission(context, "contact.view.all");
      return context.inWorkspace((tx) => loadContacts(tx, input.companyId, input.includeInactive));
    }),

  get: teamProcedure
    .route({ method: "GET", path: "/contacts/{id}", summary: "A company contact" })
    .input(z.object({ id: z.uuid() }))
    .output(Contact)
    .handler(({ input, context }) => {
      requirePermission(context, "contact.view.all");
      return context.inWorkspace(async (tx) => {
        const found = await findContact(tx, input.id);
        if (!found) {
          throw new ORPCError("NOT_FOUND", { message: "No such contact in this workspace." });
        }
        return found;
      });
    }),

  create: teamProcedure
    .route({ method: "POST", path: "/contacts", summary: "Add a company contact" })
    .input(z.object({ companyId: z.uuid(), ...ContactFields }))
    .output(Contact)
    .handler(({ input, context }) => {
      requirePermission(context, "contact.manage");
      return context.inWorkspace(async (tx) => {
        const [found] = await tx
          .select({ id: company.id })
          .from(company)
          .where(eq(company.id, input.companyId));
        if (!found) {
          throw new ORPCError("BAD_REQUEST", { message: "No such company in this workspace." });
        }
        return addContact(tx, { ...input, workspaceId: context.workspaceId });
      });
    }),

  update: teamProcedure
    .route({ method: "POST", path: "/contacts/{id}", summary: "Change a company contact" })
    .input(
      z.object({
        ...ContactFields,
        id: z.uuid(),
        name: ContactFields.name.optional(),
        active: z.boolean().optional(),
      }),
    )
    .output(Contact)
    .handler(async ({ input: { id, ...changes }, context }) => {
      requirePermission(context, "contact.manage");
      try {
        return await context.inWorkspace(async (tx) => {
          const [changed] = await tx
            .update(contact)
            .set({ ...changes, updatedAt: new Date() })
            .where(eq(contact.id, id))
            .returning(contactColumns);
          if (!changed) {
            throw new ORPCError("NOT_FOUND", { message: "No such contact in this workspace." });
          }
          return changed;
        });
      } catch (error) {
        if (isDuplicateEmail(error)) {
          throw duplicateEmail();
        }
        throw error;
      }
    }),
};
