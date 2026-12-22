import { project, projectMember, projectUpdate } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode, events } from "./harness.ts";

afterAll(closeAll);

describe("project overviews", () => {
  it("saves project settings and dated health updates for the team", async () => {
    const { owner, ownerId, join } = await agency();
    const developer = await join("Developer", ["developer"]);
    const unrelated = await join("Unrelated", ["developer"]);
    const { id } = await owner.project.create({ name: "Website" });
    expect(await owner.project.get({ id })).toMatchObject({
      type: "general",
      leadId: ownerId,
      startedOn: null,
      dueOn: null,
      clientTeamVisible: false,
      updates: [],
    });
    await owner.project.addMember({ projectId: id, membershipId: developer.id });
    const settings = {
      type: "website" as const,
      leadId: developer.id,
      startedOn: "2027-01-10",
      dueOn: "2027-03-01",
      websiteStagingUrl: "https://staging.example.com",
      websiteProductionUrl: "https://www.example.com",
    };
    await owner.project.update({ id, ...settings });
    expect(await errorCode(owner.project.update({ id, leadId: unrelated.id }))).toBe("BAD_REQUEST");
    expect(await errorCode(owner.project.update({ id, dueOn: "2027-01-09" }))).toBe("BAD_REQUEST");
    expect(
      await errorCode(owner.project.update({ id, websiteStagingUrl: "javascript:alert(1)" })),
    ).toBe("BAD_REQUEST");
    expect(await errorCode(developer.api.project.update({ id, clientTeamVisible: true }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(developer.api.project.addUpdate({ id, health: "at_risk", body: "Blocked" })),
    ).toBe("FORBIDDEN");
    expect(await errorCode(owner.project.addUpdate({ id, health: "on_track", body: "  " }))).toBe(
      "BAD_REQUEST",
    );
    await owner.project.addUpdate({ id, health: "at_risk", body: " Waiting for copy. " });
    await owner.project.addUpdate({ id, health: "on_track", body: "Copy received." });
    const page = await developer.api.project.get({ id });
    expect(page).toMatchObject(settings);
    expect(page.updates).toMatchObject([
      { health: "on_track", body: "Copy received.", createdAt: expect.any(Date) },
      {
        health: "at_risk",
        body: "Waiting for copy.",
        createdAt: expect.any(Date),
        author: { id: ownerId, name: "owner" },
      },
    ]);
    expect(await errorCode(unrelated.api.project.get({ id }))).toBe("NOT_FOUND");
    await owner.project.removeMember({ projectId: id, membershipId: developer.id });
    expect((await owner.project.get({ id })).leadId).toBeNull();

    const mobile = await owner.project.create({ name: "Mobile", type: "mobile" });
    expect(await owner.project.list()).toContainEqual(
      expect.objectContaining({ id: mobile.id, type: "mobile" }),
    );
    await owner.production.create({ projectId: id, format: "reel", dueOn: "2027-02-01" });
    expect(await owner.project.get({ id })).toMatchObject({
      type: "video",
      production: { format: "reel", stage: "brief", dueOn: "2027-02-01" },
    });
  });

  it("discloses only active names on an opted-in project within the contact's programme", async () => {
    const { ws, owner, join } = await agency();
    const company = await owner.company.create({ name: "Client" });
    const programme = await owner.programme.create({ companyId: company.id, name: "Launch" });
    const { id } = await owner.project.create({
      name: "Launch site",
      companyId: company.id,
      programmeId: programme.id,
      type: "website",
    });
    const client = await join("Client", "client", company.id);
    const restricted = await join("Restricted", "client", company.id);
    await owner.programme.setMemberAccess({
      membershipId: client.id,
      programmeIds: [programme.id],
    });
    await owner.programme.setMemberAccess({ membershipId: restricted.id, programmeIds: [] });

    const designer = await join("Design Lead", ["designer"]);
    const departed = await join("Departed", ["developer"]);
    expect(
      await errorCode(designer.api.company.updateOwner({ id: company.id, ownerId: designer.id })),
    ).toBe("FORBIDDEN");
    expect(await errorCode(owner.company.updateOwner({ id: company.id, ownerId: client.id }))).toBe(
      "BAD_REQUEST",
    );
    await owner.company.updateOwner({ id: company.id, ownerId: departed.id });
    expect((await owner.company.get({ id: company.id })).owner).toEqual({
      id: departed.id,
      name: "Departed",
    });
    for (const member of [designer, departed]) {
      await owner.project.addMember({ projectId: id, membershipId: member.id });
    }
    const task = await owner.task.create({
      projectId: id,
      title: "Approve layout",
      notes: "Internal task notes",
      assigneeIds: [designer.id],
    });
    await owner.task.update({ id: task.id, clientVisible: true });
    await owner.project.addUpdate({ id, health: "at_risk", body: "Internal update" });

    expect((await client.api.portal.project({ id })).clientTeam).toEqual([]);
    expect((await client.api.portal.home()).accountLead).toBeNull();
    await owner.project.update({ id, clientTeamVisible: true, leadId: departed.id });
    expect((await client.api.portal.project({ id })).clientTeam).toContain("Departed");
    expect((await client.api.portal.home()).accountLead).toBe("Departed");
    expect((await restricted.api.portal.home()).accountLead).toBeNull();
    const before = events.length;
    await owner.member.remove({ id: departed.id });
    const [stored] = await database.db
      .select({ leadId: project.leadId })
      .from(project)
      .where(eq(project.id, id));
    expect(stored.leadId).toBeNull();
    expect((await owner.company.get({ id: company.id })).owner).toBeNull();
    expect((await client.api.portal.home()).accountLead).toBeNull();
    expect(events.slice(before)).toContainEqual({
      type: "project.changed",
      workspaceId: ws.id,
      projectId: id,
      to: [client.id],
    });
    const page = await client.api.portal.project({ id });
    expect(page.clientTeam).toEqual(["Design Lead", "owner"]);
    expect(page.tasks).toHaveLength(1);
    expect(page.tasks[0]).not.toHaveProperty("assigneeIds");
    expect(page.tasks[0]).not.toHaveProperty("reviewerId");
    expect(JSON.stringify(page)).not.toContain("Internal");
    expect(await errorCode(restricted.api.portal.project({ id }))).toBe("NOT_FOUND");

    const privateRows = await database.withWorkspace(
      ws.id,
      async (tx) => ({
        roster: await tx.select().from(projectMember),
        updates: await tx.select().from(projectUpdate),
      }),
      { membershipId: client.id, client: true, clientCompanyId: company.id },
    );
    expect(privateRows).toEqual({ roster: [], updates: [] });
    await owner.project.update({ id, clientTeamVisible: false });
    expect((await client.api.portal.project({ id })).clientTeam).toEqual([]);
  });
});
