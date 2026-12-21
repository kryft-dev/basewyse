// Parties (CONTEXT.md: Party; docs/adr/0015-documents-and-signing.md, "Parties").
//
// A party is a company in its role on documents: a client, an agency partner, a vendor, a
// contractor, an advisor or an authority, with its country and public details. Who may do what:
// - company.view.all reads parties, company.manage.all changes their public details;
// - party.identity.view and party.tax.view read the restricted numbers of their kind, and the
//   matching .manage records new ones, always with a reason. Every read and every entry is in the
//   audit log. The portal never shows them: the table is hidden from clients in the database.
// - audit.view reads the audit log.
import type { Transaction } from "@basewyse/db";
import { PARTY_KINDS, RESTRICTED_KINDS } from "@basewyse/db/documents";
import type { JsonObject, RestrictedKind } from "@basewyse/db/documents";
import type { Permission } from "@basewyse/db/permissions";
import { auditEvent, company, membership, partyRestricted, user } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { COUNTRY_RULES_DISCLAIMER, countryChecks, ruleFor } from "@basewyse/db/countries";

import type { ApiContext } from "./context.ts";
import { agencyCountry } from "./records.ts";
import { can, requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import type { PartyData } from "./render.ts";
import { announce, displayName, Name } from "./work.ts";
import type { Caller } from "./work.ts";

// ---------------------------------------------------------------------------------------------
// Shapes

const REGIONS = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

/** A country's English name from its ISO code, such as United Kingdom for GB. */
export const countryName = (code: string | null) => (code ? (REGIONS.of(code) ?? code) : "");

export const CountryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Use a two-letter country code, such as GB.")
  .refine((code) => REGIONS.of(code) !== undefined, "No country has that code.");

const JsonValue: z.ZodType<JsonObject[string]> = z.lazy(() =>
  z.union([
    z.string().max(5000),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValue).max(100),
    z.record(z.string().max(60), JsonValue),
  ]),
);
const Details = z
  .record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), JsonValue)
  .refine((value) => Object.keys(value).length <= 40, "Up to 40 details.");

export const Party = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(PARTY_KINDS),
  individual: z.boolean(),
  country: z.string().nullable(),
  countryName: z.string(),
  legalName: z.string(),
  address: z.string(),
  email: z.string(),
  website: z.string(),
  registrationNumber: z.string(),
  signatoryName: z.string(),
  signatoryTitle: z.string(),
  details: z.custom<JsonObject>(
    (value) => typeof value === "object" && value !== null && !Array.isArray(value),
  ),
  updatedAt: z.date(),
});
export type Party = z.infer<typeof Party>;

const PartyChanges = z.object({
  name: Name.optional(),
  kind: z.enum(PARTY_KINDS).optional(),
  individual: z.boolean().optional(),
  country: CountryCode.nullable().optional(),
  legalName: z.string().trim().max(200).optional(),
  address: z.string().trim().max(500).optional(),
  email: z.union([z.email().max(200), z.literal("")]).optional(),
  website: z.string().trim().max(200).optional(),
  registrationNumber: z.string().trim().max(80).optional(),
  signatoryName: z.string().trim().max(120).optional(),
  signatoryTitle: z.string().trim().max(120).optional(),
  details: Details.optional(),
});

const Restricted = z.object({
  id: z.uuid(),
  kind: z.enum(RESTRICTED_KINDS),
  label: z.string(),
  value: z.string(),
  reason: z.string(),
  enteredBy: z.string(),
  createdAt: z.date(),
});

const AuditLine = z.object({
  id: z.uuid(),
  action: z.string(),
  subjectType: z.string(),
  subjectId: z.uuid(),
  detail: z.custom<JsonObject>(
    (value) => typeof value === "object" && value !== null && !Array.isArray(value),
  ),
  ip: z.string().nullable(),
  by: z.string().nullable(),
  createdAt: z.date(),
});

const VIEW: Record<RestrictedKind, Permission> = {
  identity: "party.identity.view",
  tax: "party.tax.view",
};
const MANAGE: Record<RestrictedKind, Permission> = {
  identity: "party.identity.manage",
  tax: "party.tax.manage",
};

