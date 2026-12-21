// Member attribution on existing ledger accounts. The posting accounts for expense claims keep
// their original member. Mapping a manual or imported account changes reporting only.
import type { Transaction } from "@basewyse/db";
import { visibilityOf } from "@basewyse/db/permissions";
import {
  auditEvent,
  journalEntry,
  journalLine,
  ledgerAccount,
  ledgerBalance,
  membership,
  user,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { settingsOf, today } from "./ledger.ts";
import { audit } from "./parties.ts";
import { monthOf } from "./periods.ts";
import { requirePermission, teamProcedure } from "./procedures.ts";
import type { Caller } from "./work.ts";
import { displayName } from "./work.ts";

const accountFilter = and(
  eq(ledgerAccount.kind, "liability"),
  eq(ledgerAccount.sensitive, false),
  isNull(ledgerAccount.companyId),
  sql`(starts_with(${ledgerAccount.code}, 'custom:') or starts_with(${ledgerAccount.code}, 'import:')
    or ${ledgerAccount.code} = 'due_to' or starts_with(${ledgerAccount.code}, 'due_to:'))`,
);

// An expense approval uses a stable code to find its member's account for every new claim.
const expenseAccount = /^due_to:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const mappingAction = "ledger.account.member_mapped";

const Liability = z.object({
  id: z.uuid(),
  path: z.string(),
  name: z.string(),
  memberId: z.uuid().nullable(),
  archived: z.boolean(),
  minor: z.number().int(),
  amounts: z.array(z.object({ currency: z.string(), minor: z.number().int() })),
  canMap: z.boolean(),
});

const Mapping = z.object({
  previousMemberId: z.uuid().nullable(),
  memberId: z.uuid().nullable(),
  reason: z.string(),
});

const MappingEvent = Mapping.extend({
  id: z.uuid(),
  changedAt: z.date(),
  changedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});

async function liabilityAccount(tx: Transaction, id: string, lock = false) {
  const query = tx
    .select({ id: ledgerAccount.id, code: ledgerAccount.code, memberId: ledgerAccount.memberId })
    .from(ledgerAccount)
    .where(and(accountFilter, eq(ledgerAccount.id, id)));
  const [row] = await (lock ? query.for("update") : query);
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such member liability account." });
  }
  return row;
}

export async function assertActiveTeamMember(tx: Transaction, id: string) {
  const [found] = await tx
    .select({ id: membership.id })
    .from(membership)
    .where(and(eq(membership.id, id), eq(membership.client, false), isNull(membership.removedAt)));
  if (!found) {
    throw new ORPCError("BAD_REQUEST", { message: "Choose an active team member." });
  }
}

