import { membership, task, user, workspace } from "@basewyse/db/schema";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";

import type { ApiContext } from "./context.ts";
import { authed, doesTheWork, staffProcedure } from "./procedures.ts";
import type { RealtimeEvent } from "./realtime.ts";

const Workspace = z.object({ id: z.uuid(), name: z.string(), slug: z.string(), role: z.string() });

const Task = z.object({
  id: z.uuid(),
  title: z.string(),
  status: z.enum(["to_do", "doing", "in_review", "done"]),
  assigneeId: z.uuid().nullable(),
  createdById: z.uuid(),
  createdAt: z.date(),
  completedAt: z.date().nullable(),
});

const InboxItem = Task.extend({ createdByName: z.string() });

/** A person's name on screen, falling back to their email until they set one. */
const displayName = (name: string, email: string) => name.trim() || email.split("@")[0];

function slugify(name: string) {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "")
    .slice(0, 40);
  return `${base || "workspace"}-${crypto.randomUUID().slice(0, 6)}`;
}

/**
 * Tells sockets that a task changed. The change is already saved by then, so a Valkey outage
 * must not turn it into an error: the client would retry and save it twice. Clients refetch
 * after reconnecting anyway (docs/api.md).
 */
async function announce(context: ApiContext, event: RealtimeEvent) {
  try {
    await context.realtime.publish(event);
  } catch (error) {
    console.error("Realtime: could not publish", event.type, error);
  }
}

const taskColumns = {
  id: task.id,
  title: task.title,
  status: task.status,
  assigneeId: task.assigneeId,
  createdById: task.createdById,
  createdAt: task.createdAt,
  completedAt: task.completedAt,
};

export const router = {
  /** Who is signed in, and which workspace they are in. */
  me: authed
    .route({ method: "GET", path: "/me", summary: "The signed-in user and their active workspace" })
    .output(
      z.object({
        user: z.object({ id: z.uuid(), email: z.string(), name: z.string() }),
        activeWorkspaceId: z.uuid().nullable(),
      }),
    )
    .handler(({ context }) => ({
      user: {
        id: context.user.id,
        email: context.user.email,
        name: displayName(context.user.name, context.user.email),
      },
      activeWorkspaceId: context.session.activeOrganizationId ?? null,
    })),

  /** Sets the signed-in user's name, as every workspace they are in shows it. */
  setName: authed
    .route({ method: "POST", path: "/me/name", summary: "Set your name" })
    .input(z.object({ name: z.string().trim().min(1).max(80) }))
    .output(z.object({ name: z.string() }))
    .handler(async ({ input, context }) => {
      // Through Better Auth, so the copy of the user cached with the session changes too.
      await context.auth.api.updateUser({ body: { name: input.name }, headers: context.headers });
      return { name: input.name };
    }),

  workspace: {
    /** Sign up: creates a workspace with the caller as its owner, and makes it their active one. */
    create: authed
      .route({ method: "POST", path: "/workspaces", summary: "Create a workspace" })
      .input(z.object({ name: z.string().trim().min(1).max(80) }))
      .output(Workspace)
      .handler(async ({ input, context }) => {
        const created = await context.auth.api.createOrganization({
          body: { name: input.name, slug: slugify(input.name) },
          headers: context.headers,
        });
        if (!created) {
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "Could not create the workspace.",
          });
        }
        return { id: created.id, name: created.name, slug: created.slug, role: "owner" };
      }),

    /** The workspaces the caller is a member of. */
    list: authed
      .route({ method: "GET", path: "/workspaces", summary: "List your workspaces" })
      .output(z.array(Workspace))
      .handler(({ context }) =>
        context.database.db
          .select({
            id: workspace.id,
            name: workspace.name,
            slug: workspace.slug,
            role: membership.role,
          })
          .from(membership)
          .innerJoin(workspace, eq(workspace.id, membership.workspaceId))
          .where(eq(membership.userId, context.user.id))
          .orderBy(workspace.createdAt),
      ),

    /** Switches the caller's session to another workspace they are a member of. */
    setActive: authed
      .route({ method: "POST", path: "/workspaces/active", summary: "Switch workspace" })
      .input(z.object({ workspaceId: z.uuid() }))
      .output(z.object({ workspaceId: z.uuid() }))
      .handler(async ({ input, context }) => {
        await context.auth.api.setActiveOrganization({
          body: { organizationId: input.workspaceId },
          headers: context.headers,
        });
        return { workspaceId: input.workspaceId };
      }),
  },

  inbox: {
    /** The tasks on the caller in their active workspace that are not done yet, newest first. */
    list: staffProcedure
      .route({ method: "GET", path: "/inbox", summary: "Your inbox" })
      .output(z.object({ membershipId: z.uuid(), items: z.array(InboxItem) }))
      .handler(async ({ context }) => {
        const rows = await context.inWorkspace((tx) =>
          tx
            .select({ ...taskColumns, creatorName: user.name, creatorEmail: user.email })
            .from(task)
            .innerJoin(membership, eq(membership.id, task.createdById))
            .innerJoin(user, eq(user.id, membership.userId))
            .where(and(eq(task.assigneeId, context.membership.id), ne(task.status, "done")))
            .orderBy(desc(task.createdAt)),
        );
        return {
          membershipId: context.membership.id,
          items: rows.map(({ creatorName, creatorEmail, ...item }) => ({
            ...item,
            createdByName: displayName(creatorName, creatorEmail),
          })),
        };
      }),
  },

  task: {
    /** Creates a task. It goes on the caller unless another member is named. */
    create: staffProcedure
      .route({ method: "POST", path: "/tasks", summary: "Create a task" })
      .input(
        z.object({ title: z.string().trim().min(1).max(500), assigneeId: z.uuid().optional() }),
      )
      .output(Task)
      .handler(async ({ input, context }) => {
        const [created] = await context.inWorkspace(async (tx) => {
          const assigneeId = input.assigneeId ?? context.membership.id;
          if (assigneeId !== context.membership.id) {
            // Row-level security limits this to memberships in the caller's own workspace.
            const [assignee] = await tx
              .select({ role: membership.role })
              .from(membership)
              .where(eq(membership.id, assigneeId));
            if (!assignee || !doesTheWork(assignee.role)) {
              throw new ORPCError("BAD_REQUEST", {
                message: "A task can go only on a member of this workspace who is not a client.",
              });
            }
          }
          return tx
            .insert(task)
            .values({
              workspaceId: context.workspaceId,
              title: input.title,
              assigneeId,
              createdById: context.membership.id,
            })
            .returning(taskColumns);
        });
        await announce(context, {
          type: "task.changed",
          workspaceId: context.workspaceId,
          taskId: created.id,
        });
        return created;
      }),

    /** Marks a task done. */
    complete: staffProcedure
      .route({ method: "POST", path: "/tasks/{id}/complete", summary: "Complete a task" })
      .input(z.object({ id: z.uuid() }))
      .output(Task)
      .handler(async ({ input, context }) => {
        const [done] = await context.inWorkspace((tx) =>
          tx
            .update(task)
            .set({ status: "done", completedAt: new Date() })
            .where(eq(task.id, input.id))
            .returning(taskColumns),
        );
        if (!done) {
          throw new ORPCError("NOT_FOUND", { message: "No such task in this workspace." });
        }
        await announce(context, {
          type: "task.changed",
          workspaceId: context.workspaceId,
          taskId: done.id,
        });
        return done;
      }),
  },
};

export type Router = typeof router;
