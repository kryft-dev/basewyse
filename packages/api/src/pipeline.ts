// Deals and the Pipeline (CONTEXT.md: Deal, Pipeline).
//
// Who sees what (docs/adr/0014-roles-and-permissions.md):
// - Client members get nothing here: every procedure is a teamProcedure. The portal never shows
//   the pipeline.
// - Stages are the workspace's own (pipeline_stage): open ones it edits with pipeline.configure,
//   and one fixed won and one fixed lost stage, reached only by winning and losing.
// - deal.view.all sees every deal, deal.view.own the ones they own; deal.manage.all and
//   deal.manage.own say which of those they may add, change and move. Winning and losing need
//   deal.win and deal.lose on top, giving a deal to someone else deal.reassign, adding a company
//   company.manage.all, and starting the project a won deal becomes project.create.
import type { Transaction } from "@basewyse/db";
import {
  company,
  deal,
  dealStageLog,
  lead,
  lostReason,
  outreachTouch,
  membership,
  pipelineStage,
  project,
  salesSource,
  projectMember,
  user,
} from "@basewyse/db/schema";
import type { StageKind } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, inArray, isNotNull, isNull, lt, notInArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { createProjectChannels } from "./channels.ts";
import { Contact, loadContacts } from "./contacts.ts";
import type { ApiContext } from "./context.ts";
import { activeMember, can, requireAny, requirePermission, teamProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { announce, CompanyRef, displayName, Name, Person } from "./work.ts";

// ---------------------------------------------------------------------------------------------
// Shapes

/** A stage as a deal carries it: its name, kind and win probability. */
export const StageRef = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(["open", "won", "lost"]),
  /** Percent: what the forecast weighs a deal here by. */
  probability: z.number().int(),
  /** An open deal untouched for longer than this many days here is going stale. */
  staleDays: z.number().int(),
});
export type StageRef = z.infer<typeof StageRef>;

const Stage = StageRef.extend({ position: z.number().int(), dealCount: z.number().int() });

const ReasonRef = z.object({ id: z.uuid(), name: z.string() });

/** Where a deal or lead came from (CONTEXT.md, Source). */
export const SourceRef = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(["platform", "outreach", "warm", "referral", "partner", "other"]),
});

/** Minor units (cents), so 1,234.50 is 123450. Up to a hundred billion in major units. */
export const ValueMinor = z.number().int().min(0).max(10_000_000_000_000);
export const Currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a three-letter currency code, such as USD.");
export const Day = z.iso.date();
const Description = z.string().trim().max(5000);
const Reason = z.string().trim().min(1).max(500);
/** What happens next, in a few words. Blank clears it. */
const NextStep = z
  .string()
  .trim()
  .max(200)
  .transform((value) => value || null)
  .nullable();

export const Deal = z.object({
  id: z.uuid(),
  /** Its number in the workspace: D-17. */
  number: z.number().int(),
  title: z.string(),
  stage: StageRef,
  /** Open, won or lost: the kind of its stage. */
  outcome: z.enum(["open", "won", "lost"]),
  valueMinor: z.number().int(),
  currency: z.string(),
  /** A calendar day, `YYYY-MM-DD`. */
  expectedCloseOn: z.string().nullable(),
  description: z.string(),
  /** What happens next to move it along, such as "Send the revised quote". */
  nextStep: z.string().nullable(),
  /** When the next step is due, a calendar day `YYYY-MM-DD`. */
  nextStepOn: z.string().nullable(),
  /** Why it was won or lost, in words. */
  closedReason: z.string().nullable(),
  /** Which of the workspace's lost reasons, for a lost deal that gave one. */
  lostReason: ReasonRef.nullable(),
  /** Where it came from. An agency partner's jobs are each a deal under the agency's company. */
  source: SourceRef.nullable(),
  /** The member who referred it, who earns their referrer share of its net receipts. */
  referrerId: z.uuid().nullable(),
  closedAt: z.date().nullable(),
  company: CompanyRef,
  owner: Person,
  /** The project a won deal became or was linked to. */
  project: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Still open and past its expected close date. */
  overdue: z.boolean(),
  /** The newest outreach touch the caller sees on it or on the lead it came from. */
  lastTouchAt: z.date().nullable(),
  /** When it reached the stage it is in. */
  stageSince: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Deal = z.infer<typeof Deal>;

const DealPage = Deal.extend({
  contacts: z.array(Contact),
  /** May change and move it (deal.manage.all, or deal.manage.own on their own). */
  canChange: z.boolean(),
  /** May win it (deal.win) and lose it (deal.lose), besides changing it. */
  canWin: z.boolean(),
  canLose: z.boolean(),
  /** May give the deal to someone else (deal.reassign). */
  canReassign: z.boolean(),
  /** May start or link the project when it is won (project.create and project.view.all). */
  canStartProject: z.boolean(),
  /** The company's projects, to link a won deal to one of them. */
  companyProjects: z.array(z.object({ id: z.uuid(), name: z.string(), status: z.string() })),
  /** Every stage it has been in, oldest first: the deal's stage history. */
  stageHistory: z.array(z.object({ stage: StageRef, at: z.date() })),
});

/** What to do about the project when a deal is won. */
const ProjectChoice = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("create"),
    /** Defaults to the deal's title. */
    name: Name.optional(),
    /** Put on as contributors, besides the winner and the deal's owner, who manage it. */
    memberIds: z.array(z.uuid()).max(50).optional(),
  }),
  z.object({ mode: z.literal("link"), projectId: z.uuid() }),
]);

