// Leads, their qualification and the outreach log (CONTEXT.md: Lead, Outreach log, Qualification
// check), docs/adr/0017-sales-and-outreach.md.
//
// Who sees what:
// - lead.view.all sees every lead, lead.view.own the leads given to them; lead.manage.* says which
//   of those they may work. Giving a lead to someone else needs lead.assign.
// - outreach.view.all sees every touch; outreach.view.own their own and those on the leads and
//   deals they own. outreach.log.own logs touches on the leads and deals they may work.
// - The log is append-only in the database (migration 0028): commission is attributed from it.
// - Nothing here sends anything. Outreach is written by people, outside Basewyse, and logged here
//   with proof. AI agents may research leads and log a reply that came in, but never log a sent
//   message, convert a lead or give one out: a person does those.
import { createHash } from "node:crypto";

import type { Transaction } from "@basewyse/db";
import {
  company,
  deal,
  lead,
  leadBrief,
  membership,
  outreachTouch,
  salesSettings,
  salesSource,
  TOUCH_CHANNELS,
  user,
} from "@basewyse/db/schema";
import type { QualificationCheck } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import {
  addContact,
  Contact,
  ContactFields,
  emailFromLead,
  findContact,
  selectContact,
} from "./contacts.ts";
import type { ApiContext } from "./context.ts";
import { refuseAgent } from "./documents.ts";
import { agentBehind } from "./extensions.ts";
import {
  Currency,
  Deal,
  loadDeals,
  openStage,
  sourceFor,
  SourceRef,
  ValueMinor,
} from "./pipeline.ts";
import { activeMember, can, requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import { defaultFileStore, newKey } from "./storage.ts";
import type { Caller } from "./work.ts";
import { announce, CompanyRef, displayName, Name, Person } from "./work.ts";

type Context = ApiContext & Caller;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const fileStore = (context: Pick<ApiContext, "files">) => context.files ?? defaultFileStore();

/** What a new workspace checks a lead for, until it words its own. */
export const DEFAULT_CHECKS: ReadonlyArray<QualificationCheck> = [
  { key: "reachable", label: "Reachable in writing: a public email or an active profile" },
  { key: "need", label: "A need we can see, with evidence" },
  { key: "fit", label: "Fits what we do, and can pay for it" },
  { key: "rules", label: "Their country's rules let us write to them" },
];

// ---------------------------------------------------------------------------------------------
// Settings

export const Settings = z.object({
  qualificationChecks: z.array(z.object({ key: z.string(), label: z.string() })),
  /** AI lead briefs the workspace takes a day. */
  briefDailyCap: z.number().int(),
  /** May change them (pipeline.configure). */
  canConfigure: z.boolean(),
});

/** The workspace's sales settings, made with the defaults the first time they are read. */
export async function settingsOf(tx: Transaction, workspaceId: string) {
  const read = () =>
    tx
      .select({
        qualificationChecks: salesSettings.qualificationChecks,
        briefDailyCap: salesSettings.briefDailyCap,
      })
      .from(salesSettings);
  const [found] = await read();
  if (found) {
    return found;
  }
  await tx
    .insert(salesSettings)
    .values({ workspaceId, qualificationChecks: [...DEFAULT_CHECKS] })
    .onConflictDoNothing();
  const [made] = await read();
  return made;
}

// ---------------------------------------------------------------------------------------------
// Shapes

const Country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Use a two-letter country code, such as DE.");

export const Lead = z.object({
  id: z.uuid(),
  name: z.string(),
  contactName: z.string(),
  website: z.string(),
  country: z.string().nullable(),
  contact: z.string(),
  description: z.string(),
  source: SourceRef.nullable(),
  /** The rep working it, or null while nobody is given it. */
  owner: Person.nullable(),
  status: z.enum(["open", "disqualified", "converted"]),
  /** Which qualification checks it passes, by key. */
  checks: z.record(z.string(), z.boolean()),
  /** It passes every check the workspace sets, so it may become a deal. */
  qualified: z.boolean(),
  disqualifiedReason: z.string().nullable(),
  company: CompanyRef.nullable(),
  /** The company contact linked from this lead, visible with contact.view.all. */
  contactId: z.uuid().nullable(),
  /** The deal it became. */
  deal: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  touchCount: z.number().int(),
  lastTouchAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Lead = z.infer<typeof Lead>;

export const Touch = z.object({
  id: z.uuid(),
  leadId: z.uuid().nullable(),
  dealId: z.uuid().nullable(),
  member: Person,
  channel: z.enum(TOUCH_CHANNELS),
  direction: z.enum(["out", "in"]),
  happenedAt: z.date(),
  proofUrl: z.string(),
  /** An uploaded proof file, fetched with outreach.proof. */
  proofFile: z.object({ name: z.string(), type: z.string() }).nullable(),
  note: z.string(),
  /** The earlier touch this one puts right. */
  correctsId: z.uuid().nullable(),
  /** The touches that put this one right. */
  correctedBy: z.array(z.uuid()),
  /** The AI agent that logged it, for a reply that came in. */
  byAgent: z.string().nullable(),
  createdAt: z.date(),
});
export type Touch = z.infer<typeof Touch>;

// ---------------------------------------------------------------------------------------------
// Reading

/** Only the leads the caller may see: every one with lead.view.all, theirs with lead.view.own. */
const leadsVisibleTo = (caller: Caller) =>
  can(caller, "lead.view.all")
    ? undefined
    : can(caller, "lead.view.own")
      ? eq(lead.ownerId, caller.membership.id)
      : sql`false`;

const leadWorkable = (caller: Caller, row: { ownerId: string | null }) =>
  can(caller, "lead.manage.all") ||
  (can(caller, "lead.manage.own") && row.ownerId === caller.membership.id);

const isQualified = (checks: Record<string, boolean>, wanted: ReadonlyArray<QualificationCheck>) =>
  wanted.every((one) => checks[one.key] === true);

/** Leads matching `where` that the caller may see, with their source, owner, company and deal. */
export async function loadLeads(
  tx: Transaction,
  caller: Caller,
  where?: SQL,
  /** Every lead, whatever the caller sees: for the server's own work once a permission is checked. */
  all = false,
): Promise<Array<Lead>> {
  const owner = sql<
    string | null
  >`(select coalesce(nullif(trim(u.name), ''), split_part(u.email, '@', 1)) from ${membership} m join ${user} u on u.id = m.user_id where m.id = ${lead.ownerId})`;
  const rows = await tx
    .select({
      row: lead,
      ownerName: owner,
      sourceName: salesSource.name,
      sourceKind: salesSource.kind,
      companyName: company.name,
      dealTitle: deal.title,
      touchCount: sql<number>`(select count(*)::int from ${outreachTouch} t where t.lead_id = ${lead.id})`,
      lastTouchAt: sql<Date | null>`(select max(t.happened_at) from ${outreachTouch} t where t.lead_id = ${lead.id})`,
    })
    .from(lead)
    .leftJoin(salesSource, eq(salesSource.id, lead.sourceId))
    .leftJoin(company, eq(company.id, lead.companyId))
    .leftJoin(deal, eq(deal.id, lead.dealId))
    .where(and(all ? undefined : leadsVisibleTo(caller), where))
    .orderBy(desc(lead.updatedAt));
  const settings = await settingsOf(tx, caller.workspaceId);
  return rows.map(({ row, ...joined }) => ({
    id: row.id,
    name: row.name,
    contactName: row.contactName,
    website: row.website,
    country: row.country,
    contact: row.contact,
    description: row.description,
    source:
      row.sourceId && joined.sourceName && joined.sourceKind
        ? { id: row.sourceId, name: joined.sourceName, kind: joined.sourceKind }
        : null,
    owner: row.ownerId ? { id: row.ownerId, name: joined.ownerName ?? "" } : null,
    status: row.status,
    checks: row.checks,
    qualified: isQualified(row.checks, settings.qualificationChecks),
    disqualifiedReason: row.disqualifiedReason,
    company:
      row.companyId && joined.companyName ? { id: row.companyId, name: joined.companyName } : null,
    contactId: can(caller, "contact.view.all") ? row.contactId : null,
    deal: row.dealId && joined.dealTitle ? { id: row.dealId, title: joined.dealTitle } : null,
    touchCount: joined.touchCount,
    lastTouchAt: joined.lastTouchAt ? new Date(joined.lastTouchAt) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

/** Touches matching `where` that the caller may see (row-level security), newest first. */
export async function loadTouches(tx: Transaction, where?: SQL): Promise<Array<Touch>> {
  const rows = await tx
    .select({ row: outreachTouch, name: user.name, email: user.email })
    .from(outreachTouch)
    .innerJoin(membership, eq(membership.id, outreachTouch.memberId))
    .innerJoin(user, eq(user.id, membership.userId))
    .where(where)
    .orderBy(desc(outreachTouch.happenedAt), desc(outreachTouch.createdAt));
  const corrections = new Map<string, Array<string>>();
  for (const { row } of rows) {
    if (row.correctsId) {
      corrections.set(row.correctsId, [...(corrections.get(row.correctsId) ?? []), row.id]);
    }
  }
  return rows.map(({ row, name, email }) => ({
    id: row.id,
    leadId: row.leadId,
    dealId: row.dealId,
    member: { id: row.memberId, name: displayName(name, email) },
    channel: row.channel,
    direction: row.direction,
    happenedAt: row.happenedAt,
    proofUrl: row.proofUrl,
    proofFile: row.proofKey
      ? { name: row.proofName ?? "proof", type: row.proofType ?? "application/octet-stream" }
      : null,
    note: row.note,
    correctsId: row.correctsId,
    correctedBy: corrections.get(row.id) ?? [],
    byAgent: row.byAgent,
    createdAt: row.createdAt,
  }));
}

/**
 * One lead the caller may see, and with `work` also work. NOT_FOUND when they may not see it;
 * FORBIDDEN when they see it but may not work it.
 */
async function leadFor(tx: Transaction, caller: Caller, leadId: string, work = true, lock = false) {
  const query = tx
    .select()
    .from(lead)
    .where(and(eq(lead.id, leadId), leadsVisibleTo(caller)));
  const [row] = await (lock ? query.for("update") : query);
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such lead in this workspace." });
  }
  if (work && !leadWorkable(caller, row)) {
    throw new ORPCError("FORBIDDEN", {
      message: "You can see this lead but not work it.",
      data: { permission: "lead.manage.own" },
    });
  }
  return row;
}

async function oneLead(tx: Transaction, caller: Caller, leadId: string) {
  const [found] = await loadLeads(tx, caller, eq(lead.id, leadId));
  return found;
}

/** Checks a member may be given a lead: a team member of this workspace, not a client. */
async function checkRep(tx: Transaction, caller: Caller, ownerId: string | null) {
  if (ownerId === caller.membership.id) {
    return;
  }
  requirePermission(caller, "lead.assign", "You need lead.assign to give a lead to someone else.");
  if (ownerId === null) {
    return;
  }
  const [who] = await tx
    .select({ client: membership.client })
    .from(membership)
    .where(and(activeMember, eq(membership.id, ownerId)));
  if (!who || who.client) {
    throw new ORPCError("BAD_REQUEST", {
      message: "A lead goes to a member of this workspace who is not a client.",
    });
  }
}

async function announceLead(context: Context, leadId: string) {
  await announce(context, {
    type: "sales.changed",
    workspaceId: context.workspaceId,
    what: "lead",
    leadId,
  });
}

/**
 * Work done once the caller's permission is checked, seeing every lead and deal: converting a
 * lead makes its company and deal, which a rep's own visibility might not reach.
 */
const asServer = <T>(context: Context, fn: (tx: Transaction) => Promise<T>) =>
  context.database.withWorkspace(context.workspaceId, fn, { membershipId: context.membership.id });

// ---------------------------------------------------------------------------------------------
// Procedures

const LeadFields = {
  name: z.string().trim().min(1).max(200),
  contactName: z.string().trim().max(200).optional(),
  website: z.string().trim().max(500).optional(),
  country: Country.nullable().optional(),
  contact: z.string().trim().max(1000).optional(),
  description: z.string().trim().max(5000).optional(),
  sourceId: z.uuid().nullable().optional(),
  companyId: z.uuid().nullable().optional(),
};

export const Brief = z.object({
  id: z.uuid(),
  lead: z.object({ id: z.uuid(), name: z.string() }),
  /** The rep it is for. */
  forMember: Person,
  summary: z.string(),
  /** Markdown. */
  body: z.string(),
  writtenBy: Person,
  /** The AI agent that wrote it, or null for a person. */
  byAgent: z.string().nullable(),
  doneAt: z.date().nullable(),
  createdAt: z.date(),
});
export type Brief = z.infer<typeof Brief>;

/** Briefs matching `where` that the caller may see (whoever sees the lead), newest first. */
const nameOf = (column: typeof leadBrief.forMemberId | typeof leadBrief.writtenById) =>
  sql<string>`(select coalesce(nullif(trim(u.name), ''), split_part(u.email, '@', 1)) from ${membership} m join ${user} u on u.id = m.user_id where m.id = ${column})`;

export async function loadBriefs(tx: Transaction, where?: SQL): Promise<Array<Brief>> {
  const rows = await tx
    .select({
      row: leadBrief,
      leadName: lead.name,
      forName: nameOf(leadBrief.forMemberId),
      writerName: nameOf(leadBrief.writtenById),
    })
    .from(leadBrief)
    .innerJoin(lead, eq(lead.id, leadBrief.leadId))
    .where(where)
    .orderBy(desc(leadBrief.createdAt));
  return rows.map(({ row, leadName, forName, writerName }) => ({
    id: row.id,
    lead: { id: row.leadId, name: leadName },
    forMember: { id: row.forMemberId, name: forName },
    summary: row.summary,
    body: row.body,
    writtenBy: { id: row.writtenById, name: writerName },
    byAgent: row.byAgent,
    doneAt: row.doneAt,
    createdAt: row.createdAt,
  }));
}

/** The caller's briefs still waiting: Needs you in the Inbox. */
export const openBriefsFor = (membershipId: string) =>
  and(eq(leadBrief.forMemberId, membershipId), isNull(leadBrief.doneAt));

const LeadPage = Lead.extend({
  /** The workspace's qualification checks, in order. */
  qualificationChecks: z.array(z.object({ key: z.string(), label: z.string() })),
  touches: z.array(Touch),
  briefs: z.array(Brief),
  canWork: z.boolean(),
  canAssign: z.boolean(),
  canLog: z.boolean(),
  canPromoteContact: z.boolean(),
  /** May make it a deal: works it, may add deals, and it is qualified and open. */
  canConvert: z.boolean(),
});

export const leadProcedures = {
  /** The leads the caller may see, most recently changed first. */
  list: teamProcedure
    .route({ method: "GET", path: "/leads", summary: "Leads" })
    .input(
      z
        .object({
          status: z.enum(["open", "disqualified", "converted"]).optional(),
          /** Only the caller's own. */
          mine: z.boolean().optional(),
        })
        .optional(),
    )
    .output(z.array(Lead))
    .handler(({ input, context }) => {
      requirePermission(context, "lead.view.own");
      return context.inWorkspace((tx) =>
        loadLeads(
          tx,
          context,
          and(
            input?.status ? eq(lead.status, input.status) : undefined,
            input?.mine ? eq(lead.ownerId, context.membership.id) : undefined,
          ),
        ),
      );
    }),

  /** One lead with its checks, its outreach log and what the caller may do to it. */
  get: teamProcedure
    .route({ method: "GET", path: "/leads/{id}", summary: "A lead and its outreach log" })
    .input(z.object({ id: z.uuid() }))
    .output(LeadPage)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const row = await leadFor(tx, context, input.id, false);
        const found = await oneLead(tx, context, input.id);
        const settings = await settingsOf(tx, context.workspaceId);
        const canWork = leadWorkable(context, row);
        return {
          ...found,
          qualificationChecks: settings.qualificationChecks,
          touches: await loadTouches(tx, eq(outreachTouch.leadId, input.id)),
          briefs: await loadBriefs(tx, eq(leadBrief.leadId, input.id)),
          canWork,
          canAssign: can(context, "lead.assign"),
          canLog: canWork && can(context, "outreach.log.own"),
          canPromoteContact: !row.contactId && canWork && can(context, "contact.manage"),
          canConvert:
            canWork && can(context, "deal.manage.own") && found.qualified && row.status === "open",
        };
      }),
    ),

  /**
   * Adds a lead. It is the caller's unless `ownerId` says otherwise (lead.assign; null leaves it
   * for someone to be given). Only details the lead shares in public belong here.
   */
  create: teamProcedure
    .route({ method: "POST", path: "/leads", summary: "Add a lead" })
    .input(z.object({ ...LeadFields, ownerId: z.uuid().nullable().optional() }))
    .output(Lead)
    .handler(async ({ input, context }) => {
      requirePermission(context, "lead.manage.own");
      const { ownerId: wanted, ...fields } = input;
      const ownerId = wanted === undefined ? context.membership.id : wanted;
      // Written as the server's work once checked: a lead given to someone else, or to nobody, is
      // out of the caller's own sight unless they see every lead.
      const made = await asServer(context, async (tx) => {
        await checkRep(tx, context, ownerId);
        if (fields.sourceId) {
          await sourceFor(tx, fields.sourceId);
        }
        const [row] = await tx
          .insert(lead)
          .values({
            workspaceId: context.workspaceId,
            ...fields,
            ownerId,
            createdById: context.membership.id,
          })
          .returning({ id: lead.id });
        return (await loadLeads(tx, context, eq(lead.id, row.id), true))[0];
      });
      await announceLead(context, made.id);
      return made;
    }),

  /** Changes what is known about a lead. */
  update: teamProcedure
    .route({ method: "POST", path: "/leads/{id}", summary: "Change a lead" })
    .input(
      z.object({
        id: z.uuid(),
        ...LeadFields,
        name: LeadFields.name.optional(),
      }),
    )
    .output(Lead)
    .handler(async ({ input, context }) => {
      const { id, ...changes } = input;
      const changed = await context.inWorkspace(async (tx) => {
        const row = await leadFor(tx, context, id, true, true);
        if (
          row.contactId &&
          changes.companyId !== undefined &&
          changes.companyId !== row.companyId
        ) {
          throw new ORPCError("BAD_REQUEST", {
            message: "This lead is linked to a contact at its company.",
          });
        }
        if (changes.sourceId) {
          await sourceFor(tx, changes.sourceId);
        }
        await tx.update(lead).set(changes).where(eq(lead.id, id));
        return oneLead(tx, context, id);
      });
      await announceLead(context, id);
      return changed;
    }),

  /** Gives a lead to a rep, or to nobody (null). Needs lead.assign. Never by an AI agent. */
  assign: teamProcedure
    .route({ method: "POST", path: "/leads/{id}/owner", summary: "Give a lead to a rep" })
    .input(z.object({ id: z.uuid(), ownerId: z.uuid().nullable() }))
    .output(Lead)
    .handler(async ({ input, context }) => {
      requirePermission(context, "lead.assign");
      await refuseAgent(context, "give leads out");
      const given = await asServer(context, async (tx) => {
        const [row] = await tx.select({ id: lead.id }).from(lead).where(eq(lead.id, input.id));
        if (!row) {
          throw new ORPCError("NOT_FOUND", { message: "No such lead in this workspace." });
        }
        await checkRep(tx, context, input.ownerId);
        await tx.update(lead).set({ ownerId: input.ownerId }).where(eq(lead.id, input.id));
        return (await loadLeads(tx, context, eq(lead.id, input.id), true))[0];
      });
      await announceLead(context, input.id);
      return given;
    }),

  /** Ticks or unticks qualification checks, by key. */
  check: teamProcedure
    .route({ method: "POST", path: "/leads/{id}/checks", summary: "Tick a lead's checks" })
    .input(z.object({ id: z.uuid(), checks: z.record(z.string().max(40), z.boolean()) }))
    .output(Lead)
    .handler(async ({ input, context }) => {
      const checked = await context.inWorkspace(async (tx) => {
        const row = await leadFor(tx, context, input.id);
        const settings = await settingsOf(tx, context.workspaceId);
        const known = new Set(settings.qualificationChecks.map((one) => one.key));
        if (Object.keys(input.checks).some((key) => !known.has(key))) {
          throw new ORPCError("BAD_REQUEST", { message: "No such qualification check." });
        }
        await tx
          .update(lead)
          .set({ checks: { ...row.checks, ...input.checks } })
          .where(eq(lead.id, input.id));
        return oneLead(tx, context, input.id);
      });
      await announceLead(context, input.id);
      return checked;
    }),

  /** Sets a lead aside, saying why; `reopen` takes it back. */
  disqualify: teamProcedure
    .route({ method: "POST", path: "/leads/{id}/disqualify", summary: "Disqualify a lead" })
    .input(z.object({ id: z.uuid(), reason: z.string().trim().min(1).max(500) }))
    .output(Lead)
    .handler(async ({ input, context }) => {
      const done = await context.inWorkspace(async (tx) => {
        const row = await leadFor(tx, context, input.id);
        if (row.status === "converted") {
          throw new ORPCError("CONFLICT", { message: "This lead is already a deal." });
        }
        await tx
          .update(lead)
          .set({ status: "disqualified", disqualifiedReason: input.reason })
          .where(eq(lead.id, input.id));
        return oneLead(tx, context, input.id);
      });
      await announceLead(context, input.id);
      return done;
    }),

  reopen: teamProcedure
    .route({ method: "POST", path: "/leads/{id}/reopen", summary: "Reopen a lead" })
    .input(z.object({ id: z.uuid() }))
    .output(Lead)
    .handler(async ({ input, context }) => {
      const done = await context.inWorkspace(async (tx) => {
        const row = await leadFor(tx, context, input.id);
        if (row.status !== "disqualified") {
          throw new ORPCError("CONFLICT", { message: "Only a disqualified lead is reopened." });
        }
        await tx
          .update(lead)
          .set({ status: "open", disqualifiedReason: null })
          .where(eq(lead.id, input.id));
        return oneLead(tx, context, input.id);
      });
      await announceLead(context, input.id);
      return done;
    }),

  /** Reuses a company contact or makes one from a lead. The lead keeps its outreach history. */
  promoteContact: teamProcedure
    .route({
      method: "POST",
      path: "/leads/{id}/contact",
      summary: "Link a lead to a company contact",
    })
    .input(
      z.object({
        ...ContactFields,
        id: z.uuid(),
        contactId: z.uuid().optional(),
        name: ContactFields.name.optional(),
      }),
    )
    .output(z.object({ lead: Lead, contact: Contact }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "contact.manage");
      const promoted = await context.inWorkspace(async (tx) => {
        const row = await leadFor(tx, context, input.id, true, true);
        if (row.contactId && (!input.contactId || input.contactId === row.contactId)) {
          const existing = await findContact(tx, row.contactId);
          return { lead: await oneLead(tx, context, row.id), contact: existing };
        }
        const selected = input.contactId
          ? await selectContact(tx, input.contactId, row.companyId ?? undefined)
          : null;
        let companyId = row.companyId ?? selected?.companyId;
        if (!companyId) {
          requirePermission(context, "company.manage.all");
          const [made] = await tx
            .insert(company)
            .values({
              workspaceId: context.workspaceId,
              name: row.name.slice(0, 120),
              createdById: context.membership.id,
            })
            .returning({ id: company.id });
          companyId = made.id;
        }
        const linked =
          selected ??
          (await addContact(tx, {
            workspaceId: context.workspaceId,
            companyId,
            name: input.name ?? (row.contactName || row.name),
            email: input.email === undefined ? emailFromLead(row.contact) : input.email,
            title: input.title,
            phone: input.phone,
          }));
        await tx.update(lead).set({ companyId, contactId: linked.id }).where(eq(lead.id, row.id));
        return { lead: await oneLead(tx, context, row.id), contact: linked };
      });
      await announceLead(context, input.id);
      return promoted;
    }),

  /**
   * Makes a qualified lead its deal (CONTEXT.md, Lead): for its company, or a new company named
   * after it, owned by the lead's rep, from the lead's source, in the board's first open stage
   * unless `stageId` says another. The lead's outreach log stays with it and counts for the deal.
   * Needs lead.manage and deal.manage.own. Never by an AI agent: a person decides.
   */
  convert: teamProcedure
    .route({ method: "POST", path: "/leads/{id}/convert", summary: "Make a lead a deal" })
    .input(
      z.object({
        id: z.uuid(),
        title: Name.optional(),
        valueMinor: ValueMinor.default(0),
        currency: Currency.default("USD"),
        stageId: z.uuid().optional(),
        expectedCloseOn: z.iso.date().nullable().optional(),
      }),
    )
    .output(z.object({ lead: Lead, deal: Deal }))
    .handler(async ({ input, context }) => {
      requirePermission(context, "deal.manage.own");
      await refuseAgent(context, "make leads into deals");
      // Lock the lead through conversion, so its company and any contact link stay in step.
      // The company and deal are the server's to write after checking the caller can work the lead.
      const dealId = await asServer(context, async (tx) => {
        const row = await leadFor(tx, context, input.id, true, true);
        if (row.status !== "open") {
          throw new ORPCError("CONFLICT", {
            message:
              row.status === "converted" ? "This lead is already a deal." : "Reopen it first.",
          });
        }
        const settings = await settingsOf(tx, context.workspaceId);
        if (!isQualified(row.checks, settings.qualificationChecks)) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Tick every qualification check before it becomes a deal.",
          });
        }
        let companyId = row.companyId;
        if (!companyId) {
          const [made] = await tx
            .insert(company)
            .values({
              workspaceId: context.workspaceId,
              name: row.name.slice(0, 120),
              createdById: context.membership.id,
            })
            .returning({ id: company.id });
          companyId = made.id;
        }
        const [made] = await tx
          .insert(deal)
          .values({
            workspaceId: context.workspaceId,
            companyId,
            title: input.title ?? row.name.slice(0, 120),
            valueMinor: input.valueMinor,
            currency: input.currency,
            ownerId: row.ownerId ?? context.membership.id,
            stageId: await openStage(tx, input.stageId),
            outcome: "open",
            sourceId: row.sourceId,
            expectedCloseOn: input.expectedCloseOn ?? null,
            description: row.description,
            createdById: context.membership.id,
          })
          .returning({ id: deal.id });
        await tx
          .update(lead)
          .set({ status: "converted", dealId: made.id, companyId, convertedAt: new Date() })
          .where(eq(lead.id, row.id));
        return made.id;
      });
      await announceLead(context, input.id);
      await announce(context, { type: "deal.changed", workspaceId: context.workspaceId, dealId });
      return context.inWorkspace(async (tx) => ({
        lead: await oneLead(tx, context, input.id),
        deal: (await loadDeals(tx, context, eq(deal.id, dealId)))[0],
      }));
    }),
};

