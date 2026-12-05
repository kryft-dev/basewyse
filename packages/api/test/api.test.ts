import { membership, task } from "@basewyse/db/schema";
import { createRouterClient, ORPCError } from "@orpc/server";
import { afterAll, describe, expect, it, vi } from "vite-plus/test";

import { router } from "../src/index.ts";

import {
  auth,
  clientFor,
  closeAll,
  database,
  events,
  newSession,
  signIn,
  limiter,
} from "./harness.ts";

afterAll(closeAll);

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof ORPCError ? String(error.code) : String(error);
  }
  return "no error";
}

describe("me", () => {
  it("needs a session", async () => {
    expect(await errorCode(clientFor(new Headers()).me())).toBe("UNAUTHORIZED");
  });

  it("returns the signed-in user and no workspace yet", async () => {
    const api = await signIn("ayesha");
    const me = await api.me();
    expect(me.user.name).toBe("ayesha");
    expect(me.activeWorkspaceId).toBeNull();
  });

  it("sets the user's name", async () => {
    const api = await signIn("noname");
    await api.setName({ name: "Bilal Khan" });
    expect((await api.me()).user.name).toBe("Bilal Khan");
  });
});

describe("workspace", () => {
  it("creates a workspace, makes it active and lists it", async () => {
    const api = await signIn("owner");
    const created = await api.workspace.create({ name: "Harbor Studio" });
    expect(created).toMatchObject({ name: "Harbor Studio", owner: true, client: false });
    expect(created.slug).toMatch(/^harbor-studio-/);
    expect((await api.me()).activeWorkspaceId).toBe(created.id);
    expect(await api.workspace.list()).toEqual([created]);
  });

  it("switches between the caller's workspaces", async () => {
    const api = await signIn("switcher");
    const first = await api.workspace.create({ name: "First" });
    await api.workspace.create({ name: "Second" });
    await api.workspace.setActive({ workspaceId: first.id });
    expect((await api.me()).activeWorkspaceId).toBe(first.id);
  });

  it("will not switch into someone else's workspace", async () => {
    const owner = await signIn("owner");
    const theirs = await owner.workspace.create({ name: "Theirs" });
    const stranger = await signIn("stranger");
    expect(await errorCode(stranger.workspace.setActive({ workspaceId: theirs.id }))).not.toBe(
      "no error",
    );
  });
});

