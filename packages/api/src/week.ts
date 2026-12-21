// This week (docs/ux/README.md section 9): the Monday check-in's reading, in one call. What is
// urgent across the team, what waits on clients, how last week went, and the margin's figures.
// Each part is read only as far as the caller may see it: tasks on the projects they reach, money
// with reports.financial.view, deals with deal.view.own or all.
import { SIGNING_STATUSES } from "@basewyse/db/documents";
import {
  approval,
  company,
  document,
  membership,
  project,
  projectMember,
  task,
  taskAssignee,
  user,
} from "@basewyse/db/schema";
import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { loadApprovals } from "./approvals.ts";
import { waitingOnClientRequests } from "./client-requests.ts";
import { loadDocuments } from "./documents.ts";
import { settingsOf } from "./ledger.ts";
import { Amount } from "./money.ts";
import { loadDeals } from "./pipeline.ts";
import { can, teamProcedure } from "./procedures.ts";
import { asReport } from "./reports.ts";
import { CompanyRef, displayName, inboxOrder, loadTaskItems, TaskItem } from "./work.ts";
import type { Caller } from "./work.ts";

const Day = z.iso.date();

const WaitingItem = z.object({
  kind: z.enum(["approval", "document", "request"]),
  id: z.uuid(),
  title: z.string(),
  /** Who it waits on, by name: the client contact asked, or the company. */
  on: z.string(),
  since: z.date(),
  projectId: z.uuid().nullable(),
  dueOn: Day.nullable().optional(),
  canManage: z.boolean().optional(),
});

const Week = z.object({
  /** Today, by the database's clock, and the Monday this week starts on. */
  today: Day,
  weekStart: Day,
  /** Open urgent and high tasks across the team, out of the backlog: the most pressing first. */
  urgent: z.array(TaskItem),
  /** What clients owe the team: approvals, signatures, and assigned requests. */
  waitingOnClients: z.array(z.object({ company: CompanyRef, items: z.array(WaitingItem) })),
  lastWeek: z.object({
    from: Day,
    to: Day,
    /** Tasks closed as done between Monday and Sunday. */
    tasksClosed: z.number().int(),
    /** Tasks due last week that were not done by their due day. */
    slipped: z.number().int(),
    byPerson: z.array(z.object({ id: z.uuid(), name: z.string(), count: z.number().int() })),
    /** Deals won and lost last week, of those the caller sees; null without deal.view.own. */
    deals: z
      .object({
        won: z.array(
          z.object({
            id: z.uuid(),
            title: z.string(),
            company: z.string(),
            valueMinor: z.number().int(),
            currency: z.string(),
          }),
        ),
        lost: z.number().int(),
      })
      .nullable(),
  }),
  /**
   * Money in and out of the bank, cash and wallet accounts, in the base currency, week by week for
   * the last eight weeks (oldest first, this week last). Null without reports.financial.view.
   */
  money: z
    .object({
      currency: z.string(),
      weeks: z.array(
        z.object({ from: Day, inMinor: z.number().int(), outMinor: z.number().int() }),
      ),
    })
    .nullable(),
  /** Open deals' value weighted by their stage, per currency. Null without deal.view.own. */
  pipeline: z.object({ weighted: z.array(Amount), open: z.number().int() }).nullable(),
  /** Open tasks due each day of this week, Monday to Sunday, of those the caller sees. */
  dueThisWeek: z.array(z.object({ day: Day, count: z.number().int() })),
});

const isAssignee = (membershipId: string) =>
  sql`exists (select 1 from ${taskAssignee} where ${taskAssignee.taskId} = ${task.id} and ${taskAssignee.membershipId} = ${membershipId})`;

/** The tasks the caller sees across the team: every one with task or project view all, else
 * those on their projects, on them, or made by them. */
function teamTasks(caller: Caller): SQL | undefined {
  if (can(caller, "task.view.all") || can(caller, "project.view.all")) {
    return undefined;
  }
  return or(
    sql`${task.projectId} in (select ${projectMember.projectId} from ${projectMember} where ${projectMember.membershipId} = ${caller.membership.id})`,
    isAssignee(caller.membership.id),
    eq(task.createdById, caller.membership.id),
  );
}