// ---------------------------------------------------------------------------------------------
// The outreach log

/** Checks the caller may log a touch on this lead or deal: they work it. */
async function subjectFor(
  tx: Transaction,
  caller: Caller,
  subject: { leadId?: string; dealId?: string },
) {
  if (subject.leadId) {
    const row = await leadFor(tx, caller, subject.leadId);
    return { leadId: row.id, dealId: row.dealId };
  }
  const [found] = await loadDeals(tx, caller, eq(deal.id, subject.dealId ?? ""));
  if (!found) {
    throw new ORPCError("NOT_FOUND", { message: "No such deal in this workspace." });
  }
  const mayWork =
    can(caller, "deal.manage.all") ||
    (can(caller, "deal.manage.own") && found.owner.id === caller.membership.id);
  if (!mayWork) {
    throw new ORPCError("FORBIDDEN", { message: "You can see this deal but not work it." });
  }
  return { leadId: null, dealId: found.id };
}

/** Where a deal's touches are: on it, and on the lead it came from. */
export const touchesOfDeal = (dealId: string) =>
  or(
    eq(outreachTouch.dealId, dealId),
    inArray(
      outreachTouch.leadId,
      sql`(select ${lead.id} from ${lead} where ${lead.dealId} = ${dealId})`,
    ),
  );