export async function memberLiabilityMembers(tx: Transaction) {
  const rows = await tx
    .select({
      id: membership.id,
      name: user.name,
      email: user.email,
      removedAt: membership.removedAt,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(membership.client, false));
  return rows
    .map((row) => ({
      id: row.id,
      name: displayName(row.name, row.email),
      email: row.email,
      removed: row.removedAt !== null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** The same account balances for the mapping preview, People report, and Overview. */
export async function memberLiabilities(tx: Transaction, asOf: string) {
  const month = monthOf(asOf);
  const rows = await tx.execute<{
    id: string;
    path: string;
    name: string;
    code: string;
    member_id: string | null;
    archived: boolean;
    currency: string | null;
    minor: string | null;
    base: string | null;
  }>(sql`
    with accounts as (
      select id, path, name, code, member_id, archived_at is not null as archived
      from ${ledgerAccount}
      where ${accountFilter}
    ), movements as (
      select b.account_id, b.currency, b.amount_minor, b.base_minor
      from ${ledgerBalance} b join accounts a on a.id = b.account_id
      where b.month < ${month}::date
      union all
      select l.account_id, l.currency, l.amount_minor, l.base_minor
      from ${journalLine} l
      join accounts a on a.id = l.account_id
      join ${journalEntry} e on e.id = l.entry_id
      where e.posted_on between ${month}::date and ${asOf}::date
    ), balances as (
      select account_id, currency, (-sum(amount_minor))::text as minor, (-sum(base_minor))::text as base
      from movements
      group by account_id, currency
    )
    select a.*, b.currency, b.minor, b.base
    from accounts a left join balances b on b.account_id = a.id
    order by a.path, a.id, b.currency`);

  const accounts = new Map<string, z.infer<typeof Liability>>();
  for (const row of rows) {
    const account = accounts.get(row.id) ?? {
      id: row.id,
      path: row.path,
      name: row.name,
      memberId: row.member_id,
      archived: row.archived,
      minor: 0,
      amounts: [],
      canMap: !expenseAccount.test(row.code),
    };
    account.minor += Number(row.base);
    const minor = Number(row.minor);
    if (row.currency && minor !== 0) {
      account.amounts.push({ currency: row.currency, minor });
    }
    accounts.set(row.id, account);
  }
  return [...accounts.values()];
}

export async function mappedMemberBalances(tx: Transaction, asOf: string) {
  const balances = new Map<string, number>();
  for (const account of await memberLiabilities(tx, asOf)) {
    if (account.memberId) {
      balances.set(account.memberId, (balances.get(account.memberId) ?? 0) + account.minor);
    }
  }
  return balances;
}

type Context = ApiContext & Caller;

/** Chart managers may see these accounts and their mapping audit events within the workspace. */
function asMappingManager<T>(
  context: Context,
  fn: (tx: Transaction) => Promise<T>,
  readHistory = false,
) {
  requirePermission(context, "ledger.accounts.manage");
  const seen = visibilityOf(context.access);
  return context.database.withWorkspace(context.workspaceId, fn, {
    membershipId: context.membership.id,
    visibility: {
      ...seen,
      ledger: "all",
      equity: "none",
      audit: readHistory ? "all" : seen.audit,
    },
  });
}

export async function auditMemberMapping(
  tx: Transaction,
  context: Context,
  id: string,
  change: z.infer<typeof Mapping>,
) {
  return audit(tx, context, mappingAction, { type: "ledger_account", id }, change);
}

export const memberLiabilityProcedures = {
  memberLiabilities: teamProcedure
    .route({
      method: "GET",
      path: "/ledger/accounts/member-liabilities",
      summary: "Preview member liability balances",
    })
    .output(
      z.object({
        asOf: z.string(),
        baseCurrency: z.string(),
        accounts: z.array(Liability),
        members: z.array(
          z.object({ id: z.uuid(), name: z.string(), email: z.email(), removed: z.boolean() }),
        ),
      }),
    )
    .handler(({ context }) =>
      asMappingManager(context, async (tx) => {
        const asOf = await today(tx);
        const { baseCurrency } = await settingsOf(tx, context);
        return {
          asOf,
          baseCurrency,
          accounts: await memberLiabilities(tx, asOf),
          members: await memberLiabilityMembers(tx),
        };
      }),
    ),

  mapMember: teamProcedure
    .route({
      method: "POST",
      path: "/ledger/accounts/{id}/member",
      summary: "Map a liability to a member",
    })
    .input(
      z.object({
        id: z.uuid(),
        memberId: z.uuid().nullable(),
        expectedMemberId: z.uuid().nullable(),
        reason: z.string().trim().min(1).max(500),
      }),
    )
    .output(z.object({ id: z.uuid(), memberId: z.uuid().nullable() }))
    .handler(({ input, context }) =>
      asMappingManager(context, async (tx) => {
        const account = await liabilityAccount(tx, input.id, true);
        if (expenseAccount.test(account.code)) {
          throw new ORPCError("BAD_REQUEST", {
            message: "Expense accounts stay with their original member.",
          });
        }
        const { id, memberId } = input;
        if (memberId === account.memberId) {
          return { id, memberId };
        }
        if (input.expectedMemberId !== account.memberId) {
          throw new ORPCError("CONFLICT", {
            message: "The mapping changed. Refresh it before making another change.",
          });
        }
        if (memberId) {
          await assertActiveTeamMember(tx, memberId);
        }
        await tx.update(ledgerAccount).set({ memberId }).where(eq(ledgerAccount.id, id));
        await auditMemberMapping(tx, context, id, {
          previousMemberId: account.memberId,
          memberId,
          reason: input.reason,
        });
        return { id, memberId };
      }),
    ),

  memberMappingHistory: teamProcedure
    .route({
      method: "GET",
      path: "/ledger/accounts/{id}/member/history",
      summary: "Member mapping history",
    })
    .input(z.object({ id: z.uuid() }))
    .output(z.array(MappingEvent))
    .handler(({ input, context }) =>
      asMappingManager(
        context,
        async (tx) => {
          await liabilityAccount(tx, input.id);
          const rows = await tx
            .select({
              id: auditEvent.id,
              changedAt: auditEvent.createdAt,
              memberId: auditEvent.membershipId,
              name: user.name,
              email: user.email,
              detail: auditEvent.detail,
            })
            .from(auditEvent)
            .leftJoin(membership, eq(membership.id, auditEvent.membershipId))
            .leftJoin(user, eq(user.id, membership.userId))
            .where(
              and(
                eq(auditEvent.subjectType, "ledger_account"),
                eq(auditEvent.subjectId, input.id),
                eq(auditEvent.action, mappingAction),
              ),
            )
            .orderBy(desc(auditEvent.createdAt), desc(auditEvent.id));
          return rows.map((row) => ({
            ...Mapping.parse(row.detail),
            id: row.id,
            changedAt: row.changedAt,
            changedBy:
              row.memberId && row.email
                ? { id: row.memberId, name: displayName(row.name ?? "", row.email) }
                : null,
          }));
        },
        true,
      ),
    ),
};