// ---------------------------------------------------------------------------------------------
// Reading and the audit log

export const partyColumns = {
  id: company.id,
  name: company.name,
  kind: company.kind,
  individual: company.individual,
  country: company.country,
  legalName: company.legalName,
  address: company.address,
  email: company.email,
  website: company.website,
  registrationNumber: company.registrationNumber,
  signatoryName: company.signatoryName,
  signatoryTitle: company.signatoryTitle,
  details: company.details,
  updatedAt: company.updatedAt,
};

type PartyRow = Omit<Party, "countryName">;

const withCountry = (row: PartyRow): Party => ({ ...row, countryName: countryName(row.country) });

export async function loadParty(tx: Transaction, id: string): Promise<Party> {
  const [row] = await tx.select(partyColumns).from(company).where(eq(company.id, id));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such party." });
  }
  return withCountry(row);
}

/** Writes one line of the audit log, as the caller, from their address. */
export async function audit(
  tx: Transaction,
  caller: Caller & Pick<ApiContext, "clientAddress">,
  action: string,
  subject: { type: string; id: string },
  detail: JsonObject = {},
) {
  await tx.insert(auditEvent).values({
    workspaceId: caller.workspaceId,
    membershipId: caller.membership.id,
    action,
    subjectType: subject.type,
    subjectId: subject.id,
    detail,
    ip: caller.clientAddress ?? null,
  });
}

/**
 * The restricted numbers of a party in force: the newest entry per kind and label, leaving out
 * those a later entry removed. Only the kinds `kinds` names; the database hides the rest anyway.
 */
export async function restrictedOf(
  tx: Transaction,
  companyId: string,
  kinds: ReadonlyArray<RestrictedKind>,
) {
  if (kinds.length === 0) {
    return [];
  }
  const rows = await tx
    .selectDistinctOn([partyRestricted.kind, partyRestricted.label], {
      id: partyRestricted.id,
      kind: partyRestricted.kind,
      label: partyRestricted.label,
      value: partyRestricted.value,
      reason: partyRestricted.reason,
      createdAt: partyRestricted.createdAt,
      enteredBy: sql<string>`coalesce(nullif(${user.name}, ''), split_part(${user.email}, '@', 1))`,
    })
    .from(partyRestricted)
    .innerJoin(membership, eq(membership.id, partyRestricted.enteredById))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(and(eq(partyRestricted.companyId, companyId), inArray(partyRestricted.kind, [...kinds])))
    .orderBy(partyRestricted.kind, partyRestricted.label, desc(partyRestricted.createdAt));
  return rows.filter((one) => one.value !== "");
}

/**
 * A party as a template sees it: its public details, and its identity numbers only when the
 * template asks for them and whoever renders it may see them (`identity`), which is audited by
 * the caller.
 */
export function partyData(
  party: Party,
  slug: string,
  identity: Array<{ label: string; value: string }> = [],
): PartyData {
  const data: PartyData = {
    ...party.details,
    slug,
    name: party.legalName || party.name,
    display_name: party.name,
    kind: party.kind,
    individual: party.individual,
    country: party.country ?? "",
    country_name: party.countryName,
    address: party.address,
    email: party.email,
    website: party.website,
    registration_number: party.registrationNumber,
    signatory_name: party.signatoryName,
    signatory_title: party.signatoryTitle,
  };
  const [first] = identity;
  if (first) {
    data.id_type = first.label;
    data.id_number = first.value;
  }
  return data;
}

// ---------------------------------------------------------------------------------------------
// Procedures

const Rule = z.object({
  name: z.string(),
  personalFieldsAcceptable: z.array(z.string()),
  personalFieldsRestricted: z.array(z.string()),
  notes: z.array(z.string()),
  reviewedOn: z.string(),
});

