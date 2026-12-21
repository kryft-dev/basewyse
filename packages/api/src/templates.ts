// Templates (CONTEXT.md: Template, Template version, Field; docs/adr/0015-documents-and-signing.md).
//
// Who may do what:
// - Anyone who drafts documents (document.create) or changes templates (template.manage) reads
//   them; clients never do (every procedure is a teamProcedure, and the tables hide from clients).
// - template.manage adds templates, versions and template files, and adds the starters.
// - Versions are never changed: the database refuses it (migration 0015). New terms are a new
//   version; documents already made keep the version they were made from.
import { createHash } from "node:crypto";

import type { Transaction } from "@basewyse/db";
import { FIELD_KEY, FIELD_KINDS, TEMPLATE_KINDS } from "@basewyse/db/documents";
import type { FieldDefinition } from "@basewyse/db/documents";
import { document, template, templateFile, templateVersion } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import { companyFacts } from "./records.ts";
import type { PartyData } from "./render.ts";
import { documentProject } from "./render.ts";
import { STARTER_LIB, STARTER_LIB_PATH, STARTER_TEMPLATES } from "./starters/index.ts";
import { renderPdf, TypstError } from "./typst.ts";
import type { Caller } from "./work.ts";
import { Name } from "./work.ts";

// ---------------------------------------------------------------------------------------------
// Shapes

export const FieldDefinitionInput = z
  .object({
    key: z
      .string()
      .regex(
        FIELD_KEY,
        "A field's key is lower case letters, digits, - and _, starting with a letter.",
      ),
    label: z.string().trim().min(1).max(80),
    kind: z.enum(FIELD_KINDS),
    required: z.boolean().default(false),
    help: z.string().trim().max(300).optional(),
    fact: z
      .string()
      .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/)
      .max(120)
      .optional(),
  })
  .refine((field) => field.kind !== "company_fact" || field.fact, {
    message: "A company fact field names the fact it reads.",
  });

export const Fields = z
  .array(FieldDefinitionInput)
  .max(60)
  .refine((fields) => new Set(fields.map((one) => one.key)).size === fields.length, {
    message: "Each field needs its own key.",
  });

const Source = z.string().min(1).max(1_000_000);
const Kind = z.enum(TEMPLATE_KINDS);
const Key = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{0,59}$/, "Use lower case letters, digits and _, starting with a letter.");

export const TemplateSummary = z.object({
  id: z.uuid(),
  key: z.string(),
  name: z.string(),
  kind: Kind,
  description: z.string(),
  starter: z.string().nullable(),
  /** The newest version's number and id: what new documents are made from. */
  latestVersion: z.number().int(),
  latestVersionId: z.uuid(),
  updatedAt: z.date(),
});

const Version = z.object({
  id: z.uuid(),
  version: z.number().int(),
  notes: z.string(),
  fields: z.array(z.custom<FieldDefinition>()),
  createdAt: z.date(),
});

const TemplatePage = TemplateSummary.extend({
  versions: z.array(Version),
  /** The newest version's Typst source. */
  source: z.string(),
  /** How many documents were made from each version. */
  documentCounts: z.record(z.string(), z.number().int()),
});

const TemplateFile = z.object({
  id: z.uuid(),
  path: z.string(),
  sha256: z.string(),
  size: z.number().int(),
  updatedAt: z.date(),
});

