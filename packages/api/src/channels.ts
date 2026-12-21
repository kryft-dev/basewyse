// Shared channel visibility and setup. Kept apart from the chat procedures so work.ts and
// pipeline.ts can use them without importing chat.ts.
import type { Transaction } from "@basewyse/db";
import { channel, channelMember, project, projectMember } from "@basewyse/db/schema";
import type { ChannelKind } from "@basewyse/db/schema";
import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { can } from "./procedures.ts";
import type { Caller as WorkspaceCaller } from "./work.ts";

/** Who is acting, as these need it. */
interface Caller {
  workspaceId: string;
  membership: { id: string };
}

/** A project's channels: internal always, and the client channel when it is for a company. */
export async function createProjectChannels(
  tx: Transaction,
  caller: Caller,
  projectRow: { id: string; companyId: string | null },
) {
  const kinds: Array<ChannelKind> = projectRow.companyId ? ["project", "client"] : ["project"];
  await tx
    .insert(channel)
    .values(
      kinds.map((kind) => ({
        workspaceId: caller.workspaceId,
        kind,
        name: kind === "client" ? "client" : "internal",
        projectId: projectRow.id,
      })),
    )
    .onConflictDoNothing();
}

/** A new workspace's first channel, with its owner in it. */
export async function createGeneralChannel(tx: Transaction, caller: Caller) {
  const [row] = await tx
    .insert(channel)
    .values({
      workspaceId: caller.workspaceId,
      kind: "general",
      name: "general",
    })
    .returning({ id: channel.id });
  await tx.insert(channelMember).values({
    workspaceId: caller.workspaceId,
    channelId: row.id,
    membershipId: caller.membership.id,
  });
  return row;
}

/**
 * The channels a client member reaches, as a condition on `channel`: the client channel of each of
 * their own company's projects (CONTEXT.md, Client channel and Portal; ADR 0003). Nothing else,
 * and nothing at all for a client with no company. Row-level security says the same underneath.
 */
export function clientReaches(caller: WorkspaceCaller): SQL {
  const companyId = caller.membership.companyId;
  // A client role without portal.channel reads no channel at all.
  if (!companyId || !can(caller, "portal.channel")) {
    return sql`false`;
  }
  return sql`(${channel.kind} = 'client' and exists (select 1 from ${project} where ${project.id} = ${channel.projectId} and ${project.companyId} = ${companyId}))`;
}

/** The channels the caller may read, as a condition on `channel`. */
export function readableBy(caller: WorkspaceCaller): SQL {
  if (caller.membership.client) {
    return clientReaches(caller);
  }
  const me = caller.membership.id;
  const general = sql`(${channel.kind} = 'general' and (not ${channel.isPrivate} or exists (select 1 from ${channelMember} where ${channelMember.channelId} = ${channel.id} and ${channelMember.membershipId} = ${me})))`;
  const ofProject = can(caller, "project.view.all")
    ? sql`${channel.kind} <> 'general'`
    : sql`(${channel.kind} <> 'general' and exists (select 1 from ${projectMember} where ${projectMember.projectId} = ${channel.projectId} and ${projectMember.membershipId} = ${me}))`;
  return sql`(${general} or ${ofProject})`;
}
