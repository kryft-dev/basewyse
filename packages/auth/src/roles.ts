import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";

// Better Auth's own organization roles, which only its endpoints read. Basewyse's roles and
// permissions are its own (docs/adr/0014-roles-and-permissions.md): the `membership.role` column
// holds `owner`, `member` or `client`, kept by a trigger in step with the owner and client flags,
// and every Better Auth endpoint that would change it is refused (`REFUSED` in index.ts).
export const ac = createAccessControl(defaultStatements);

export const roles = {
  owner: ac.newRole(ownerAc.statements),
  member: ac.newRole(memberAc.statements),
  client: ac.newRole({}),
};
