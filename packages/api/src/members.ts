// Members of a workspace (CONTEXT.md: Member, Role), and removing them.
//
// Removal is soft (ADR 0002, actors are memberships): the membership stays, marked `removed_at`,
// so every message, task, deal and journal entry the person made keeps pointing at them and shows
// their name. From that moment they reach nothing: `findMembership` leaves them out, so the API
// answers FORBIDDEN and the socket refuses them, and the hub closes the sockets they have open.
import {
  channelMember,
  invitation,
  membership,
  projectMember,
  task,
  taskAssignee,
} from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { workspaceProcedure } from "./procedures.ts";
import { announce, leadsOnly } from "./work.ts";

const isOwner = (role: string) => role.split(",").some((one) => one.trim() === "owner");

/**
 * Removes a member (owners and admins; only owners remove owners; nobody removes themselves, so
 * a workspace always keeps an owner). They come off every project, channel and open task, and
 * keep their name on everything they did.
 */
export const removeMember = workspaceProcedure
  .route({ method: "DELETE", path: "/members/{id}", summary: "Remove a member" })
  .input(z.object({ id: z.uuid() }))
  .output(z.object({ id: z.uuid(), removedAt: z.date() }))
  .handler(async ({ input, context }) => {
    leadsOnly(context, "remove members");
    if (input.id === context.membership.id) {
      throw new ORPCError("BAD_REQUEST", { message: "You cannot remove yourself." });
    }
    const removedAt = await context.database.db.transaction(async (tx) => {
      // As basewyse_server first: memberships are Better Auth's table (docs/database-roles.md).
      const [target] = await tx
        .select({ id: membership.id, role: membership.role, removedAt: membership.removedAt })
        .from(membership)
        .where(and(eq(membership.workspaceId, context.workspaceId), eq(membership.id, input.id)))
        .for("update");
      if (!target || target.removedAt) {
        throw new ORPCError("NOT_FOUND", { message: "No such member in this workspace." });
      }
      if (isOwner(target.role) && !isOwner(context.membership.role)) {
        throw new ORPCError("FORBIDDEN", { message: "Only owners can remove an owner." });
      }
      const [row] = await tx
        .update(membership)
        .set({ removedAt: sql`now()` })
        .where(eq(membership.id, input.id))
        .returning({ removedAt: membership.removedAt });
      // The invites they sent die with their access: none of them can bring them back.
      await tx
        .update(invitation)
        .set({ status: "canceled", tokenHash: null })
        .where(and(eq(invitation.invitedById, input.id), eq(invitation.status, "pending")));

      // Then as basewyse_app, under row-level security, like every workspace query.
      await tx.execute(sql`select set_config('app.workspace_id', ${context.workspaceId}, true)`);
      await tx.execute(sql`set local role basewyse_app`);
      await tx.delete(projectMember).where(eq(projectMember.membershipId, input.id));
      await tx.delete(channelMember).where(eq(channelMember.membershipId, input.id));
      // Off the tasks still to do, which may leave some open to anyone. Done ones keep their name.
      const open = tx.select({ id: task.id }).from(task).where(ne(task.status, "done"));
      await tx
        .delete(taskAssignee)
        .where(and(eq(taskAssignee.membershipId, input.id), inArray(taskAssignee.taskId, open)));
      return row.removedAt ?? new Date();
    });
    await announce(context, {
      type: "member.removed",
      workspaceId: context.workspaceId,
      membershipId: input.id,
    });
    return { id: input.id, removedAt };
  });
