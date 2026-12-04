// Records (CONTEXT.md: Legal profile, Company fact, Statutory record, Resolution, Policy;
// docs/adr/0015-documents-and-signing.md, "Records").
//
// Who may do what:
// - records.view reads the legal profile with its history, the statutory records and the
//   resolutions; records.manage adds to them. Row-level security hides them from everyone else.
// - Templates read the profile whoever renders them, through `record_facts_on` (migration 0018).
// - Every team member reads the policies and acknowledges them; records.manage writes them.
// - Clients see none of it.
import type { Transaction } from "@basewyse/db";
import { countryCode } from "@basewyse/db/countries";
import { isJsonObject } from "@basewyse/db/documents";
import type { Json, JsonObject } from "@basewyse/db/documents";
import {
  deal,
  document,
  invoice,
  membership,
  policy,
  policyAck,
  policyVersion,
  project,
  recordFact,
  recordFile,
  resolution,
  resolutionLink,
  user,
  workspace,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { can, requirePermission, teamProcedure } from "./procedures.ts";
import { factAt } from "./render.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import { sha256 } from "./templates.ts";
import { Name } from "./work.ts";

// ---------------------------------------------------------------------------------------------
// The legal profile

/** Sets `value` at a dotted key in nested facts. */
function setAt(facts: JsonObject, key: string, value: Json) {
  const parts = key.split(".");
  let at = facts;
  for (const part of parts.slice(0, -1)) {
    const next = at[part];
    if (!isJsonObject(next)) {
      at[part] = {};
    }
    const child = at[part];
    if (isJsonObject(child)) {
      at = child;
    }
  }
  at[parts.at(-1)!] = value;
}

/**
 * The agency's legal profile as it stood on `day` (YYYY-MM-DD), as nested facts: what a template
 * reads as `/data/company.yaml`. Until the profile names it, the agency is called by its
 * workspace's name.
 */
export async function companyFacts(
  tx: Transaction,
  workspaceId: string,
  day: string,
): Promise<JsonObject> {
  const [row] = await tx
    .select({ name: workspace.name })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  const facts: JsonObject = { name: row?.name ?? "" };
  const rows = await tx.execute<{ key: string; value: Json }>(
    sql`select key, value from record_facts_on(${day}::date) order by key`,
  );
  for (const one of rows) {
    setAt(facts, one.key, one.value);
  }
  return facts;
}

/** The agency's own country, from its legal profile: `country`, or its registered office's. */
export async function agencyCountry(tx: Transaction, workspaceId: string) {
  const facts = await companyFacts(tx, workspaceId, new Date().toISOString().slice(0, 10));
  const named = factAt(facts, "country") ?? factAt(facts, "registered_office.country");
  return countryCode(typeof named === "string" ? named : null);
}

// ---------------------------------------------------------------------------------------------
// Shapes

const FACT_CATEGORIES = [
  "identity",
  "address",
  "partner",
  "registration",
  "tax",
  "bank",
  "contact",
  "other",
] as const;
const RECORD_CATEGORIES = [
  "registration",
  "certificate",
  "filing",
  "approval",
  "tax",
  "bank",
  "other",
] as const;
const LINK_KINDS = ["document", "deal", "project", "invoice", "record_file", "note"] as const;

const JsonValue: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string().max(5000),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValue).max(100),
    z.record(z.string().max(60), JsonValue),
  ]),
);
const FactKey = z
  .string()
  .trim()
  .max(120)
  .regex(
    /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/,
    "Lower case words joined by _ and dots, such as tax.ntn.",
  );
const Day = z.iso.date();

const Fact = z.object({
  id: z.uuid(),
  key: z.string(),
  category: z.enum(FACT_CATEGORIES),
  value: z.custom<Json>(() => true),
  validFrom: z.string(),
  note: z.string(),
  enteredBy: z.string(),
  createdAt: z.date(),
});

const RecordFileShape = z.object({
  id: z.uuid(),
  title: z.string(),
  category: z.enum(RECORD_CATEGORIES),
  authority: z.string(),
  reference: z.string(),
  issuedOn: z.string().nullable(),
  fileName: z.string(),
  contentType: z.string(),
  size: z.number().int(),
  sha256: z.string(),
  factKeys: z.array(z.string()),
  archivedAt: z.date().nullable(),
  createdAt: z.date(),
});

const Link = z.object({
  id: z.uuid(),
  kind: z.enum(LINK_KINDS),
  targetId: z.uuid().nullable(),
  /** What the link points at, by name, or the note itself. */
  label: z.string(),
  note: z.string(),
});