const FilePath = z
  .string()
  .trim()
  .regex(
    /^(lib|assets|fonts|data)\/[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/,
    "Template files go under lib/, assets/, fonts/ or data/.",
  )
  // Every rendering writes these itself, from Records and the document (render.ts).
  .refine(
    (path) => path !== "data/company.yaml" && path !== "data/basewyse.json",
    "data/company.yaml and data/basewyse.json are written by Basewyse for each document.",
  )
  .refine((path) => !path.includes(".."), "No .. in a path.");

const Starter = z.object({
  key: z.string(),
  name: z.string(),
  kind: Kind,
  description: z.string(),
  added: z.boolean(),
});

/** A PDF, as the API hands one back. */
export const Pdf = z.instanceof(File);

/** PDF bytes as the File the API answers with. */
export const pdfFile = (bytes: Uint8Array, name: string) =>
  new File([Buffer.from(bytes)], name, { type: "application/pdf" });

export const sha256 = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");

/** A Typst failure as an answer the caller can act on, with Typst's own message. */
export function typstFailed(error: unknown): never {
  if (error instanceof TypstError) {
    throw new ORPCError("UNPROCESSABLE_CONTENT", {
      message: `Typst could not render it: ${error.message}`,
    });
  }
  throw error;
}

/** Anyone who works with templates: drafting documents or changing templates. */
const readsTemplates = (caller: Caller) =>
  requireAny(caller, ["template.manage", "document.create", "records.manage"]);

// ---------------------------------------------------------------------------------------------
// Reading

async function summaries(tx: Transaction) {
  const latest = tx
    .selectDistinctOn([templateVersion.templateId], {
      templateId: templateVersion.templateId,
      id: templateVersion.id,
      version: templateVersion.version,
    })
    .from(templateVersion)
    .orderBy(templateVersion.templateId, desc(templateVersion.version))
    .as("latest");
  return tx
    .select({
      id: template.id,
      key: template.key,
      name: template.name,
      kind: template.kind,
      description: template.description,
      starter: template.starter,
      latestVersion: latest.version,
      latestVersionId: latest.id,
      updatedAt: template.updatedAt,
    })
    .from(template)
    .innerJoin(latest, eq(latest.templateId, template.id))
    .orderBy(asc(sql`lower(${template.name})`));
}

/** One version with its template, for rendering. */
export async function versionForRender(tx: Transaction, versionId: string) {
  const [row] = await tx
    .select({
      id: templateVersion.id,
      version: templateVersion.version,
      source: templateVersion.source,
      fields: templateVersion.fields,
      templateId: template.id,
      key: template.key,
      name: template.name,
      kind: template.kind,
    })
    .from(templateVersion)
    .innerJoin(template, eq(template.id, templateVersion.templateId))
    .where(eq(templateVersion.id, versionId));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such template version." });
  }
  return row;
}

/** The workspace's template files, as a Typst project gets them. */
export async function templateLibrary(tx: Transaction) {
  const files = await tx
    .select({ path: templateFile.path, content: templateFile.content })
    .from(templateFile);
  // Every version too, at its place in the layout, so a template may import another, as an
  // amendment imports the agreement it amends. Versions never change, so neither does a render.
  const versions = await tx
    .select({ key: template.key, version: templateVersion.version, source: templateVersion.source })
    .from(templateVersion)
    .innerJoin(template, eq(template.id, templateVersion.templateId));
  const encoder = new TextEncoder();
  return [
    ...files,
    ...versions.map((one) => ({
      path: `templates/${one.key}/v${one.version}.typ`,
      content: encoder.encode(one.source),
    })),
  ];
}

// ---------------------------------------------------------------------------------------------
// Writing

async function addTemplate(
  tx: Transaction,
  caller: Caller,
  input: {
    key: string;
    name: string;
    kind: (typeof TEMPLATE_KINDS)[number];
    description: string;
    source: string;
    fields: Array<FieldDefinition>;
    starter?: string;
  },
) {
  const [made] = await tx
    .insert(template)
    .values({
      workspaceId: caller.workspaceId,
      key: input.key,
      name: input.name,
      kind: input.kind,
      description: input.description,
      starter: input.starter ?? null,
      createdById: caller.membership.id,
    })
    .onConflictDoNothing()
    .returning({ id: template.id });
  if (!made) {
    throw new ORPCError("CONFLICT", { message: `A template called ${input.key} is already here.` });
  }
  await tx.insert(templateVersion).values({
    workspaceId: caller.workspaceId,
    templateId: made.id,
    version: 1,
    source: input.source,
    fields: input.fields,
    notes: input.starter ? "Basewyse starter" : "",
    createdById: caller.membership.id,
  });
  return made.id;
}

