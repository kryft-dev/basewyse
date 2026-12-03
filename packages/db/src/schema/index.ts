// Tables land here as the domain is built. See CONTEXT.md for the words they use.
// Every workspace table carries workspace_id and a row-level security policy for the app role (see rls.ts).
import { account, invitation, membership, user, workspace } from "./auth.ts";
import { task, taskStatus } from "./task.ts";

export * from "./auth.ts";
export * from "./rls.ts";
export * from "./task.ts";

export const schema = { user, account, workspace, membership, invitation, task, taskStatus };