const ProofFile = z
  .file()
  .max(10_000_000, "Proof is up to 10 MB.")
  .refine(
    (file) => ["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(file.type),
    "Proof is a PNG, JPEG or WebP screenshot, or a PDF.",
  );

export const outreachProcedures = {
  /**
   * Logs one touch with a lead or a deal: the channel, which way, when (now unless `happenedAt`
   * says), and proof, a link or a file. It is the caller's touch. It is never changed: a mistake
   * is put right by logging a new touch with `correctsId`. AI agents may log only a reply that came
   * in; a sent message is logged by the person who wrote it.
   */
  log: teamProcedure
    .route({ method: "POST", path: "/outreach", summary: "Log an outreach touch" })
    .input(
      z
        .object({
          leadId: z.uuid().optional(),
          dealId: z.uuid().optional(),
          channel: z.enum(TOUCH_CHANNELS),
          direction: z.enum(["out", "in"]),
          happenedAt: z.coerce.date().optional(),
          proofUrl: z.url().max(2000).optional(),
          proof: ProofFile.optional(),
          note: z.string().trim().max(5000).optional(),
          correctsId: z.uuid().optional(),
        })
        .refine((value) => (value.leadId === undefined) !== (value.dealId === undefined), {
          message: "Log it on a lead or on a deal.",
        }),
    )
    .output(Touch)
    .handler(async ({ input, context }) => {
      requirePermission(context, "outreach.log.own");
      const agent = await agentBehind(context.headers);
      if (agent && input.direction === "out") {
        await refuseAgent(context, "send outreach or log a message as sent");
      }
      if (input.happenedAt && input.happenedAt.getTime() > Date.now() + 5 * 60_000) {
        throw new ORPCError("BAD_REQUEST", { message: "A touch has already happened." });
      }
      const file = input.proof;
      const proof = file
        ? await (async () => {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const key = newKey(context.workspaceId, "outreach");
            await fileStore(context).put(key, bytes);
            return {
              proofKey: key,
              proofName: file.name || "proof",
              proofType: file.type,
              proofSha256: sha256(bytes),
            };
          })()
        : {};
      const id = await context.inWorkspace(async (tx) => {
        const subject = await subjectFor(tx, context, input);
        if (input.correctsId) {
          const [earlier] = await tx
            .select({ leadId: outreachTouch.leadId, dealId: outreachTouch.dealId })
            .from(outreachTouch)
            .where(eq(outreachTouch.id, input.correctsId));
          if (
            !earlier ||
            (earlier.leadId ?? null) !== (input.leadId ?? earlier.leadId ?? null) ||
            (input.dealId !== undefined && earlier.dealId !== input.dealId)
          ) {
            throw new ORPCError("BAD_REQUEST", {
              message: "A correction puts right a touch on the same lead or deal.",
            });
          }
        }
        const [row] = await tx
          .insert(outreachTouch)
          .values({
            workspaceId: context.workspaceId,
            leadId: input.leadId ?? null,
            dealId: input.dealId ?? null,
            memberId: context.membership.id,
            channel: input.channel,
            direction: input.direction,
            happenedAt: input.happenedAt ?? new Date(),
            proofUrl: input.proofUrl ?? "",
            ...proof,
            note: input.note ?? "",
            correctsId: input.correctsId ?? null,
            byAgent: agent,
          })
          .returning({ id: outreachTouch.id });
        if (subject.leadId) {
          await tx.update(lead).set({ updatedAt: new Date() }).where(eq(lead.id, subject.leadId));
        }
        return row.id;
      });
      if (input.leadId) {
        await announceLead(context, input.leadId);
      } else if (input.dealId) {
        await announce(context, {
          type: "deal.changed",
          workspaceId: context.workspaceId,
          dealId: input.dealId,
        });
      }
      const [made] = await context.inWorkspace((tx) => loadTouches(tx, eq(outreachTouch.id, id)));
      return made;
    }),

  /**
   * The touches the caller may see: on one lead, on one deal (with its lead's), by one member,
   * and between two days, newest first.
   */
  list: teamProcedure
    .route({ method: "GET", path: "/outreach", summary: "The outreach log" })
    .input(
      z
        .object({
          leadId: z.uuid().optional(),
          dealId: z.uuid().optional(),
          memberId: z.uuid().optional(),
          from: z.iso.date().optional(),
          to: z.iso.date().optional(),
          limit: z.number().int().min(1).max(500).default(200),
        })
        .optional(),
    )
    .output(z.array(Touch))
    .handler(async ({ input, context }) => {
      requirePermission(context, "outreach.view.own");
      const touches = await context.inWorkspace((tx) =>
        loadTouches(
          tx,
          and(
            input?.leadId ? eq(outreachTouch.leadId, input.leadId) : undefined,
            input?.dealId ? touchesOfDeal(input.dealId) : undefined,
            input?.memberId ? eq(outreachTouch.memberId, input.memberId) : undefined,
            input?.from
              ? gte(outreachTouch.happenedAt, new Date(`${input.from}T00:00:00Z`))
              : undefined,
            input?.to
              ? lte(outreachTouch.happenedAt, new Date(`${input.to}T23:59:59.999Z`))
              : undefined,
          ),
        ),
      );
      return touches.slice(0, input?.limit ?? 200);
    }),

  /** A touch's proof file, checked against its hash. */
  proof: teamProcedure
    .route({ method: "GET", path: "/outreach/{id}/proof", summary: "A touch's proof" })
    .input(z.object({ id: z.uuid() }))
    .output(z.file())
    .handler(async ({ input, context }) => {
      requirePermission(context, "outreach.view.own");
      const [row] = await context.inWorkspace((tx) =>
        tx.select().from(outreachTouch).where(eq(outreachTouch.id, input.id)),
      );
      if (!row?.proofKey) {
        throw new ORPCError("NOT_FOUND", { message: "No such proof." });
      }
      const bytes = await fileStore(context).get(row.proofKey);
      if (!bytes || sha256(bytes) !== row.proofSha256) {
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "The stored file does not match its hash, so it is not handed out.",
        });
      }
      return new File([new Uint8Array(bytes)], row.proofName ?? "proof", {
        type: row.proofType ?? "application/octet-stream",
      });
    }),
};

