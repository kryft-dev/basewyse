import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

// The workspace roles from CONTEXT.md. Better Auth calls them organization roles.
export const ac = createAccessControl(defaultStatements);

export const roles = {
  owner: ac.newRole(ownerAc.statements),
  admin: ac.newRole(adminAc.statements),
  staff: ac.newRole(memberAc.statements),
  client: ac.newRole({}),
};

export type Role = keyof typeof roles;