// ---------------------------------------------------------------------------------------------
// Reading deals

/** Today in the database's clock, so "overdue" means the same on every app instance. */
const isOverdue = sql<boolean>`coalesce(${deal.outcome} = 'open' and ${deal.expectedCloseOn} < current_date, false)`;

/** Only the deals the caller may see: every deal with deal.view.all, their own with deal.view.own. */
const visibleTo = (caller: Caller) =>
  can(caller, "deal.view.all")
    ? undefined
    : can(caller, "deal.view.own")
      ? eq(deal.ownerId, caller.membership.id)
      : sql`false`;

/** Only the deals the caller may change: deal.manage.all, or deal.manage.own for their own. */
const workableBy = (caller: Caller) =>
  can(caller, "deal.manage.all")
    ? undefined
    : can(caller, "deal.manage.own")
      ? eq(deal.ownerId, caller.membership.id)
      : sql`false`;

const asDate = (value: string | Date | null) => (value === null ? null : new Date(value));

/** Deals matching `where` that the caller may see, with their company, owner and project. */
export async function loadDeals(
  tx: Transaction,
  caller: Caller,
  where?: SQL,
): Promise<Array<Deal>> {
  const rows = await tx
    .select({
      id: deal.id,
      number: deal.number,
      title: deal.title,
      outcome: deal.outcome,
      stageId: pipelineStage.id,
      stageName: pipelineStage.name,
      stageKind: pipelineStage.kind,
      stageProbability: pipelineStage.probability,
      stageStaleDays: pipelineStage.staleDays,
      lostReasonId: lostReason.id,
      lostReasonName: lostReason.name,
      referrerId: deal.referrerId,
      sourceId: salesSource.id,
      sourceName: salesSource.name,
      sourceKind: salesSource.kind,
      valueMinor: deal.valueMinor,
      currency: deal.currency,
      expectedCloseOn: deal.expectedCloseOn,
      description: deal.description,
      nextStep: deal.nextStep,
      nextStepOn: deal.nextStepOn,
      closedReason: deal.closedReason,
      closedAt: deal.closedAt,
      createdAt: deal.createdAt,
      updatedAt: deal.updatedAt,
      overdue: isOverdue,
      // Per deal through the indexes: grouping every touch first runs into row-level security's
      // row estimates and a nested loop (1.5 s on 800 deals against 14 ms this way).
      lastTouchAt: sql<Date | null>`greatest(
        (select max(t.happened_at) from ${outreachTouch} t where t.deal_id = ${deal.id}),
        (select max(t.happened_at) from ${outreachTouch} t join ${lead} l on l.id = t.lead_id where l.deal_id = ${deal.id})
      )`.mapWith(asDate),
      stageSince:
        sql<Date | null>`(select max(s.at) from ${dealStageLog} s where s.deal_id = ${deal.id} and s.stage_id = ${deal.stageId})`.mapWith(
          asDate,
        ),
      companyId: company.id,
      companyName: company.name,
      ownerId: deal.ownerId,
      ownerName: user.name,
      ownerEmail: user.email,
      projectId: project.id,
      projectName: project.name,
    })
    .from(deal)
    .innerJoin(company, eq(company.id, deal.companyId))
    .innerJoin(membership, eq(membership.id, deal.ownerId))
    .innerJoin(user, eq(user.id, membership.userId))
    .innerJoin(pipelineStage, eq(pipelineStage.id, deal.stageId))
    .leftJoin(lostReason, eq(lostReason.id, deal.lostReasonId))
    .leftJoin(salesSource, eq(salesSource.id, deal.sourceId))
    .leftJoin(project, eq(project.id, deal.projectId))
    .where(and(visibleTo(caller), where))
    // By stage along the board; soonest to close first, undated last; then oldest first.
    .orderBy(
      asc(pipelineStage.position),
      sql`${deal.expectedCloseOn} asc nulls last`,
      asc(deal.createdAt),
    );
  return rows.map(
    ({
      companyId,
      companyName,
      ownerId,
      ownerName,
      ownerEmail,
      projectId,
      projectName,
      stageId,
      stageName,
      stageKind,
      stageProbability,
      stageStaleDays,
      lostReasonId,
      lostReasonName,
      sourceId,
      sourceName,
      sourceKind,
      ...row
    }) => ({
      ...row,
      source:
        sourceId && sourceName && sourceKind
          ? { id: sourceId, name: sourceName, kind: sourceKind }
          : null,
      stage: {
        id: stageId,
        name: stageName,
        kind: stageKind,
        probability: stageProbability,
        staleDays: stageStaleDays,
      },
      lostReason:
        lostReasonId && lostReasonName ? { id: lostReasonId, name: lostReasonName } : null,
      company: { id: companyId, name: companyName },
      owner: { id: ownerId, name: displayName(ownerName, ownerEmail) },
      project: projectId && projectName ? { id: projectId, name: projectName } : null,
    }),
  );
}