// ---------------------------------------------------------------------------------------------
// Settings

export const salesSettingsProcedures = {
  /** The qualification checks and the daily cap on AI lead briefs. */
  settings: teamProcedure
    .route({ method: "GET", path: "/sales/settings", summary: "Sales settings" })
    .output(Settings)
    .handler(async ({ context }) => {
      requireAny(context, ["lead.view.own", "deal.view.own"]);
      const found = await asServer(context, (tx) => settingsOf(tx, context.workspaceId));
      return { ...found, canConfigure: can(context, "pipeline.configure") };
    }),

  /** Words the qualification checks, in order, and sets the daily cap on AI lead briefs. */
  updateSettings: teamProcedure
    .route({ method: "POST", path: "/sales/settings", summary: "Change the sales settings" })
    .input(
      z.object({
        qualificationChecks: z
          .array(
            z.object({
              key: z
                .string()
                .trim()
                .regex(/^[a-z0-9_]{1,40}$/, "A check's key is lower-case letters, digits and _."),
              label: z.string().trim().min(1).max(200),
            }),
          )
          .max(20)
          .optional(),
        briefDailyCap: z.number().int().min(0).max(500).optional(),
      }),
    )
    .output(Settings)
    .handler(async ({ input, context }) => {
      requirePermission(context, "pipeline.configure");
      const keys = input.qualificationChecks?.map((one) => one.key) ?? [];
      if (new Set(keys).size !== keys.length) {
        throw new ORPCError("BAD_REQUEST", { message: "Give each check its own key." });
      }
      const saved = await asServer(context, async (tx) => {
        const current = await settingsOf(tx, context.workspaceId);
        await tx
          .update(salesSettings)
          .set({
            qualificationChecks: input.qualificationChecks ?? current.qualificationChecks,
            briefDailyCap: input.briefDailyCap ?? current.briefDailyCap,
            updatedAt: new Date(),
          })
          .where(eq(salesSettings.workspaceId, context.workspaceId));
        return settingsOf(tx, context.workspaceId);
      });
      await announce(context, {
        type: "sales.changed",
        workspaceId: context.workspaceId,
        what: "pipeline",
      });
      return { ...saved, canConfigure: true };
    }),
};

