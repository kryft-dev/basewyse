// Where the paid features in ee/ plug into the core (ADR 0004). The AGPL core never imports from
// ee/: an ee/ module calls `extendAccess` at start-up with what it adds, and the core calls those
// hooks when they are there and says the feature is in the paid edition when they are not. Deleting
// ee/ leaves a core that works, with presets only.
//
// The access features that belong to ee/ (docs/adr/0014-roles-and-permissions.md):
// - creating brand-new roles, and deleting them (`createRole`, `deleteRole`);
// - approval thresholds: how many approvers an amount needs (`approvalsNeeded`);
// - time-limited access: a role that ends on a date, for contractors and auditors (`roleExpiresAt`);
// - per-agent tokens: an AI agent acting for a member with a subset of their permissions.
// Only the first is called by the core so far; the others are named here so the modules that
// need them (expenses, the audit log, the agent API) find the seam waiting.
import type { Transaction } from "@basewyse/db";
import type { Permission } from "@basewyse/db/permissions";
import { ORPCError } from "@orpc/server";

export interface NewRole {
  workspaceId: string;
  name: string;
  description: string;
  client: boolean;
  permissions: Array<Permission>;
}

export interface AccessExtension {
  /** Makes a role that is not a preset, in the caller's transaction. Returns its id. */
  createRole?: (tx: Transaction, role: NewRole) => Promise<string>;
  /** Deletes a role that is not a preset. Its holders lose it. */
  deleteRole?: (tx: Transaction, roleId: string) => Promise<void>;
  /** How many different approvers an amount needs. The core's answer is one. */
  approvalsNeeded?: (
    tx: Transaction,
    what: { kind: string; amountMinor: number },
  ) => Promise<number>;
  /** When a member's hold on a role ends, or null for never. The core's answer is never. */
  roleExpiresAt?: (tx: Transaction, membershipId: string, roleId: string) => Promise<Date | null>;
}

let extension: AccessExtension = {};

/** Called once by ee/ at start-up, after its licence check, with the hooks it provides. */
export function extendAccess(added: AccessExtension) {
  extension = { ...extension, ...added };
}

/** The hooks ee/ provided, if any. */
export const accessExtension = (): Readonly<AccessExtension> => extension;

/** The error for a paid feature that this instance does not have. */
export function paidFeature(what: string) {
  return new ORPCError("PAYMENT_REQUIRED", {
    status: 402,
    message: `${what} is part of Basewyse's paid edition. The presets' permissions can be changed instead.`,
  });
}