/** The caller's open deals past their expected close date: deal items in Needs you. */
export const overdueDealsOf = (membershipId: string) =>
  and(
    eq(deal.ownerId, membershipId),
    eq(deal.outcome, "open"),
    isNotNull(deal.expectedCloseOn),
    lt(deal.expectedCloseOn, sql`current_date`),
  );

/**
 * One deal the caller may see, and with `work` also change. NOT_FOUND when they may not see it,
 * so other people's deals stay unseen; FORBIDDEN when they see it but may not change it.
 */
async function dealForWork(tx: Transaction, caller: Caller, dealId: string, work = true) {
  const [row] = await tx
    .select({ row: deal, workable: sql<boolean>`${workableBy(caller) ?? sql`true`}` })
    .from(deal)
    .where(and(eq(deal.id, dealId), visibleTo(caller)));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such deal in this workspace." });
  }
  if (work && !row.workable) {
    throw new ORPCError("FORBIDDEN", {
      message: "You can see this deal but not change it.",
      data: { permission: "deal.manage.own" },
    });
  }
  return row.row;
}

async function oneDeal(tx: Transaction, caller: Caller, dealId: string) {
  const [one] = await loadDeals(tx, caller, eq(deal.id, dealId));
  return one;
}

/** Checks a member may own a deal: a team member of this workspace, not a client. */
async function checkOwner(tx: Transaction, caller: Caller, ownerId: string) {
  if (ownerId !== caller.membership.id) {
    requirePermission(
      caller,
      "deal.reassign",
      "You need deal.reassign to give a deal to someone else.",
    );
  }
  // Row-level security limits this to memberships in the caller's own workspace.
  const [who] = await tx
    .select({ client: membership.client })
    .from(membership)
    .where(and(activeMember, eq(membership.id, ownerId)));
  if (!who || who.client) {
    throw new ORPCError("BAD_REQUEST", {
      message: "A deal's owner is a member of this workspace who is not a client.",
    });
  }
}

/** A won deal with a project stays won: the work has started. */
function refuseIfStarted(row: typeof deal.$inferSelect) {
  if (row.outcome === "won" && row.projectId) {
    throw new ORPCError("CONFLICT", {
      message: "This deal is won and its project has started, so it stays won.",
    });
  }
}

/**
 * Starts the project a won deal becomes, or links it to one of its company's projects, and puts
 * people on it. Runs inside the caller's transaction, so the deal is won with its project or not
 * at all.
 */
async function projectForWonDeal(
  tx: Transaction,
  caller: Caller,
  row: typeof deal.$inferSelect,
  choice: z.infer<typeof ProjectChoice>,
): Promise<string> {
  requirePermission(caller, "project.create");
  const put = async (projectId: string, membershipId: string, role: "manager" | "contributor") => {
    await tx
      .insert(projectMember)
      .values({ workspaceId: caller.workspaceId, projectId, membershipId, role })
      .onConflictDoNothing();
  };
  // The deal's owner goes on the project too, unless they have since become a client (ADR 0003).
  const [owner] = await tx
    .select({ client: membership.client })
    .from(membership)
    .where(and(activeMember, eq(membership.id, row.ownerId)));
  const ownerWorks = owner !== undefined && !owner.client;
  if (choice.mode === "link") {
    const [found] = await tx
      .select({ id: project.id, companyId: project.companyId })
      .from(project)
      .where(eq(project.id, choice.projectId));
    if (!found || found.companyId !== row.companyId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Link the deal to one of its own company's projects.",
      });
    }
    if (ownerWorks) {
      await put(found.id, row.ownerId, "contributor");
    }
    return found.id;
  }
  const [created] = await tx
    .insert(project)
    .values({
      workspaceId: caller.workspaceId,
      companyId: row.companyId,
      name: choice.name ?? row.title,
      createdById: caller.membership.id,
      leadId: caller.membership.id,
    })
    .returning({ id: project.id });
  const projectId = created.id;
  await createProjectChannels(tx, caller, { id: projectId, companyId: row.companyId });
  // The winner and the deal's owner run it, as whoever starts a project manages it.
  await put(projectId, caller.membership.id, "manager");
  if (ownerWorks) {
    await put(projectId, row.ownerId, "manager");
  }
  const others = [...new Set(choice.memberIds ?? [])];
  if (others.length > 0) {
    const found = await tx
      .select({ id: membership.id, client: membership.client })
      .from(membership)
      .where(and(activeMember, inArray(membership.id, others)));
    if (found.length !== others.length || found.some((one) => one.client)) {
      // Thrown after the project was inserted: the transaction takes it back with everything else.
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Only members who are not clients go on a project. Clients see it through their company.",
      });
    }
    for (const id of others) {
      await put(projectId, id, "contributor");
    }
  }
  return projectId;
}