// ---------------------------------------------------------------------------------------------
// Lead briefs

export const briefProcedures = {
  /**
   * Files a brief on a lead for its rep's Inbox: a one-line summary and the brief in Markdown.
   * Written by an AI agent working outside Basewyse through the API, acting for a member who works
   * the lead (lead.manage.own on it, or lead.manage.all), with the Basewyse-Agent header; a person
   * may write one too. The workspace takes at most `briefDailyCap` a day (UTC), so reps are never
   * flooded: past it the call answers 429 and the agent tries tomorrow. The lead must have a rep.
   */
  create: teamProcedure
    .route({ method: "POST", path: "/leads/{leadId}/briefs", summary: "File a lead brief" })
    .input(
      z.object({
        leadId: z.uuid(),
        summary: z.string().trim().min(1).max(300),
        body: z.string().trim().min(1).max(50_000),
      }),
    )
    .output(Brief)
    .handler(async ({ input, context }) => {
      requirePermission(context, "lead.manage.own");
      const agent = await agentBehind(context.headers);
      const id = await context.inWorkspace(async (tx) => {
        const row = await leadFor(tx, context, input.leadId);
        if (!row.ownerId) {
          throw new ORPCError("PRECONDITION_FAILED", {
            message: "Give the lead to a rep first: a brief goes to their Inbox.",
          });
        }
        if (row.status !== "open") {
          throw new ORPCError("CONFLICT", { message: "Briefs are for open leads." });
        }
        // The cap counts every brief today, so it is read under the settings row's lock: two
        // agents filing at once cannot both take the last place.
        const settings = await settingsOf(tx, context.workspaceId);
        await tx
          .select({ one: salesSettings.workspaceId })
          .from(salesSettings)
          .where(eq(salesSettings.workspaceId, context.workspaceId))
          .for("update");
        const [today] = await asServer(context, (server) =>
          server
            .select({ n: sql<number>`count(*)::int` })
            .from(leadBrief)
            .where(
              sql`${leadBrief.createdAt} >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`,
            ),
        );
        if (today.n >= settings.briefDailyCap) {
          throw new ORPCError("TOO_MANY_REQUESTS", {
            message: `This workspace takes ${settings.briefDailyCap} lead briefs a day, and has them. Try again tomorrow.`,
            data: { cap: settings.briefDailyCap },
          });
        }
        const [made] = await tx
          .insert(leadBrief)
          .values({
            workspaceId: context.workspaceId,
            leadId: row.id,
            forMemberId: row.ownerId,
            summary: input.summary,
            body: input.body,
            writtenById: context.membership.id,
            byAgent: agent,
          })
          .returning({ id: leadBrief.id });
        return made.id;
      });
      await announceLead(context, input.leadId);
      const [made] = await context.inWorkspace((tx) => loadBriefs(tx, eq(leadBrief.id, id)));
      return made;
    }),

  /** The caller's briefs: those still waiting, or with `done` those they finished too. */
  list: teamProcedure
    .route({ method: "GET", path: "/briefs", summary: "Your lead briefs" })
    .input(z.object({ done: z.boolean().default(false) }).optional())
    .output(z.array(Brief))
    .handler(({ input, context }) => {
      requirePermission(context, "lead.view.own");
      return context.inWorkspace((tx) =>
        loadBriefs(
          tx,
          input?.done
            ? eq(leadBrief.forMemberId, context.membership.id)
            : openBriefsFor(context.membership.id),
        ),
      );
    }),

  /** Marks a brief done: it leaves the Inbox. Only the rep it is for. */
  done: teamProcedure
    .route({ method: "POST", path: "/briefs/{id}/done", summary: "Mark a lead brief done" })
    .input(z.object({ id: z.uuid() }))
    .output(Brief)
    .handler(async ({ input, context }) => {
      const done = await context.inWorkspace(async (tx) => {
        const changed = await tx
          .update(leadBrief)
          .set({ doneAt: sql`coalesce(${leadBrief.doneAt}, now())` })
          .where(and(eq(leadBrief.id, input.id), eq(leadBrief.forMemberId, context.membership.id)))
          .returning({ id: leadBrief.id, leadId: leadBrief.leadId });
        if (changed.length === 0) {
          throw new ORPCError("NOT_FOUND", { message: "No such brief of yours." });
        }
        return changed[0];
      });
      await announceLead(context, done.leadId);
      const [found] = await context.inWorkspace((tx) => loadBriefs(tx, eq(leadBrief.id, input.id)));
      return found;
    }),
};