describe("inbox and tasks", () => {
  it("needs an active workspace", async () => {
    const api = await signIn("drifter");
    expect(await errorCode(api.inbox.list())).toBe("PRECONDITION_FAILED");
  });

  it("puts a new task in the creator's inbox, and takes it out when done", async () => {
    const api = await signIn("worker");
    const ws = await api.workspace.create({ name: "Lumen" });
    const created = await api.task.create({ title: "Write the homepage copy" });
    expect(created.status).toBe("to_do");
    expect(events).toContainEqual({ type: "task.changed", workspaceId: ws.id, taskId: created.id });

    const inbox = await api.inbox.list();
    expect(inbox.items.map((item) => item.title)).toEqual(["Write the homepage copy"]);
    expect(inbox.items[0]).toMatchObject({
      createdByName: "worker",
      assigneeIds: [inbox.membershipId],
    });

    const done = await api.task.complete({ id: created.id });
    expect(done.status).toBe("done");
    expect(done.completedAt).toBeInstanceOf(Date);
    expect((await api.inbox.list()).items).toEqual([]);
    expect(events.filter((event) => "taskId" in event && event.taskId === created.id)).toHaveLength(
      2,
    );
  });

  it("will not put a task on someone from another workspace", async () => {
    const outsider = await signIn("outsider");
    await outsider.workspace.create({ name: "Elsewhere" });
    const { membershipId } = await outsider.inbox.list();
    const api = await signIn("assigner");
    await api.workspace.create({ name: "Here" });
    expect(
      await errorCode(api.task.create({ title: "Not yours", assigneeIds: [membershipId] })),
    ).toBe("BAD_REQUEST");
  });

  it("answers with the saved task even if Valkey cannot take the event", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { headers } = await newSession("offline");
    const api = createRouterClient(router, {
      context: {
        headers,
        auth,
        database,
        realtime: {
          publish: () => Promise.reject(new Error("Valkey is down")),
        },
        mail: { sendInvitation: async () => {}, sendInvoiceReminder: async () => {} },
        limiter,
      },
    });
    await api.workspace.create({ name: "Offline" });
    // A 500 here would make the client retry and save the task twice.
    const created = await api.task.create({ title: "Saved once" });
    expect((await api.task.complete({ id: created.id })).status).toBe("done");
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("rejects an empty title", async () => {
    const api = await signIn("sloppy");
    await api.workspace.create({ name: "Sloppy" });
    expect(await errorCode(api.task.create({ title: "   " }))).toBe("BAD_REQUEST");
  });
});

describe("row-level security", () => {
  it("keeps one workspace's tasks out of another", async () => {
    const alice = await signIn("alice");
    const wsA = await alice.workspace.create({ name: "Alpha" });
    const secret = await alice.task.create({ title: "Alpha's private task" });

    const bob = await signIn("bob");
    const wsB = await bob.workspace.create({ name: "Bravo" });
    await bob.task.create({ title: "Bravo's task" });

    // Through the API: Bob sees only his own task and cannot touch Alice's.
    expect((await bob.inbox.list()).items.map((item) => item.title)).toEqual(["Bravo's task"]);
    expect(await errorCode(bob.task.complete({ id: secret.id }))).toBe("NOT_FOUND");
    expect(await errorCode(bob.workspace.setActive({ workspaceId: wsA.id }))).not.toBe("no error");

    // Straight at the database, with no workspace filter at all: the policy alone hides Alpha's rows.
    const visibleToB = await database.withWorkspace(wsB.id, (tx) => tx.select().from(task));
    expect(visibleToB.length).toBeGreaterThan(0);
    expect(visibleToB.every((row) => row.workspaceId === wsB.id)).toBe(true);
    expect(visibleToB.some((row) => row.id === secret.id)).toBe(false);

    // Nor can a query scoped to Bravo write a row into Alpha.
    const write = database.withWorkspace(wsB.id, (tx) =>
      tx
        .insert(task)
        .values({ workspaceId: wsA.id, title: "Sneaky", createdById: secret.createdById }),
    );
    await expect(write).rejects.toThrow();

    // With no workspace set, nothing is visible.
    const unscoped = await database.withWorkspace("00000000-0000-0000-0000-000000000000", (tx) =>
      tx.select().from(task),
    );
    expect(unscoped).toEqual([]);
  });
});

/** An owner's workspace with one of its tasks, and a client member of it, active there. */
async function workspaceWithClient() {
  const owner = await signIn("owner");
  const ws = await owner.workspace.create({ name: "Agency" });
  const ownersTask = await owner.task.create({ title: "Internal only" });
  const client = await newSession("client");
  const [row] = await database.db
    .insert(membership)
    .values({ workspaceId: ws.id, userId: client.user.id, client: true })
    .returning({ id: membership.id });
  await auth.api.setActiveOrganization({
    body: { organizationId: ws.id },
    headers: client.headers,
  });
  return { owner, ownersTask, client: clientFor(client.headers), clientMembershipId: row.id };
}

describe("client members", () => {
  it("cannot see or change tasks: the portal never shows them (CONTEXT.md)", async () => {
    const { client, ownersTask } = await workspaceWithClient();
    expect(await errorCode(client.inbox.list())).toBe("FORBIDDEN");
    expect(await errorCode(client.task.create({ title: "From the client" }))).toBe("FORBIDDEN");
    expect(await errorCode(client.task.complete({ id: ownersTask.id }))).toBe("FORBIDDEN");
  });

  it("cannot be given a task", async () => {
    const { owner, clientMembershipId } = await workspaceWithClient();
    expect(
      await errorCode(
        owner.task.create({ title: "For the client", assigneeIds: [clientMembershipId] }),
      ),
    ).toBe("BAD_REQUEST");
  });
});