/** One of the workspace's current sources, or BAD_REQUEST. */
export async function sourceFor(tx: Transaction, sourceId: string) {
  const [found] = await tx
    .select({ id: salesSource.id, companyId: salesSource.companyId, kind: salesSource.kind })
    .from(salesSource)
    .where(and(eq(salesSource.id, sourceId), isNull(salesSource.archivedAt)));
  if (!found) {
    throw new ORPCError("BAD_REQUEST", { message: "No such source in this workspace." });
  }
  return found;
}

/** The workspace's won or lost stage. Every workspace has one of each (migration 0025). */
export async function endStage(tx: Transaction, kind: Exclude<StageKind, "open">) {
  const [row] = await tx
    .select({ id: pipelineStage.id })
    .from(pipelineStage)
    .where(eq(pipelineStage.kind, kind));
  if (!row) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: `This workspace has no ${kind} stage.`,
    });
  }
  return row.id;
}

/** An open, current stage of this workspace, or the first one when `stageId` is not given. */
export async function openStage(tx: Transaction, stageId?: string) {
  const [row] = await tx
    .select({ id: pipelineStage.id })
    .from(pipelineStage)
    .where(
      and(
        eq(pipelineStage.kind, "open"),
        isNull(pipelineStage.archivedAt),
        stageId ? eq(pipelineStage.id, stageId) : undefined,
      ),
    )
    .orderBy(asc(pipelineStage.position))
    .limit(1);
  if (!row) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Choose one of the board's open stages. Won and lost are reached by winning and losing.",
    });
  }
  return row.id;
}

async function announceDeal(context: ApiContext & Caller, dealId: string) {
  await announce(context, { type: "deal.changed", workspaceId: context.workspaceId, dealId });
}

// ---------------------------------------------------------------------------------------------
// Procedures

