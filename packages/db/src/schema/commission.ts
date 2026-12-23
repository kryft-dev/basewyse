// Pay rules and commission (CONTEXT.md: Pay rule, Commission), docs/adr/0017-sales-and-outreach.md.
import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { membership } from "./auth.ts";
import { createdAt, id, workspaceId } from "./columns.ts";
import { deal } from "./deal.ts";
import { currentMembershipId, forStaff, inWorkspace, notForClients, scopeOf } from "./rls.ts";

/**
 * One tier of a pay rule: deals worth up to `upToMinor` in base (null: any value) earn
 * `basisPoints` (hundredths of a percent) of the net receipts paid against them.
 */
export interface CommissionTier {
  upToMinor: number | null;
  basisPoints: number;
}

/**
 * How a member is paid commission from a day on (CONTEXT.md, Pay rule): a percentage of the net
 * receipts on the deals they own, by the deal's value; the attribution window their own outreach
 * must fall in; and their share as a deal's referrer. A new rule ends the one before it.
 */
export const payRule = pgTable(
  "pay_rule",
  {
    id: id(),
    workspaceId: workspaceId(),
    memberId: uuid("member_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    /** The last day it applies; null while it is the member's current rule. */
    endsOn: date("ends_on", { mode: "string" }),
    /** Ascending by `upToMinor`, the last one open-ended. */
    tiers: jsonb("tiers").$type<Array<CommissionTier>>().notNull(),
    /**
     * Days before a deal was won in which the member must have logged a touch with it or its lead
     * for it to count as theirs. Null: owning the deal is enough.
     */
    attributionDays: integer("attribution_days"),
    /** Their share of net receipts, in basis points, on deals they referred. */
    referrerBasisPoints: integer("referrer_basis_points").default(0).notNull(),
    note: text("note").default("").notNull(),
    createdById: uuid("created_by_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("pay_rule_workspace_id_key").on(t.workspaceId, t.id),
    index("pay_rule_member_idx").on(t.workspaceId, t.memberId, t.startsOn),
    check("pay_rule_dates_check", sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`),
    check(
      "pay_rule_attribution_check",
      sql`${t.attributionDays} is null or ${t.attributionDays} between 1 and 3650`,
    ),
    check("pay_rule_referrer_check", sql`${t.referrerBasisPoints} between 0 and 10000`),
    foreignKey({
      name: "pay_rule_member_fk",
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "pay_rule_created_by_fk",
      columns: [t.workspaceId, t.createdById],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("pay_rule_in_workspace", t.workspaceId),
    notForClients("pay_rule_client"),
    // Everyone's with commission.view.all; their own with commission.view.own.
    forStaff(
      "pay_rule_staff",
      sql`${scopeOf("commission")} = 'all' or (${scopeOf("commission")} = 'own' and ${t.memberId} = ${currentMembershipId})`,
    ),
  ],
);

/** An owner's decision about a missing touch, with corrections recorded as new decisions. */
export const commissionAttributionDecision = pgTable(
  "commission_attribution_decision",
  {
    id: id(),
    workspaceId: workspaceId(),
    dealId: uuid("deal_id").notNull(),
    memberId: uuid("member_id").notNull(),
    ownerId: uuid("owner_id").notNull(),
    revision: integer("revision").notNull(),
    action: text("action", { enum: ["grant", "revoke"] }).notNull(),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("commission_attribution_revision_key").on(
      t.workspaceId,
      t.dealId,
      t.memberId,
      t.revision,
    ),
    check("commission_attribution_revision_check", sql`${t.revision} > 0`),
    check("commission_attribution_action_check", sql`${t.action} in ('grant', 'revoke')`),
    check("commission_attribution_reason_check", sql`length(btrim(${t.reason})) between 1 and 500`),
    foreignKey({
      name: "commission_attribution_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deal.workspaceId, deal.id],
    }),
    foreignKey({
      name: "commission_attribution_member_fk",
      columns: [t.workspaceId, t.memberId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    foreignKey({
      name: "commission_attribution_owner_fk",
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [membership.workspaceId, membership.id],
    }),
    inWorkspace("commission_attribution_in_workspace", t.workspaceId),
    notForClients("commission_attribution_client"),
    forStaff(
      "commission_attribution_staff",
      sql`${scopeOf("commission")} = 'all' or (${scopeOf("commission")} = 'own' and ${t.memberId} = ${currentMembershipId})`,
      sql`${t.ownerId} = ${currentMembershipId} and exists (
        select 1 from ${membership} m
        where m.workspace_id = ${t.workspaceId} and m.id = ${t.ownerId}
          and m.owner and m.removed_at is null
      )`,
    ),
  ],
);