const Resolution = z.object({
  id: z.uuid(),
  number: z.number().int(),
  title: z.string(),
  body: z.string(),
  passedOn: z.string(),
  documentId: z.uuid().nullable(),
  links: z.array(Link),
  createdAt: z.date(),
});

const PolicyShape = z.object({
  id: z.uuid(),
  key: z.string(),
  title: z.string(),
  /** The newest version, which members acknowledge. */
  current: z
    .object({
      id: z.uuid(),
      version: z.number().int(),
      summary: z.string(),
      body: z.string(),
      effectiveOn: z.string(),
      /** The caller acknowledged this version. */
      acknowledged: z.boolean(),
      /** Who acknowledged it and when: shown to records.view only. */
      acknowledgedBy: z.array(z.object({ name: z.string(), at: z.date() })),
    })
    .nullable(),
  versions: z.number().int(),
});

const personName = sql<string>`coalesce(nullif(${user.name}, ''), split_part(${user.email}, '@', 1))`;
const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();
const today = () => new Date().toISOString().slice(0, 10);
const isLinkKind = (kind: string): kind is (typeof LINK_KINDS)[number] =>
  (LINK_KINDS as ReadonlyArray<string>).includes(kind);

const first = (rows: Array<{ label: string }>) => rows[0]?.label ?? "";

/** What a resolution's link points at, by name: empty if the caller cannot see it. */
async function linkLabel(tx: Transaction, kind: string, targetId: string | null, note: string) {
  if (!targetId) {
    return note;
  }
  switch (kind) {
    case "document":
      return first(
        await tx.select({ label: document.title }).from(document).where(eq(document.id, targetId)),
      );
    case "deal":
      return first(await tx.select({ label: deal.title }).from(deal).where(eq(deal.id, targetId)));
    case "project":
      return first(
        await tx.select({ label: project.name }).from(project).where(eq(project.id, targetId)),
      );
    case "invoice":
      return first(
        await tx
          .select({
            label: sql<string>`coalesce('INV-' || lpad(${invoice.number}::text, 4, '0'), 'Draft invoice')`,
          })
          .from(invoice)
          .where(eq(invoice.id, targetId)),
      );
    default:
      return first(
        await tx
          .select({ label: recordFile.title })
          .from(recordFile)
          .where(eq(recordFile.id, targetId)),
      );
  }
}