export const dealProcedures = {
  /** The Pipeline: every deal the caller may see, by stage. */
  list: teamProcedure
    .route({ method: "GET", path: "/deals", summary: "List deals (the Pipeline)" })
    .output(z.array(Deal))
    .handler(({ context }) => {
      requirePermission(context, "deal.view.own");
      return context.inWorkspace((tx) => loadDeals(tx, context));
    }),

  /** One deal, with what the caller may do to it and its company's projects. */
  get: teamProcedure
    .route({ method: "GET", path: "/deals/{id}", summary: "A deal" })
    .input(z.object({ id: z.uuid() }))
    .output(DealPage)
    .handler(({ input, context }) =>
      context.inWorkspace(async (tx) => {
        const row = await dealForWork(tx, context, input.id, false);
        const canChange =
          can(context, "deal.manage.all") ||
          (can(context, "deal.manage.own") && row.ownerId === context.membership.id);
        const canStartProject = can(context, "project.create") && can(context, "project.view.all");
        const companyProjects = canStartProject
          ? await tx
              .select({ id: project.id, name: project.name, status: project.status })
              .from(project)
              .where(eq(project.companyId, row.companyId))
              .orderBy(asc(sql`lower(${project.name})`))
          : [];
        const stageHistory = await tx
          .select({
            at: dealStageLog.at,
            id: pipelineStage.id,
            name: pipelineStage.name,
            kind: pipelineStage.kind,
            probability: pipelineStage.probability,
            staleDays: pipelineStage.staleDays,
          })
          .from(dealStageLog)
          .innerJoin(pipelineStage, eq(pipelineStage.id, dealStageLog.stageId))
          .where(eq(dealStageLog.dealId, input.id))
          .orderBy(asc(dealStageLog.at));
        return {
          ...(await oneDeal(tx, context, input.id)),
          stageHistory: stageHistory.map(({ at, ...stage }) => ({ stage, at })),
          canChange,
          canWin: canChange && can(context, "deal.win"),
          canLose: canChange && can(context, "deal.lose"),
          canReassign: can(context, "deal.reassign"),
          canStartProject,
          companyProjects,
          contacts: can(context, "contact.view.all") ? await loadContacts(tx, row.companyId) : [],
        };
      }),
    ),

  /**
   * Adds a deal for a company: an existing one by `companyId`, or a new one by `companyName`
   * (company.manage.all). With deal.reassign it may go to anyone; otherwise it is the caller's.
   */
  create: teamProcedure
    .route({ method: "POST", path: "/deals", summary: "Add a deal" })
    .input(
      z
        .object({
          title: Name,
          companyId: z.uuid().optional(),
          companyName: Name.optional(),
          valueMinor: ValueMinor.default(0),
          currency: Currency.default("USD"),
          ownerId: z.uuid().optional(),
          /** An open stage; the board's first when not given. */
          stageId: z.uuid().optional(),
          /** Where it came from. An agency partner's source gives the company when none is. */
          sourceId: z.uuid().optional(),
          expectedCloseOn: Day.nullable().optional(),
          description: Description.optional(),
          /** What happens next, and when. */
          nextStep: NextStep.optional(),
          nextStepOn: Day.nullable().optional(),
        })
        .refine((value) => value.companyId === undefined || value.companyName === undefined, {
          message: "Give either companyId or companyName.",
        }),
    )
    .output(Deal)
    .handler(async ({ input, context }) => {
      requirePermission(context, "deal.manage.own");
      let newCompanyId: string | undefined;
      const created = await context.inWorkspace(async (tx) => {
        const ownerId = input.ownerId ?? context.membership.id;
        await checkOwner(tx, context, ownerId);
        const source = input.sourceId ? await sourceFor(tx, input.sourceId) : null;
        let companyId: string;
        if (input.companyName === undefined && input.companyId === undefined) {
          if (!source?.companyId) {
            throw new ORPCError("BAD_REQUEST", {
              message: "Give either companyId or companyName, or an agency partner's source.",
            });
          }
          companyId = source.companyId;
        } else if (input.companyName !== undefined) {
          requirePermission(context, "company.manage.all");
          const [row] = await tx
            .insert(company)
            .values({
              workspaceId: context.workspaceId,
              name: input.companyName,
              createdById: context.membership.id,
            })
            .returning({ id: company.id });
          companyId = newCompanyId = row.id;
        } else {
          const [found] = input.companyId
            ? await tx
                .select({ id: company.id })
                .from(company)
                .where(eq(company.id, input.companyId))
            : [];
          if (!found) {
            throw new ORPCError("BAD_REQUEST", { message: "No such company in this workspace." });
          }
          companyId = found.id;
        }
        const [row] = await tx
          .insert(deal)
          .values({
            workspaceId: context.workspaceId,
            companyId,
            title: input.title,
            valueMinor: input.valueMinor,
            currency: input.currency,
            ownerId,
            stageId: await openStage(tx, input.stageId),
            outcome: "open",
            sourceId: source?.id ?? null,
            expectedCloseOn: input.expectedCloseOn ?? null,
            description: input.description ?? "",
            nextStep: input.nextStep ?? null,
            nextStepOn: input.nextStepOn ?? null,
            createdById: context.membership.id,
          })
          .returning({ id: deal.id });
        return oneDeal(tx, context, row.id);
      });
      if (newCompanyId) {
        await announce(context, {
          type: "company.changed",
          workspaceId: context.workspaceId,
          companyId: newCompanyId,
        });
      }
      await announceDeal(context, created.id);
      return created;
    }),

  /**
   * Changes a deal's title, value, owner, expected close date, description or next step. A blank
   * or null `nextStep` clears it; `nextStepOn` is its day, null for none.
   */
  update: teamProcedure
    .route({ method: "POST", path: "/deals/{id}", summary: "Change a deal" })
    .input(
      z.object({
        id: z.uuid(),
        title: Name.optional(),
        valueMinor: ValueMinor.optional(),
        currency: Currency.optional(),
        ownerId: z.uuid().optional(),
        sourceId: z.uuid().nullable().optional(),
        /** Who referred it (deal.reassign, as it decides who is paid). */
        referrerId: z.uuid().nullable().optional(),
        expectedCloseOn: Day.nullable().optional(),
        description: Description.optional(),
        nextStep: NextStep.optional(),
        nextStepOn: Day.nullable().optional(),
      }),
    )
    .output(Deal)
    .handler(async ({ input, context }) => {
      const { id, ...changes } = input;
      // A cleared next step takes its day with it.
      if (changes.nextStep === null && changes.nextStepOn === undefined) {
        changes.nextStepOn = null;
      }
      const changed = await context.inWorkspace(async (tx) => {
        const row = await dealForWork(tx, context, id);
        if (changes.sourceId) {
          await sourceFor(tx, changes.sourceId);
        }
        if (changes.referrerId !== undefined && changes.referrerId !== row.referrerId) {
          requirePermission(
            context,
            "deal.reassign",
            "You need deal.reassign to say who referred a deal: it decides who is paid.",
          );
          if (changes.referrerId) {
            const [who] = await tx
              .select({ client: membership.client })
              .from(membership)
              .where(and(activeMember, eq(membership.id, changes.referrerId)));
            if (!who || who.client) {
              throw new ORPCError("BAD_REQUEST", {
                message: "A referrer is a member of this workspace who is not a client.",
              });
            }
          }
        }
        if (changes.ownerId !== undefined && changes.ownerId !== row.ownerId) {
          await checkOwner(tx, context, changes.ownerId);
        }
        await tx
          .update(deal)
          .set({ ...changes, updatedAt: new Date() })
          .where(eq(deal.id, id));
        return oneDeal(tx, context, id);
      });
      await announceDeal(context, id);
      return changed;
    }),

  /** Moves a deal to an open stage on the board. A lost deal moved back is open again. */
  move: teamProcedure
    .route({ method: "POST", path: "/deals/{id}/stage", summary: "Move a deal to a stage" })
    .input(z.object({ id: z.uuid(), stageId: z.uuid() }))
    .output(Deal)
    .handler(async ({ input, context }) => {
      const moved = await context.inWorkspace(async (tx) => {
        const row = await dealForWork(tx, context, input.id);
        refuseIfStarted(row);
        await tx
          .update(deal)
          .set({
            stageId: await openStage(tx, input.stageId),
            outcome: "open",
            closedAt: null,
            closedReason: null,
            lostReasonId: null,
          })
          .where(eq(deal.id, input.id));
        return oneDeal(tx, context, input.id);
      });
      await announceDeal(context, input.id);
      return moved;
    }),

  /**
   * Wins a deal, with an optional reason. `project` starts its project for the deal's company
   * (`create`) or links one of the company's projects (`link`), in the same transaction: the deal
   * is won with its project or not at all. Needs deal.win, and project.create for the project. Calling it
   * again on a won deal with no project starts or links one.
   */
  win: teamProcedure
    .route({ method: "POST", path: "/deals/{id}/win", summary: "Win a deal" })
    .input(z.object({ id: z.uuid(), reason: Reason.optional(), project: ProjectChoice.optional() }))
    .output(Deal)
    .handler(async ({ input, context }) => {
      requirePermission(context, "deal.win");
      const won = await context.inWorkspace(async (tx) => {
        const row = await dealForWork(tx, context, input.id);
        if (row.outcome === "won" && row.projectId && input.project) {
          throw new ORPCError("CONFLICT", { message: "This deal already has its project." });
        }
        const projectId = input.project
          ? await projectForWonDeal(tx, context, row, input.project)
          : row.projectId;
        await tx
          .update(deal)
          .set({
            stageId: await endStage(tx, "won"),
            outcome: "won",
            closedAt: row.outcome === "won" ? row.closedAt : new Date(),
            closedReason: input.reason ?? (row.outcome === "won" ? row.closedReason : null),
            lostReasonId: null,
            projectId,
          })
          .where(eq(deal.id, input.id));
        return oneDeal(tx, context, input.id);
      });
      if (input.project && won.project) {
        await announce(context, {
          type: "project.changed",
          workspaceId: context.workspaceId,
          projectId: won.project.id,
        });
      }
      await announceDeal(context, input.id);
      return won;
    }),

  /**
   * Loses a deal, saying why: one of the workspace's lost reasons (`lostReasonId`), words
   * (`reason`), or both. The words default to the reason's name.
   */
  lose: teamProcedure
    .route({ method: "POST", path: "/deals/{id}/lose", summary: "Lose a deal" })
    .input(
      z
        .object({ id: z.uuid(), reason: Reason.optional(), lostReasonId: z.uuid().optional() })
        .refine((value) => value.reason !== undefined || value.lostReasonId !== undefined, {
          message: "Say why: give a lost reason or some words.",
        }),
    )
    .output(Deal)
    .handler(async ({ input, context }) => {
      requirePermission(context, "deal.lose");
      const lost = await context.inWorkspace(async (tx) => {
        const row = await dealForWork(tx, context, input.id);
        refuseIfStarted(row);
        let reasonName: string | undefined;
        if (input.lostReasonId) {
          const [found] = await tx
            .select({ name: lostReason.name })
            .from(lostReason)
            .where(and(eq(lostReason.id, input.lostReasonId), isNull(lostReason.archivedAt)));
          if (!found) {
            throw new ORPCError("BAD_REQUEST", { message: "No such lost reason." });
          }
          reasonName = found.name;
        }
        await tx
          .update(deal)
          .set({
            stageId: await endStage(tx, "lost"),
            outcome: "lost",
            closedAt: new Date(),
            closedReason: input.reason ?? reasonName ?? null,
            lostReasonId: input.lostReasonId ?? null,
          })
          .where(eq(deal.id, input.id));
        return oneDeal(tx, context, input.id);
      });
      await announceDeal(context, input.id);
      return lost;
    }),
};