async function putFile(tx: Transaction, caller: Caller, path: string, content: Uint8Array) {
  await tx
    .insert(templateFile)
    .values({
      workspaceId: caller.workspaceId,
      path,
      content,
      sha256: sha256(content),
      createdById: caller.membership.id,
    })
    .onConflictDoUpdate({
      target: [templateFile.workspaceId, templateFile.path],
      set: { content, sha256: sha256(content), updatedAt: new Date() },
    });
}

/** Sample values for a template preview: a made-up party, today, and each field's label. */
function sampleParties(fields: Array<FieldDefinition>) {
  const parties = new Map<string, PartyData>();
  const values: Record<string, string> = {};
  for (const field of fields) {
    if (field.kind === "party") {
      const id = `sample-${field.key}`;
      parties.set(id, {
        slug: field.key,
        name: `[${field.label}]`,
        address: "[Address]",
        country: "",
        email: "",
      });
      values[field.key] = id;
    }
  }
  return { parties, values };
}

// ---------------------------------------------------------------------------------------------
// Procedures

export const templateProcedures = {
  /** Every template, with its newest version. */
  list: teamProcedure
    .route({ method: "GET", path: "/templates", summary: "List templates" })
    .output(z.object({ templates: z.array(TemplateSummary), starters: z.array(Starter) }))
    .handler(({ context }) => {
      readsTemplates(context);
      return context.inWorkspace(async (tx) => {
        const templates = await summaries(tx);
        const added = new Set(templates.map((one) => one.starter));
        return {
          templates,
          starters: STARTER_TEMPLATES.map((one) => ({
            key: one.key,
            name: one.name,
            kind: one.kind,
            description: one.description,
            added: added.has(one.key),
          })),
        };
      });
    }),

  /** One template: its versions, newest first, and the newest one's source. */
  get: teamProcedure
    .route({ method: "GET", path: "/templates/{id}", summary: "A template and its versions" })
    .input(z.object({ id: z.uuid() }))
    .output(TemplatePage)
    .handler(({ input, context }) => {
      readsTemplates(context);
      return context.inWorkspace(async (tx) => {
        const summary = (await summaries(tx)).find((one) => one.id === input.id);
        if (!summary) {
          throw new ORPCError("NOT_FOUND", { message: "No such template." });
        }
        const versions = await tx
          .select({
            id: templateVersion.id,
            version: templateVersion.version,
            notes: templateVersion.notes,
            fields: templateVersion.fields,
            createdAt: templateVersion.createdAt,
            source: templateVersion.source,
          })
          .from(templateVersion)
          .where(eq(templateVersion.templateId, input.id))
          .orderBy(desc(templateVersion.version));
        const counts = await tx
          .select({ id: document.templateVersionId, n: sql<number>`count(*)::int` })
          .from(document)
          .innerJoin(templateVersion, eq(templateVersion.id, document.templateVersionId))
          .where(eq(templateVersion.templateId, input.id))
          .groupBy(document.templateVersionId);
        return {
          ...summary,
          versions: versions.map(({ source: _source, ...rest }) => rest),
          source: versions[0]?.source ?? "",
          documentCounts: Object.fromEntries(
            counts.map((one): [string, number] => [one.id ?? "", one.n]),
          ),
        };
      });
    }),

  /**
   * Adds starter templates (all of them, or those named) and the Typst library they use, as
   * template.manage. Starters already added are skipped.
   */
  addStarters: teamProcedure
    .route({ method: "POST", path: "/templates/starters", summary: "Add the starter templates" })
    .input(z.object({ keys: z.array(z.string()).max(20).optional() }))
    .output(z.array(TemplateSummary))
    .handler(({ input, context }) => {
      requirePermission(context, "template.manage");
      return context.inWorkspace(async (tx) => {
        const wanted = STARTER_TEMPLATES.filter(
          (one) => !input.keys || input.keys.includes(one.key),
        );
        const have = await tx
          .select({ starter: template.starter, key: template.key })
          .from(template)
          .where(
            inArray(
              template.key,
              wanted.map((one) => one.key),
            ),
          );
        const [lib] = await tx
          .select({ id: templateFile.id })
          .from(templateFile)
          .where(eq(templateFile.path, STARTER_LIB_PATH));
        if (!lib) {
          await putFile(tx, context, STARTER_LIB_PATH, new TextEncoder().encode(STARTER_LIB));
        }
        for (const one of wanted) {
          if (have.some((row) => row.key === one.key)) {
            continue;
          }
          await addTemplate(tx, context, { ...one, starter: one.key });
        }
        return summaries(tx);
      });
    }),

  /** A new template with its first version. Needs template.manage. */
  create: teamProcedure
    .route({ method: "POST", path: "/templates", summary: "Add a template" })
    .input(
      z.object({
        key: Key,
        name: Name,
        kind: Kind.default("contract"),
        description: z.string().trim().max(1000).default(""),
        source: Source,
        fields: Fields.default([]),
      }),
    )
    .output(TemplateSummary)
    .handler(({ input, context }) => {
      requirePermission(context, "template.manage");
      return context.inWorkspace(async (tx) => {
        const id = await addTemplate(tx, context, input);
        return (await summaries(tx)).find((one) => one.id === id)!;
      });
    }),

  /** Changes a template's name, kind or description. Its versions never change. */
  update: teamProcedure
    .route({ method: "PATCH", path: "/templates/{id}", summary: "Rename a template" })
    .input(
      z.object({
        id: z.uuid(),
        name: Name.optional(),
        kind: Kind.optional(),
        description: z.string().trim().max(1000).optional(),
      }),
    )
    .output(TemplateSummary)
    .handler(({ input, context }) => {
      requirePermission(context, "template.manage");
      return context.inWorkspace(async (tx) => {
        const { id, ...set } = input;
        const [row] = await tx
          .update(template)
          .set(set)
          .where(eq(template.id, id))
          .returning({ id: template.id });
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such template." });
        }
        return (await summaries(tx)).find((one) => one.id === id)!;
      });
    }),

  /** A new version of a template: new source and fields, with a note of what changed. */
  addVersion: teamProcedure
    .route({ method: "POST", path: "/templates/{id}/versions", summary: "Add a version" })
    .input(
      z.object({
        id: z.uuid(),
        source: Source,
        fields: Fields,
        notes: z.string().trim().max(1000).default(""),
      }),
    )
    .output(Version)
    .handler(({ input, context }) => {
      requirePermission(context, "template.manage");
      return context.inWorkspace(async (tx) => {
        const [last] = await tx
          .select({ version: templateVersion.version })
          .from(templateVersion)
          .where(eq(templateVersion.templateId, input.id))
          .orderBy(desc(templateVersion.version))
          .limit(1);
        if (!last) {
          throw new ORPCError("NOT_FOUND", { message: "No such template." });
        }
        const [made] = await tx
          .insert(templateVersion)
          .values({
            workspaceId: context.workspaceId,
            templateId: input.id,
            version: last.version + 1,
            source: input.source,
            fields: input.fields,
            notes: input.notes,
            createdById: context.membership.id,
          })
          .returning({
            id: templateVersion.id,
            version: templateVersion.version,
            notes: templateVersion.notes,
            fields: templateVersion.fields,
            createdAt: templateVersion.createdAt,
          });
        await tx.update(template).set({ updatedAt: new Date() }).where(eq(template.id, input.id));
        return made;
      });
    }),

  /**
   * A version rendered with sample values, as a PDF marked DRAFT: each field shows its label, and
   * each party a made-up one. Company facts come from the legal profile.
   */
  preview: teamProcedure
    .route({
      method: "POST",
      path: "/templates/versions/{versionId}/preview",
      summary: "Preview a version",
    })
    .input(z.object({ versionId: z.uuid() }))
    .output(Pdf)
    .handler(async ({ input, context }) => {
      readsTemplates(context);
      const project = await context.inWorkspace(async (tx) => {
        const version = await versionForRender(tx, input.versionId);
        const { parties, values } = sampleParties(version.fields);
        return documentProject({
          template: version,
          library: await templateLibrary(tx),
          company: await companyFacts(
            tx,
            context.workspaceId,
            new Date().toISOString().slice(0, 10),
          ),
          parties,
          values,
          draft: true,
        });
      });
      const pdf = await renderPdf(project).catch(typstFailed);
      return pdfFile(pdf, "preview.pdf");
    }),

  files: {
    /** The workspace's template files: shared Typst, images and fonts. */
    list: teamProcedure
      .route({ method: "GET", path: "/templates/files", summary: "List template files" })
      .output(z.array(TemplateFile))
      .handler(({ context }) => {
        readsTemplates(context);
        return context.inWorkspace((tx) =>
          tx
            .select({
              id: templateFile.id,
              path: templateFile.path,
              sha256: templateFile.sha256,
              size: sql<number>`octet_length(${templateFile.content})::int`,
              updatedAt: templateFile.updatedAt,
            })
            .from(templateFile)
            .orderBy(asc(templateFile.path)),
        );
      }),

    /** One template file's content. */
    get: teamProcedure
      .route({ method: "GET", path: "/templates/files/{id}", summary: "A template file" })
      .input(z.object({ id: z.uuid() }))
      .output(z.instanceof(File))
      .handler(async ({ input, context }) => {
        readsTemplates(context);
        const [row] = await context.inWorkspace((tx) =>
          tx
            .select({ path: templateFile.path, content: templateFile.content })
            .from(templateFile)
            .where(eq(templateFile.id, input.id)),
        );
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such template file." });
        }
        return new File([Buffer.from(row.content)], row.path.split("/").at(-1)!);
      }),

    /** Adds or replaces a template file at `path`. */
    put: teamProcedure
      .route({ method: "PUT", path: "/templates/files", summary: "Add or replace a template file" })
      .input(z.object({ path: FilePath, file: z.instanceof(Blob) }))
      .output(TemplateFile)
      .handler(async ({ input, context }) => {
        requirePermission(context, "template.manage");
        const content = new Uint8Array(await input.file.arrayBuffer());
        if (content.length > 10_000_000) {
          throw new ORPCError("PAYLOAD_TOO_LARGE", { message: "Template files are up to 10 MB." });
        }
        return context.inWorkspace(async (tx) => {
          await putFile(tx, context, input.path, content);
          const [row] = await tx
            .select({
              id: templateFile.id,
              path: templateFile.path,
              sha256: templateFile.sha256,
              size: sql<number>`octet_length(${templateFile.content})::int`,
              updatedAt: templateFile.updatedAt,
            })
            .from(templateFile)
            .where(eq(templateFile.path, input.path));
          return row;
        });
      }),

    /** Removes a template file. Documents already executed keep their PDF as it was. */
    remove: teamProcedure
      .route({ method: "DELETE", path: "/templates/files/{id}", summary: "Remove a template file" })
      .input(z.object({ id: z.uuid() }))
      .output(z.object({ id: z.uuid() }))
      .handler(async ({ input, context }) => {
        requirePermission(context, "template.manage");
        await context.inWorkspace((tx) =>
          tx.delete(templateFile).where(and(eq(templateFile.id, input.id))),
        );
        return { id: input.id };
      }),
  },
};