export const partyProcedures = {
  /**
   * Country rules (starter pack, not legal advice): for a party's country, its rule and the
   * add-ons a document with it needs, given the agency's own country from Records.
   */
  countryRules: teamProcedure
    .route({ method: "GET", path: "/country-rules/{country}", summary: "A country's rules" })
    .input(z.object({ country: CountryCode }))
    .output(
      z.object({
        country: z.string(),
        countryName: z.string(),
        agencyCountry: z.string().nullable(),
        rule: Rule.nullable(),
        checks: z.array(
          z.object({
            key: z.string(),
            label: z.string(),
            why: z.string(),
            applies: z.enum(["yes", "if_processing"]),
          }),
        ),
        disclaimer: z.string(),
      }),
    )
    .handler(async ({ input, context }) => {
      requireAny(context, ["company.view.all", "document.create"]);
      const home = await context.inWorkspace((tx) => agencyCountry(tx, context.workspaceId));
      const rule = ruleFor(input.country);
      return {
        country: input.country,
        countryName: countryName(input.country),
        agencyCountry: home,
        rule: rule
          ? {
              name: rule.name,
              personalFieldsAcceptable: [...rule.personalFieldsAcceptable],
              personalFieldsRestricted: [...rule.personalFieldsRestricted],
              notes: [...rule.notes],
              reviewedOn: rule.reviewedOn,
            }
          : null,
        checks: countryChecks(input.country, home).map((one) => ({
          key: one.addOn.key,
          label: one.addOn.label,
          why: one.addOn.why,
          applies: one.applies,
        })),
        disclaimer: COUNTRY_RULES_DISCLAIMER,
      };
    }),

  /** Every party, by name, optionally of one kind. */
  list: teamProcedure
    .route({ method: "GET", path: "/parties", summary: "List parties" })
    .input(z.object({ kind: z.enum(PARTY_KINDS).optional() }).default({}))
    .output(z.array(Party))
    .handler(({ input, context }) => {
      requirePermission(context, "company.view.all");
      return context.inWorkspace(async (tx) => {
        const rows = await tx
          .select(partyColumns)
          .from(company)
          .where(input.kind ? eq(company.kind, input.kind) : undefined)
          .orderBy(asc(sql`lower(${company.name})`));
        return rows.map(withCountry);
      });
    }),

  /**
   * One party, with which restricted numbers the caller may see and record. The numbers
   * themselves come from `party.restricted.list`, which is audited.
   */
  get: teamProcedure
    .route({ method: "GET", path: "/parties/{id}", summary: "A party" })
    .input(z.object({ id: z.uuid() }))
    .output(
      Party.extend({
        canChange: z.boolean(),
        restricted: z.object({
          view: z.array(z.enum(RESTRICTED_KINDS)),
          manage: z.array(z.enum(RESTRICTED_KINDS)),
        }),
      }),
    )
    .handler(({ input, context }) => {
      requirePermission(context, "company.view.all");
      return context.inWorkspace(async (tx) => ({
        ...(await loadParty(tx, input.id)),
        canChange: can(context, "company.manage.all"),
        restricted: {
          view: RESTRICTED_KINDS.filter((kind) => can(context, VIEW[kind])),
          manage: RESTRICTED_KINDS.filter(
            (kind) => can(context, VIEW[kind]) && can(context, MANAGE[kind]),
          ),
        },
      }));
    }),

  /** Changes a party's public details. Needs company.manage.all. */
  update: teamProcedure
    .route({ method: "PATCH", path: "/parties/{id}", summary: "Change a party's details" })
    .input(PartyChanges.extend({ id: z.uuid() }))
    .output(Party)
    .handler(async ({ input, context }) => {
      requirePermission(context, "company.manage.all");
      const { id, ...changes } = input;
      const party = await context.inWorkspace(async (tx) => {
        const [row] = await tx
          .update(company)
          .set(changes)
          .where(eq(company.id, id))
          .returning({ id: company.id });
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such party." });
        }
        return loadParty(tx, id);
      });
      await announce(context, {
        type: "company.changed",
        workspaceId: context.workspaceId,
        companyId: id,
      });
      return party;
    }),

  restricted: {
    /**
     * A party's identity or tax numbers in force, of the kinds the caller may see. Each call is
     * written to the audit log, with what was shown.
     */
    list: teamProcedure
      .route({
        method: "GET",
        path: "/parties/{companyId}/restricted",
        summary: "Restricted numbers",
      })
      .input(z.object({ companyId: z.uuid(), kind: z.enum(RESTRICTED_KINDS).optional() }))
      .output(z.array(Restricted))
      .handler(({ input, context }) => {
        const kinds = RESTRICTED_KINDS.filter(
          (kind) => (!input.kind || input.kind === kind) && can(context, VIEW[kind]),
        );
        if (kinds.length === 0) {
          requirePermission(context, VIEW[input.kind ?? "identity"]);
        }
        return context.inWorkspace(async (tx) => {
          await loadParty(tx, input.companyId);
          const rows = await restrictedOf(tx, input.companyId, kinds);
          await audit(
            tx,
            context,
            "party.restricted.viewed",
            { type: "company", id: input.companyId },
            { kinds, labels: rows.map((one) => `${one.kind}:${one.label}`) },
          );
          return rows;
        });
      }),

    /**
     * Records an identity or tax number for a party, saying why the agency holds it. An empty
     * value removes the one under that label. The entry, without the number, is audited.
     */
    add: teamProcedure
      .route({
        method: "POST",
        path: "/parties/{companyId}/restricted",
        summary: "Record a number",
      })
      .input(
        z.object({
          companyId: z.uuid(),
          kind: z.enum(RESTRICTED_KINDS),
          label: z.string().trim().min(1).max(60),
          value: z.string().trim().max(120),
          reason: z.string().trim().min(3, "Say why the agency holds this number.").max(500),
        }),
      )
      .output(z.object({ id: z.uuid() }))
      .handler(({ input, context }) => {
        requirePermission(context, VIEW[input.kind]);
        requirePermission(context, MANAGE[input.kind]);
        return context.inWorkspace(async (tx) => {
          await loadParty(tx, input.companyId);
          const id = crypto.randomUUID();
          await tx.insert(partyRestricted).values({
            id,
            workspaceId: context.workspaceId,
            companyId: input.companyId,
            kind: input.kind,
            label: input.label,
            value: input.value,
            reason: input.reason,
            enteredById: context.membership.id,
          });
          await audit(
            tx,
            context,
            input.value ? "party.restricted.recorded" : "party.restricted.removed",
            { type: "company", id: input.companyId },
            { kind: input.kind, label: input.label, reason: input.reason },
          );
          return { id };
        });
      }),
  },
};