// ---------------------------------------------------------------------------------------------
// The board's stages and the lost reasons (pipeline.configure)

const StageName = z.string().trim().min(1).max(60);
const Probability = z.number().int().min(0).max(100);
/** Days an open deal may go untouched in a stage before it is going stale. */
const StaleDays = z.number().int().min(1).max(365);

/** The board's stages in order, won and lost last, and the lost reasons. */
async function pipelineOf(tx: Transaction) {
  const stages = await tx
    .select({
      id: pipelineStage.id,
      name: pipelineStage.name,
      kind: pipelineStage.kind,
      probability: pipelineStage.probability,
      staleDays: pipelineStage.staleDays,
      position: pipelineStage.position,
      // Qualified by hand: with no join Drizzle writes bare column names, which inside the
      // subquery would both be read as the deal's.
      dealCount: sql<number>`(select count(*)::int from ${deal} d where d.stage_id = ${pipelineStage}.id)`,
    })
    .from(pipelineStage)
    .where(isNull(pipelineStage.archivedAt))
    .orderBy(
      sql`case ${pipelineStage.kind} when 'open' then 0 when 'won' then 1 else 2 end`,
      asc(pipelineStage.position),
    );
  const reasons = await tx
    .select({ id: lostReason.id, name: lostReason.name })
    .from(lostReason)
    .where(isNull(lostReason.archivedAt))
    .orderBy(asc(lostReason.position), asc(lostReason.createdAt));
  return { stages, lostReasons: reasons };
}

