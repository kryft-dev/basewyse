// Members of a workspace (CONTEXT.md: Member, Role), and removing them.
//
// Removal is soft (ADR 0002, actors are memberships): the membership stays, marked `removed_at`,
// so every message, task, deal and journal entry the person made keeps pointing at them and shows
// their name. From that moment they reach nothing: `findMembership` leaves them out, so the API
// answers FORBIDDEN and the socket refuses them, and the hub closes the sockets they have open.
import {
  CLOSED_TASK_STATUSES,
  channelMember,
  company,
  invitation,
  membership,
  project,
  projectMember,
  task,
  taskAssignee,
} from "@basewyse/db/schema";
import { enterWorkspace } from "@basewyse/db";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, exists, inArray, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";

import { forgetAccess } from "./access.ts";
import { requirePermission, teamProcedure } from "./procedures.ts";
import { announce, clientsOf } from "./work.ts";

/**
 * Removes a member (people.remove; only owners remove owners; nobody removes themselves, so a
 * workspace always keeps an owner). They come off every project, channel and open task, and keep
 * their name on everything they did.
 */
export const removeMember = teamProcedure
  .route({ method: "DELETE", path: "/members/{id}", summary: "Remove a member" })
  .input(z.object({ id: z.uuid() }))
  .output(z.object({ id: z.uuid(), removedAt: z.date() }))
  .handler(async ({ input, context }) => {
    requirePermission(context, "people.remove");
    if (input.id === context.membership.id) {
      throw new ORPCError("BAD_REQUEST", { message: "You cannot remove yourself." });
    }
    const { removedAt, projectReaders } = await context.database.db.transaction(async (tx) => {
      // As basewyse_server first: memberships are Better Auth's table (docs/database-roles.md).
      const [target] = await tx
        .select({ id: membership.id, owner: membership.owner, removedAt: membership.removedAt })
        .from(membership)
        .where(and(eq(membership.workspaceId, context.workspaceId), eq(membership.id, input.id)))
        .for("no key update");
      if (!target || target.removedAt) {
        throw new ORPCError("NOT_FOUND", { message: "No such member in this workspace." });
      }
      if (target.owner && !context.access.owner) {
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

      // Then as basewyse_app, under row-level security, like every workspace query, as the
      // server's own work: it reaches the removed member's rows wherever they are.
      await enterWorkspace(tx, context.workspaceId);
      await tx.update(company).set({ ownerId: null }).where(eq(company.ownerId, input.id));
      const onProject = tx
        .select({ id: projectMember.projectId })
        .from(projectMember)
        .where(
          and(eq(projectMember.projectId, project.id), eq(projectMember.membershipId, input.id)),
        );
      const projects = await tx
        .select({
          id: project.id,
          companyId: project.companyId,
          programmeId: project.programmeId,
          clientTeamVisible: project.clientTeamVisible,
        })
        .from(project)
        .where(or(eq(project.leadId, input.id), exists(onProject)))
        .orderBy(asc(project.id))
        .for("update");
      await tx.update(project).set({ leadId: null }).where(eq(project.leadId, input.id));
      await tx.delete(projectMember).where(eq(projectMember.membershipId, input.id));
      await tx.delete(channelMember).where(eq(channelMember.membershipId, input.id));
      // Off the tasks still to do, which may leave some open to anyone. Done ones keep their name.
      const open = tx
        .select({ id: task.id })
        .from(task)
        .where(notInArray(task.status, CLOSED_TASK_STATUSES));
      await tx
        .delete(taskAssignee)
        .where(and(eq(taskAssignee.membershipId, input.id), inArray(taskAssignee.taskId, open)));
      const projectReaders = await Promise.all(
        projects
          .filter((project) => project.clientTeamVisible)
          .map(async ({ id, companyId, programmeId }) => ({
            projectId: id,
            to: await clientsOf(tx, companyId, programmeId),
          })),
      );
      return { removedAt: row.removedAt ?? new Date(), projectReaders };
    });
    await forgetAccess(context, context.workspaceId);
    await announce(context, {
      type: "member.removed",
      workspaceId: context.workspaceId,
      membershipId: input.id,
    });
    for (const { projectId, to } of projectReaders) {
      if (to.length > 0) {
        await announce(context, {
          type: "project.changed",
          workspaceId: context.workspaceId,
          projectId,
          to,
        });
      }
    }
    return { id: input.id, removedAt };
  });