export const auditProcedures = {
  /** The audit log, newest first, optionally about one thing. Needs audit.view. */
  list: teamProcedure
    .route({ method: "GET", path: "/audit", summary: "The audit log" })
    .input(
      z
        .object({
          subjectType: z.string().max(40).optional(),
          subjectId: z.uuid().optional(),
          limit: z.number().int().min(1).max(500).default(100),
        })
        .default({ limit: 100 }),
    )
    .output(z.array(AuditLine))
    .handler(({ input, context }) => {
      requirePermission(context, "audit.view");
      return context.inWorkspace(async (tx) => {
        const rows = await tx
          .select({
            id: auditEvent.id,
            action: auditEvent.action,
            subjectType: auditEvent.subjectType,
            subjectId: auditEvent.subjectId,
            detail: auditEvent.detail,
            ip: auditEvent.ip,
            name: user.name,
            email: user.email,
            createdAt: auditEvent.createdAt,
          })
          .from(auditEvent)
          .leftJoin(membership, eq(membership.id, auditEvent.membershipId))
          .leftJoin(user, eq(user.id, membership.userId))
          .where(
            and(
              input.subjectType ? eq(auditEvent.subjectType, input.subjectType) : undefined,
              input.subjectId ? eq(auditEvent.subjectId, input.subjectId) : undefined,
            ),
          )
          .orderBy(desc(auditEvent.createdAt))
          .limit(input.limit);
        return rows.map(({ name, email, ...rest }) => ({
          ...rest,
          by: email ? displayName(name ?? "", email) : null,
        }));
      });
    }),
};