const Pipeline = z.object({
  stages: z.array(Stage),
  lostReasons: z.array(ReasonRef),
  /** May edit the stages and lost reasons (pipeline.configure). */
  canConfigure: z.boolean(),
});

/** Work done once pipeline.configure is checked: it sees every deal, to move them off a stage. */
const configuring = <T>(context: ApiContext & Caller, fn: (tx: Transaction) => Promise<T>) => {
  requirePermission(context, "pipeline.configure");
  return context.database.withWorkspace(context.workspaceId, fn, {
    membershipId: context.membership.id,
  });
};

async function announcePipeline(context: ApiContext & Caller) {
  await announce(context, {
    type: "sales.changed",
    workspaceId: context.workspaceId,
    what: "pipeline",
  });
}

export const pipelineProcedures = {
  /** The board's stages, open ones in order then won and lost, and the lost reasons. */
  get: teamProcedure
    .route({ method: "GET", path: "/pipeline", summary: "The board's stages and lost reasons" })
    .output(Pipeline)
    .handler(async ({ context }) => {
      requirePermission(context, "deal.view.own");
      const found = await context.inWorkspace(pipelineOf);
      return { ...found, canConfigure: can(context, "pipeline.configure") };
    }),

  /**
   * Sets the open stages, in order: each kept one by `id`, a new one without, each with its win
   * probability and the days a deal may go untouched there (`staleDays`). An open stage left
   * out is archived; its deals move to `moveDealsTo[its id]`, one of the stages kept, or the call
   * is refused. Won and lost stay, and may be renamed. Needs pipeline.configure.
   */
  saveStages: teamProcedure
    .route({ method: "POST", path: "/pipeline/stages", summary: "Edit the board's stages" })
    .input(
      z.object({
        open: z
          .array(
            z.object({
              id: z.uuid().optional(),
              name: StageName,
              probability: Probability,
              /** Kept as it is when left out; 14 for a new stage. */
              staleDays: StaleDays.optional(),
            }),
          )
          .min(1, "Keep at least one open stage.")
          .max(20),
        wonName: StageName.optional(),
        lostName: StageName.optional(),
        moveDealsTo: z.record(z.uuid(), z.uuid()).default({}),
      }),
    )
    .output(Pipeline)
    .handler(async ({ input, context }) => {
      const saved = await configuring(context, async (tx) => {
        const current = await tx
          .select({ id: pipelineStage.id, kind: pipelineStage.kind })
          .from(pipelineStage)
          .where(isNull(pipelineStage.archivedAt));
        const openIds = new Set(current.filter((one) => one.kind === "open").map((one) => one.id));
        const kept = input.open.flatMap((one) => (one.id ? [one.id] : []));
        if (kept.some((id) => !openIds.has(id)) || new Set(kept).size !== kept.length) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Each kept stage is one of the board's open stages, listed once.",
          });
        }
        const names = input.open.map((one) => one.name.toLowerCase());
        if (new Set(names).size !== names.length) {
          throw new ORPCError("BAD_REQUEST", { message: "Give each stage its own name." });
        }
        const dropped = [...openIds].filter((id) => !kept.includes(id));
        for (const id of dropped) {
          const target = input.moveDealsTo[id];
          const [held] = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(deal)
            .where(eq(deal.stageId, id));
          if (held.n > 0) {
            if (!target || !kept.includes(target)) {
              throw new ORPCError("CONFLICT", {
                message: "A stage you removed still has deals: say which kept stage they move to.",
                data: { stageId: id, deals: held.n },
              });
            }
            await tx.update(deal).set({ stageId: target }).where(eq(deal.stageId, id));
          }
        }
        if (dropped.length > 0) {
          await tx
            .update(pipelineStage)
            .set({ archivedAt: new Date() })
            .where(inArray(pipelineStage.id, dropped));
        }
        for (const [position, one] of input.open.entries()) {
          if (one.id) {
            await tx
              .update(pipelineStage)
              .set({
                name: one.name,
                probability: one.probability,
                position,
                staleDays: one.staleDays ?? sql`${pipelineStage.staleDays}`,
              })
              .where(eq(pipelineStage.id, one.id));
          } else {
            await tx.insert(pipelineStage).values({
              workspaceId: context.workspaceId,
              name: one.name,
              probability: one.probability,
              staleDays: one.staleDays,
              position,
              kind: "open",
            });
          }
        }
        const end = input.open.length;
        for (const [kind, name, offset] of [
          ["won", input.wonName, 0],
          ["lost", input.lostName, 1],
        ] as const) {
          await tx
            .update(pipelineStage)
            .set({ position: end + offset, name: name ?? sql`${pipelineStage.name}` })
            .where(eq(pipelineStage.kind, kind));
        }
        return pipelineOf(tx);
      });
      await announcePipeline(context);
      return { ...saved, canConfigure: true };
    }),

  /**
   * Sets the lost reasons, in order: each kept one by `id`, a new one without. One left out is
   * archived; deals lost for it keep it. Needs pipeline.configure.
   */
  saveLostReasons: teamProcedure
    .route({ method: "POST", path: "/pipeline/lost-reasons", summary: "Edit the lost reasons" })
    .input(
      z.object({
        reasons: z
          .array(z.object({ id: z.uuid().optional(), name: z.string().trim().min(1).max(80) }))
          .max(40),
      }),
    )
    .output(Pipeline)
    .handler(async ({ input, context }) => {
      const saved = await configuring(context, async (tx) => {
        const kept = input.reasons.flatMap((one) => (one.id ? [one.id] : []));
        await tx
          .update(lostReason)
          .set({ archivedAt: new Date() })
          .where(
            and(
              isNull(lostReason.archivedAt),
              kept.length > 0 ? notInArray(lostReason.id, kept) : undefined,
            ),
          );
        for (const [position, one] of input.reasons.entries()) {
          if (one.id) {
            const changed = await tx
              .update(lostReason)
              .set({ name: one.name, position, archivedAt: null })
              .where(eq(lostReason.id, one.id))
              .returning({ id: lostReason.id });
            if (changed.length === 0) {
              throw new ORPCError("BAD_REQUEST", { message: "No such lost reason." });
            }
          } else {
            await tx
              .insert(lostReason)
              .values({ workspaceId: context.workspaceId, name: one.name, position });
          }
        }
        return pipelineOf(tx);
      });
      await announcePipeline(context);
      return { ...saved, canConfigure: true };
    }),
};

