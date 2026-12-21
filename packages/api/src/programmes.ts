import type { Transaction } from "@basewyse/db";
import { company, membership, programme, project, user } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { activeMember, requirePermission, teamProcedure } from "./procedures.ts";
import { announce, displayName } from "./work.ts";

export const ProgrammeRef = z.object({ id: z.uuid(), name: z.string() });
const Programme = ProgrammeRef.extend({ companyId: z.uuid(), createdAt: z.date() });
const ProgrammeName = z.string().trim().min(1).max(120);
export const ProgrammeIds = z.array(z.uuid()).nullable();

/** Resolve a resource's direct programme or the programme inherited from its project. */
export async function programmeOf(
  tx: Transaction,
  companyId: string | null,
  projectId: string | null,
  programmeId: string | null,
) {
  if (projectId && programmeId) {
    throw new ORPCError("BAD_REQUEST", { message: "Choose a project or a programme." });
  }
  if (projectId) {
    if (companyId === null) {
      return null;
    }
    const [inherited] = await tx
      .select({ programme: { id: programme.id, name: programme.name } })
      .from(project)
      .leftJoin(programme, eq(programme.id, project.programmeId))
      .where(and(eq(project.id, projectId), eq(project.companyId, companyId)));
    if (!inherited) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose a project that belongs to this company.",
      });
    }
    return inherited.programme;
  }
  if (!programmeId) {
    return null;
  }
  const [direct] = companyId
    ? await tx
        .select({ id: programme.id, name: programme.name })
        .from(programme)
        .where(and(eq(programme.id, programmeId), eq(programme.companyId, companyId)))
    : [];
  if (!direct) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a programme that belongs to this company.",
    });
  }
  return direct;
}

/** Canonicalize a supplied invitation or membership programme scope. */
export async function validateProgrammeIds(
  tx: Transaction,
  companyId: string,
  programmeIds: Array<string> | null,
) {
  if (programmeIds === null) {
    return null;
  }
  const ids = [...new Set(programmeIds.map((id) => id.toLowerCase()))].sort();
  if (ids.length > 0) {
    const found = await tx
      .select({ id: programme.id })
      .from(programme)
      .where(and(eq(programme.companyId, companyId), inArray(programme.id, ids)));
    if (found.length !== ids.length) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose programmes that belong to this company.",
      });
    }
  }
  return ids;
}

const assertCompany = async (tx: Transaction, companyId: string) => {
  const [row] = await tx.select({ id: company.id }).from(company).where(eq(company.id, companyId));
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "No such company in this workspace." });
  }
};

export const programmeProcedures = {
  list: teamProcedure
    .route({
      method: "GET",
      path: "/companies/{companyId}/programmes",
      summary: "List company programmes",
    })
    .input(z.object({ companyId: z.uuid() }))
    .output(z.object({ programmes: z.array(Programme) }))
    .handler(({ context, input }) =>
      context.inWorkspace(async (tx) => {
        await assertCompany(tx, input.companyId);
        const programmes = await tx
          .select()
          .from(programme)
          .where(eq(programme.companyId, input.companyId))
          .orderBy(asc(sql`lower(${programme.name})`), asc(programme.id));
        return { programmes };
      }),
    ),

  create: teamProcedure
    .route({
      method: "POST",
      path: "/companies/{companyId}/programmes",
      summary: "Create a programme",
    })
    .input(z.object({ companyId: z.uuid(), name: ProgrammeName }))
    .output(Programme)
    .handler(async ({ context, input }) => {
      requirePermission(context, "company.manage.all");
      const row = await context.inWorkspace(async (tx) => {
        await assertCompany(tx, input.companyId);
        const [programmeRow] = await tx
          .insert(programme)
          .values({ workspaceId: context.workspaceId, ...input })
          .returning();
        return programmeRow;
      });
      await announce(context, {
        type: "company.changed",
        workspaceId: context.workspaceId,
        companyId: row.companyId,
      });
      return row;
    }),

  update: teamProcedure
    .route({ method: "POST", path: "/programmes/{id}", summary: "Rename a programme" })
    .input(z.object({ id: z.uuid(), name: ProgrammeName }))
    .output(Programme)
    .handler(async ({ context, input }) => {
      requirePermission(context, "company.manage.all");
      const [row] = await context.inWorkspace((tx) =>
        tx
          .update(programme)
          .set({ name: input.name })
          .where(eq(programme.id, input.id))
          .returning(),
      );
      if (!row) {
        throw new ORPCError("NOT_FOUND", { message: "No such programme in this workspace." });
      }
      await announce(context, {
        type: "company.changed",
        workspaceId: context.workspaceId,
        companyId: row.companyId,
      });
      return row;
    }),

  memberAccess: teamProcedure
    .route({
      method: "GET",
      path: "/companies/{companyId}/programme-access",
      summary: "List client programme access",
    })
    .input(z.object({ companyId: z.uuid() }))
    .output(
      z.object({
        members: z.array(
          z.object({
            id: z.uuid(),
            name: z.string(),
            email: z.string(),
            programmeIds: ProgrammeIds,
          }),
        ),
      }),
    )
    .handler(({ context, input }) => {
      requirePermission(context, "roles.manage");
      return context.inWorkspace(async (tx) => {
        await assertCompany(tx, input.companyId);
        const rows = await tx
          .select({
            id: membership.id,
            name: user.name,
            email: user.email,
            programmeIds: membership.programmeIds,
          })
          .from(membership)
          .innerJoin(user, eq(user.id, membership.userId))
          .where(
            and(
              activeMember,
              eq(membership.client, true),
              eq(membership.companyId, input.companyId),
            ),
          )
          .orderBy(asc(sql`lower(${user.name})`), asc(user.email));
        return { members: rows.map((row) => ({ ...row, name: displayName(row.name, row.email) })) };
      });
    }),

  setMemberAccess: teamProcedure
    .route({
      method: "POST",
      path: "/members/{membershipId}/programme-access",
      summary: "Set a client member's programme access",
    })
    .input(z.object({ membershipId: z.uuid(), programmeIds: ProgrammeIds }))
    .output(z.object({ membershipId: z.uuid(), programmeIds: ProgrammeIds }))
    .handler(async ({ context, input }) => {
      requirePermission(context, "roles.manage");
      const target = and(
        activeMember,
        eq(membership.client, true),
        eq(membership.workspaceId, context.workspaceId),
        eq(membership.id, input.membershipId),
      );
      const { companyId, programmeIds } = await context.inWorkspace(async (tx) => {
        const [client] = await tx
          .select({ companyId: membership.companyId })
          .from(membership)
          .where(target);
        if (!client?.companyId) {
          throw new ORPCError("NOT_FOUND", { message: "No such client member in this workspace." });
        }
        return {
          companyId: client.companyId,
          programmeIds: await validateProgrammeIds(tx, client.companyId, input.programmeIds),
        };
      });
      // Memberships are managed by the auth server role. The workspace and company checks also
      // guard against a removal or reinvitation changing the member after the scoped validation.
      const [updated] = await context.database.db
        .update(membership)
        .set({ programmeIds })
        .where(and(target, eq(membership.companyId, companyId)))
        .returning({ id: membership.id });
      if (!updated) {
        throw new ORPCError("NOT_FOUND", { message: "No such client member in this workspace." });
      }
      await announce(context, {
        type: "access.changed",
        workspaceId: context.workspaceId,
        membershipIds: [updated.id],
      });
      return { membershipId: updated.id, programmeIds };
    }),
};
