// Making a workspace's and a project's channels. Kept apart from chat.ts, which needs work.ts,
// so that work.ts and pipeline.ts can make a project's channels without an import cycle.
import type { Transaction } from "@basewyse/db";
import { channel, channelMember } from "@basewyse/db/schema";
import type { ChannelKind } from "@basewyse/db/schema";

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