// ---------------------------------------------------------------------------------------------
// Sources (pipeline.configure)

const Source = SourceRef.extend({ company: CompanyRef.nullable() });

async function sourcesOf(tx: Transaction) {
  const rows = await tx
    .select({
      id: salesSource.id,
      name: salesSource.name,
      kind: salesSource.kind,
      companyId: company.id,
      companyName: company.name,
    })
    .from(salesSource)
    .leftJoin(company, eq(company.id, salesSource.companyId))
    .where(isNull(salesSource.archivedAt))
    .orderBy(asc(salesSource.position), asc(salesSource.createdAt));
  return rows.map(({ companyId, companyName, ...row }) => ({
    ...row,
    company: companyId && companyName ? { id: companyId, name: companyName } : null,
  }));
}

const Sources = z.object({ sources: z.array(Source), canConfigure: z.boolean() });

export const sourceProcedures = {
  /** The workspace's sources, in order. */
  list: teamProcedure
    .route({ method: "GET", path: "/sources", summary: "Where leads and deals come from" })
    .output(Sources)
    .handler(async ({ context }) => {
      requireAny(context, ["deal.view.own", "lead.view.own"]);
      return {
        sources: await context.inWorkspace(sourcesOf),
        canConfigure: can(context, "pipeline.configure"),
      };
    }),

  /**
   * Sets the sources, in order: each kept one by `id`, a new one without. An agency partner names
   * its agency's company. One left out is archived; deals and leads keep it. Needs
   * pipeline.configure.
   */
  save: teamProcedure
    .route({ method: "POST", path: "/sources", summary: "Edit the sources" })
    .input(
      z.object({
        sources: z
          .array(
            z.object({
              id: z.uuid().optional(),
              name: z.string().trim().min(1).max(80),
              kind: SourceRef.shape.kind,
              companyId: z.uuid().nullable().optional(),
            }),
          )
          .max(60),
      }),
    )
    .output(Sources)
    .handler(async ({ input, context }) => {
      const saved = await configuring(context, async (tx) => {
        const kept = input.sources.flatMap((one) => (one.id ? [one.id] : []));
        await tx
          .update(salesSource)
          .set({ archivedAt: new Date() })
          .where(
            and(
              isNull(salesSource.archivedAt),
              kept.length > 0 ? notInArray(salesSource.id, kept) : undefined,
            ),
          );
        for (const [position, one] of input.sources.entries()) {
          const companyId = one.kind === "partner" ? (one.companyId ?? null) : null;
          if (companyId) {
            const [found] = await tx
              .select({ id: company.id })
              .from(company)
              .where(eq(company.id, companyId));
            if (!found) {
              throw new ORPCError("BAD_REQUEST", { message: "No such company in this workspace." });
            }
          }
          const values = { name: one.name, kind: one.kind, companyId, position };
          if (one.id) {
            const changed = await tx
              .update(salesSource)
              .set({ ...values, archivedAt: null })
              .where(eq(salesSource.id, one.id))
              .returning({ id: salesSource.id });
            if (changed.length === 0) {
              throw new ORPCError("BAD_REQUEST", { message: "No such source." });
            }
          } else {
            await tx.insert(salesSource).values({ workspaceId: context.workspaceId, ...values });
          }
        }
        return sourcesOf(tx);
      });
      await announcePipeline(context);
      return { sources: saved, canConfigure: true };
    }),
};