async function loadResolutions(tx: Transaction, where?: SQL) {
  const rows = await tx
    .select({
      id: resolution.id,
      number: resolution.number,
      title: resolution.title,
      body: resolution.body,
      passedOn: resolution.passedOn,
      documentId: resolution.documentId,
      createdAt: resolution.createdAt,
    })
    .from(resolution)
    .where(where)
    .orderBy(desc(resolution.number));
  const links = await tx.select().from(resolutionLink).orderBy(asc(resolutionLink.createdAt));
  const result = [];
  for (const row of rows) {
    const mine = [];
    for (const one of links.filter((link) => link.resolutionId === row.id)) {
      if (isLinkKind(one.kind)) {
        mine.push({
          id: one.id,
          kind: one.kind,
          targetId: one.targetId,
          note: one.note,
          label: await linkLabel(tx, one.kind, one.targetId, one.note),
        });
      }
    }
    result.push({ ...row, links: mine });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Procedures

export const recordProcedures = {
  profile: {
    /**
     * The legal profile: each fact's value on `on` (default today), and its whole history,
     * newest first. `facts` is the nested form templates read as `/data/company.yaml`.
     */
    get: teamProcedure
      .route({ method: "GET", path: "/records/profile", summary: "The legal profile" })
      .input(z.object({ on: Day.optional() }).default({}))
      .output(
        z.object({
          on: z.string(),
          current: z.array(Fact),
          history: z.array(Fact),
          facts: z.custom<JsonObject>(() => true),
          country: z.string().nullable(),
        }),
      )
      .handler(({ input, context }) => {
        requirePermission(context, "records.view");
        const on = input.on ?? today();
        return context.inWorkspace(async (tx) => {
          const rows = await tx
            .select({
              id: recordFact.id,
              key: recordFact.key,
              category: recordFact.category,
              value: recordFact.value,
              validFrom: recordFact.validFrom,
              note: recordFact.note,
              enteredBy: personName,
              createdAt: recordFact.createdAt,
            })
            .from(recordFact)
            .innerJoin(membership, eq(membership.id, recordFact.enteredById))
            .innerJoin(user, eq(user.id, membership.userId))
            .orderBy(asc(recordFact.key), desc(recordFact.validFrom), desc(recordFact.createdAt));
          const history = rows.map((one) => ({ ...one, value: one.value ?? null }));
          const current = new Map<string, (typeof history)[number]>();
          for (const one of history) {
            if (one.validFrom <= on && !current.has(one.key)) {
              current.set(one.key, one);
            }
          }
          return {
            on,
            current: [...current.values()].filter((one) => one.value !== null),
            history,
            facts: await companyFacts(tx, context.workspaceId, on),
            country: await agencyCountry(tx, context.workspaceId),
          };
        });
      }),

    /**
     * Records a fact's value from a day on. History stays: the old value still holds before that
     * day, so documents dated then still read it. A null value removes the fact from that day.
     */
    set: teamProcedure
      .route({ method: "POST", path: "/records/profile", summary: "Record a fact" })
      .input(
        z.object({
          key: FactKey,
          category: z.enum(FACT_CATEGORIES).default("other"),
          value: JsonValue.optional(),
          /** The value as JSON text, for clients that edit it as text: an address, a list. */
          valueJson: z.string().max(20_000).optional(),
          validFrom: Day,
          note: z.string().trim().max(500).default(""),
        }),
      )
      .output(z.object({ id: z.uuid() }))
      .handler(({ input, context }) => {
        requirePermission(context, "records.manage");
        let value: Json = input.value ?? null;
        if (input.valueJson !== undefined) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(input.valueJson);
          } catch {
            throw new ORPCError("BAD_REQUEST", { message: "That JSON does not parse." });
          }
          value = JsonValue.parse(parsed);
        }
        return context.inWorkspace(async (tx) => {
          const id = crypto.randomUUID();
          await tx.insert(recordFact).values({
            id,
            workspaceId: context.workspaceId,
            key: input.key,
            category: input.category,
            value,
            validFrom: input.validFrom,
            note: input.note,
            enteredById: context.membership.id,
          });
          return { id };
        });
      }),
  },

  files: {
    /** The statutory records, newest first. Archived ones only when asked for. */
    list: teamProcedure
      .route({ method: "GET", path: "/records/files", summary: "Statutory records" })
      .input(z.object({ archived: z.boolean().default(false) }).default({ archived: false }))
      .output(z.array(RecordFileShape))
      .handler(({ input, context }) => {
        requirePermission(context, "records.view");
        return context.inWorkspace((tx) =>
          tx
            .select({
              id: recordFile.id,
              title: recordFile.title,
              category: recordFile.category,
              authority: recordFile.authority,
              reference: recordFile.reference,
              issuedOn: recordFile.issuedOn,
              fileName: recordFile.fileName,
              contentType: recordFile.contentType,
              size: recordFile.size,
              sha256: recordFile.sha256,
              factKeys: recordFile.factKeys,
              archivedAt: recordFile.archivedAt,
              createdAt: recordFile.createdAt,
            })
            .from(recordFile)
            .where(input.archived ? undefined : isNull(recordFile.archivedAt))
            .orderBy(desc(sql`coalesce(${recordFile.issuedOn}, ${recordFile.createdAt}::date)`)),
        );
      }),

    /** Files a statutory record under its original name, with its SHA-256. */
    upload: teamProcedure
      .route({ method: "POST", path: "/records/files", summary: "File a statutory record" })
      .input(
        z.object({
          file: z.file().max(25_000_000, "Records are up to 25 MB."),
          title: z.string().trim().min(1).max(200),
          category: z.enum(RECORD_CATEGORIES).default("other"),
          authority: z.string().trim().max(120).default(""),
          reference: z.string().trim().max(120).default(""),
          issuedOn: Day.nullable().optional(),
          factKeys: z.array(FactKey).max(20).default([]),
        }),
      )
      .output(RecordFileShape)
      .handler(async ({ input, context }) => {
        requirePermission(context, "records.manage");
        const bytes = new Uint8Array(await input.file.arrayBuffer());
        const key = newKey(context.workspaceId, "records");
        await fileStore(context).put(key, bytes);
        return context.inWorkspace(async (tx) => {
          const [row] = await tx
            .insert(recordFile)
            .values({
              workspaceId: context.workspaceId,
              title: input.title,
              category: input.category,
              authority: input.authority,
              reference: input.reference,
              issuedOn: input.issuedOn ?? null,
              fileName: input.file.name || "record",
              contentType: input.file.type || "application/octet-stream",
              size: bytes.length,
              sha256: sha256(bytes),
              storageKey: key,
              factKeys: input.factKeys,
              uploadedById: context.membership.id,
            })
            .returning();
          return row;
        });
      }),

    /** A statutory record's file, under its original name, checked against its hash. */
    download: teamProcedure
      .route({ method: "GET", path: "/records/files/{id}/file", summary: "A record's file" })
      .input(z.object({ id: z.uuid() }))
      .output(z.instanceof(File))
      .handler(async ({ input, context }) => {
        requirePermission(context, "records.view");
        const [row] = await context.inWorkspace((tx) =>
          tx.select().from(recordFile).where(eq(recordFile.id, input.id)),
        );
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such record." });
        }
        const bytes = await fileStore(context).get(row.storageKey);
        if (!bytes || sha256(bytes) !== row.sha256) {
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "The stored file is missing or no longer matches its hash.",
          });
        }
        return new File([Buffer.from(bytes)], row.fileName, { type: row.contentType });
      }),

    /** Archives a record, or brings it back. Records are never deleted. */
    archive: teamProcedure
      .route({ method: "POST", path: "/records/files/{id}/archive", summary: "Archive a record" })
      .input(z.object({ id: z.uuid(), archived: z.boolean() }))
      .output(z.object({ id: z.uuid() }))
      .handler(async ({ input, context }) => {
        requirePermission(context, "records.manage");
        await context.inWorkspace((tx) =>
          tx
            .update(recordFile)
            .set({ archivedAt: input.archived ? new Date() : null })
            .where(eq(recordFile.id, input.id)),
        );
        return { id: input.id };
      }),
  },

  resolutions: {
    /** Every resolution, newest number first, with what it authorises. */
    list: teamProcedure
      .route({ method: "GET", path: "/records/resolutions", summary: "Resolutions" })
      .output(z.array(Resolution))
      .handler(({ context }) => {
        requirePermission(context, "records.view");
        return context.inWorkspace((tx) => loadResolutions(tx));
      }),

    /**
     * Records a resolution with the next number, and what it authorises: documents, deals,
     * projects, invoices, records, or a line of text.
     */
    create: teamProcedure
      .route({ method: "POST", path: "/records/resolutions", summary: "Record a resolution" })
      .input(
        z.object({
          title: Name,
          body: z.string().trim().max(20_000).default(""),
          passedOn: Day,
          documentId: z.uuid().nullable().optional(),
          links: z
            .array(
              z.object({
                kind: z.enum(LINK_KINDS),
                targetId: z.uuid().nullable().optional(),
                note: z.string().trim().max(500).default(""),
              }),
            )
            .max(50)
            .default([]),
        }),
      )
      .output(Resolution)
      .handler(({ input, context }) => {
        requirePermission(context, "records.manage");
        return context.inWorkspace(async (tx) => {
          // One numbering per workspace, with no gaps: hold it while the next number is taken.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('resolution:' || ${context.workspaceId}))`,
          );
          const [last] = await tx
            .select({ n: sql<number>`coalesce(max(${resolution.number}), 0)::int` })
            .from(resolution);
          const id = crypto.randomUUID();
          await tx.insert(resolution).values({
            id,
            workspaceId: context.workspaceId,
            number: (last?.n ?? 0) + 1,
            title: input.title,
            body: input.body,
            passedOn: input.passedOn,
            documentId: input.documentId ?? null,
            createdById: context.membership.id,
          });
          for (const link of input.links) {
            if (link.kind !== "note" && !link.targetId) {
              throw new ORPCError("BAD_REQUEST", { message: "A link names what it points at." });
            }
            if (
              link.kind !== "note" &&
              link.targetId &&
              !(await linkLabel(tx, link.kind, link.targetId, ""))
            ) {
              throw new ORPCError("BAD_REQUEST", { message: `No such ${link.kind} you can see.` });
            }
            await tx.insert(resolutionLink).values({
              workspaceId: context.workspaceId,
              resolutionId: id,
              kind: link.kind,
              targetId: link.kind === "note" ? null : (link.targetId ?? null),
              note: link.note,
            });
          }
          const [made] = await loadResolutions(tx, eq(resolution.id, id));
          return made;
        });
      }),
  },

  policies: {
    /** Every policy with its newest version and whether the caller acknowledged it. */
    list: teamProcedure
      .route({ method: "GET", path: "/records/policies", summary: "Policies" })
      .output(z.array(PolicyShape))
      .handler(({ context }) =>
        context.inWorkspace(async (tx) => {
          const policies = await tx.select().from(policy).orderBy(asc(policy.title));
          const seesAcks = can(context, "records.view");
          const result = [];
          for (const one of policies) {
            const versions = await tx
              .select()
              .from(policyVersion)
              .where(eq(policyVersion.policyId, one.id))
              .orderBy(desc(policyVersion.version));
            const latest = versions[0];
            const acks = latest
              ? await tx
                  .select({
                    membershipId: policyAck.membershipId,
                    name: personName,
                    at: policyAck.createdAt,
                  })
                  .from(policyAck)
                  .innerJoin(membership, eq(membership.id, policyAck.membershipId))
                  .innerJoin(user, eq(user.id, membership.userId))
                  .where(eq(policyAck.policyVersionId, latest.id))
              : [];
            result.push({
              id: one.id,
              key: one.key,
              title: one.title,
              versions: versions.length,
              current: latest
                ? {
                    id: latest.id,
                    version: latest.version,
                    summary: latest.summary,
                    body: latest.body,
                    effectiveOn: latest.effectiveOn,
                    acknowledged: acks.some((ack) => ack.membershipId === context.membership.id),
                    acknowledgedBy: seesAcks ? acks.map(({ name, at }) => ({ name, at })) : [],
                  }
                : null,
            });
          }
          return result;
        }),
      ),

    /** A new policy, or a new version of the one with the same key. Needs records.manage. */
    publish: teamProcedure
      .route({ method: "POST", path: "/records/policies", summary: "Publish a policy version" })
      .input(
        z.object({
          key: z
            .string()
            .trim()
            .regex(/^[a-z][a-z0-9_]{0,59}$/),
          title: Name,
          summary: z.string().trim().max(500).default(""),
          body: z.string().trim().min(1).max(100_000),
          effectiveOn: Day,
        }),
      )
      .output(z.object({ id: z.uuid(), version: z.number().int() }))
      .handler(({ input, context }) => {
        requirePermission(context, "records.manage");
        return context.inWorkspace(async (tx) => {
          const [existing] = await tx.select().from(policy).where(eq(policy.key, input.key));
          const policyId = existing?.id ?? crypto.randomUUID();
          if (existing) {
            await tx.update(policy).set({ title: input.title }).where(eq(policy.id, policyId));
          } else {
            await tx.insert(policy).values({
              id: policyId,
              workspaceId: context.workspaceId,
              key: input.key,
              title: input.title,
              createdById: context.membership.id,
            });
          }
          const [last] = await tx
            .select({ n: sql<number>`coalesce(max(${policyVersion.version}), 0)::int` })
            .from(policyVersion)
            .where(eq(policyVersion.policyId, policyId));
          const id = crypto.randomUUID();
          const version = (last?.n ?? 0) + 1;
          await tx.insert(policyVersion).values({
            id,
            workspaceId: context.workspaceId,
            policyId,
            version,
            summary: input.summary,
            body: input.body,
            effectiveOn: input.effectiveOn,
            createdById: context.membership.id,
          });
          return { id, version };
        });
      }),

    /** The caller acknowledges a policy version: they read it and accept it. */
    acknowledge: teamProcedure
      .route({
        method: "POST",
        path: "/records/policies/acknowledge",
        summary: "Acknowledge a policy",
      })
      .input(z.object({ versionId: z.uuid() }))
      .output(z.object({ versionId: z.uuid(), at: z.date() }))
      .handler(({ input, context }) =>
        context.inWorkspace(async (tx) => {
          const [version] = await tx
            .select({ id: policyVersion.id })
            .from(policyVersion)
            .where(eq(policyVersion.id, input.versionId));
          if (!version) {
            throw new ORPCError("NOT_FOUND", { message: "No such policy version." });
          }
          await tx
            .insert(policyAck)
            .values({
              workspaceId: context.workspaceId,
              policyVersionId: input.versionId,
              membershipId: context.membership.id,
            })
            .onConflictDoNothing();
          const [had] = await tx
            .select({ at: policyAck.createdAt })
            .from(policyAck)
            .where(
              and(
                eq(policyAck.policyVersionId, input.versionId),
                eq(policyAck.membershipId, context.membership.id),
              ),
            );
          return { versionId: input.versionId, at: had.at };
        }),
      ),
  },
};