const open = sql`${task.status} not in ('done', 'wont_do', 'backlog')`;

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export const weekProcedures = {
  /** The Monday check-in: This week's sections and margin, as far as the caller may see. */
  get: teamProcedure
    .route({ method: "GET", path: "/week", summary: "This week, as a briefing" })
    .output(Week)
    .handler(async ({ context }) => {
      const seen = teamTasks(context);
      const result = await context.inWorkspace(async (tx) => {
        const [clock] = await tx.execute<{ today: string; week: string }>(
          sql`select current_date::text as today, date_trunc('week', current_date)::date::text as week`,
        );
        const today = String(clock.today);
        const weekStart = String(clock.week);
        const lastFrom = addDays(weekStart, -7);
        const lastTo = addDays(weekStart, -1);

        const urgent = (
          await loadTaskItems(
            tx,
            and(open, inArray(task.priority, ["urgent", "high"]), seen),
            inboxOrder,
          )
        ).slice(0, 12);

        // Waiting on clients: previews a client contact is asked to approve, documents out to sign.
        const approvals = (
          await loadApprovals(
            tx,
            and(
              eq(approval.status, "pending"),
              sql`(select m.client from ${membership} m where m.id = ${approval.approverId})`,
              can(context, "production.view.all")
                ? undefined
                : eq(approval.requestedById, context.membership.id),
            ),
          )
        ).filter((one) => one.approver.client);
        const approvalCompanies =
          approvals.length === 0
            ? []
            : await tx
                .select({ projectId: project.id, id: company.id, name: company.name })
                .from(project)
                .innerJoin(company, eq(company.id, project.companyId))
                .where(
                  inArray(
                    project.id,
                    approvals.flatMap((one) => (one.project ? [one.project.id] : [])),
                  ),
                );
        const companyOfProject = new Map(approvalCompanies.map((row) => [row.projectId, row]));
        const documents =
          can(context, "document.view.all") ||
          can(context, "document.view.own") ||
          can(context, "document.view.project")
            ? (await loadDocuments(tx, inArray(document.status, SIGNING_STATUSES))).filter(
                (one) => one.company && one.signers.signed < one.signers.total,
              )
            : [];
        const groups = new Map<
          string,
          { company: { id: string; name: string }; items: Array<z.infer<typeof WaitingItem>> }
        >();
        const put = (who: { id: string; name: string }, item: z.infer<typeof WaitingItem>) => {
          const group = groups.get(who.id) ?? { company: who, items: [] };
          group.items.push(item);
          groups.set(who.id, group);
        };
        for (const one of approvals) {
          const who = one.project ? companyOfProject.get(one.project.id) : undefined;
          if (who) {
            put(
              { id: who.id, name: who.name },
              {
                kind: "approval",
                id: one.id,
                title: one.title,
                on: one.approver.name,
                since: one.createdAt,
                projectId: one.project?.id ?? null,
              },
            );
          }
        }
        for (const one of documents) {
          if (one.company) {
            put(one.company, {
              kind: "document",
              id: one.id,
              title: one.title,
              on: one.company.name,
              since: one.sentAt ?? one.updatedAt,
              projectId: one.project?.id ?? null,
            });
          }
        }
        for (const { company, item } of await waitingOnClientRequests(tx, context)) {
          put(company, item);
        }
        const waitingOnClients = [...groups.values()]
          .map((group) => ({
            ...group,
            items: group.items.toSorted((a, b) => a.since.getTime() - b.since.getTime()),
          }))
          .toSorted(
            (a, b) =>
              b.items.length - a.items.length ||
              (a.items[0]?.since.getTime() ?? 0) - (b.items[0]?.since.getTime() ?? 0),
          );

        // Last week: tasks closed, by whom, and what slipped.
        const closedLastWeek = and(
          eq(task.status, "done"),
          gte(task.completedAt, sql`${lastFrom}::date`),
          lt(task.completedAt, sql`${weekStart}::date`),
          seen,
        );
        const [{ closed }] = await tx
          .select({ closed: sql<number>`count(*)::int` })
          .from(task)
          .where(closedLastWeek);
        const people = await tx
          .select({
            id: membership.id,
            name: user.name,
            email: user.email,
            count: sql<number>`count(distinct ${task.id})::int`,
          })
          .from(task)
          .innerJoin(taskAssignee, eq(taskAssignee.taskId, task.id))
          .innerJoin(membership, eq(membership.id, taskAssignee.membershipId))
          .innerJoin(user, eq(user.id, membership.userId))
          .where(closedLastWeek)
          .groupBy(membership.id, user.name, user.email)
          .orderBy(desc(sql`count(distinct ${task.id})`))
          .limit(8);
        const [{ slipped }] = await tx
          .select({ slipped: sql<number>`count(*)::int` })
          .from(task)
          .where(
            and(
              gte(task.dueOn, lastFrom),
              lt(task.dueOn, weekStart),
              sql`${task.status} <> 'wont_do'`,
              sql`(${task.completedAt} is null or ${task.completedAt}::date > ${task.dueOn})`,
              seen,
            ),
          );

        const due = await tx
          .select({ day: sql<string>`${task.dueOn}::text`, count: sql<number>`count(*)::int` })
          .from(task)
          .where(
            and(
              sql`${task.status} not in ('done', 'wont_do')`,
              gte(task.dueOn, weekStart),
              lt(task.dueOn, addDays(weekStart, 7)),
              seen,
            ),
          )
          .groupBy(task.dueOn);
        const dueOn = new Map(due.map((row) => [row.day, row.count]));

        // Deals: what closed last week and the open pipeline, of those the caller sees.
        let deals: z.infer<typeof Week>["lastWeek"]["deals"] = null;
        let pipeline: z.infer<typeof Week>["pipeline"] = null;
        if (can(context, "deal.view.own") || can(context, "deal.view.all")) {
          const all = await loadDeals(tx, context);
          const from = Date.parse(`${lastFrom}T00:00:00Z`);
          const to = Date.parse(`${weekStart}T00:00:00Z`);
          const closedIn = (date: Date | null) =>
            date !== null && date.getTime() >= from && date.getTime() < to;
          deals = {
            won: all
              .filter((one) => one.outcome === "won" && closedIn(one.closedAt))
              .map((one) => ({
                id: one.id,
                title: one.title,
                company: one.company.name,
                valueMinor: one.valueMinor,
                currency: one.currency,
              })),
            lost: all.filter((one) => one.outcome === "lost" && closedIn(one.closedAt)).length,
          };
          const openDeals = all.filter((one) => one.outcome === "open");
          const weighted = new Map<string, number>();
          for (const one of openDeals) {
            weighted.set(
              one.currency,
              (weighted.get(one.currency) ?? 0) +
                Math.round((one.valueMinor * one.stage.probability) / 100),
            );
          }
          pipeline = {
            weighted: [...weighted]
              .flatMap(([currency, minor]) => (minor === 0 ? [] : [{ currency, minor }]))
              .toSorted((a, b) => b.minor - a.minor),
            open: openDeals.length,
          };
        }

        return {
          today,
          weekStart,
          urgent,
          waitingOnClients,
          lastWeek: {
            from: lastFrom,
            to: lastTo,
            tasksClosed: closed,
            slipped,
            byPerson: people.map((row) => ({
              id: row.id,
              name: displayName(row.name, row.email),
              count: row.count,
            })),
            deals,
          },
          pipeline,
          dueThisWeek: Array.from({ length: 7 }, (_one, index) => {
            const day = addDays(weekStart, index);
            return { day, count: dueOn.get(day) ?? 0 };
          }),
        };
      });

      const money = can(context, "reports.financial.view")
        ? await asReport(context, async (tx) => {
            const settings = await settingsOf(tx, context);
            const from = addDays(result.weekStart, -49);
            const rows = await tx.execute<{
              week: string;
              in_minor: string;
              out_minor: string;
            }>(sql`
              select date_trunc('week', posted_on)::date::text as week,
                coalesce(sum(case when net > 0 then net else 0 end), 0)::bigint as in_minor,
                coalesce(sum(case when net < 0 then -net else 0 end), 0)::bigint as out_minor
              from (
                select e.id, e.posted_on, sum(l.base_minor) as net
                from journal_line l
                join journal_entry e on e.id = l.entry_id
                join ledger_account a on a.id = l.account_id
                where a.cash and a.kind = 'asset' and e.posted_on >= ${from}::date
                  and e.posted_on <= ${result.today}::date
                group by e.id, e.posted_on
              ) moved
              group by 1`);
            const byWeek = new Map(
              [...rows].map((row) => [
                String(row.week),
                { inMinor: Number(row.in_minor), outMinor: Number(row.out_minor) },
              ]),
            );
            return {
              currency: settings.baseCurrency,
              weeks: Array.from({ length: 8 }, (_one, index) => {
                const start = addDays(result.weekStart, (index - 7) * 7);
                return { from: start, ...(byWeek.get(start) ?? { inMinor: 0, outMinor: 0 }) };
              }),
            };
          })
        : null;

      return { ...result, money };
    }),
};
