import { deal, project, projectMember } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode, events } from "./harness.ts";

afterAll(closeAll);

/** A calendar day `days` from today, as the API takes it. */
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe("deals", () => {
  it("adds a deal for a new company, moves it along the board and lists it", async () => {
    const { owner, ownerId, ws } = await agency();
    const added = await owner.deal.create({
      title: "Oro website",
      companyName: "Oro Coffee",
      valueMinor: 1_250_000,
      currency: "eur",
      expectedCloseOn: day(14),
      description: "They want a shop.",
    });
    expect(added).toMatchObject({
      stage: "lead",
      valueMinor: 1_250_000,
      currency: "EUR",
      company: { name: "Oro Coffee" },
      owner: { id: ownerId },
      project: null,
      overdue: false,
    });
    expect(events).toContainEqual({ type: "deal.changed", workspaceId: ws.id, dealId: added.id });
    expect(events).toContainEqual({
      type: "company.changed",
      workspaceId: ws.id,
      companyId: added.company.id,
    });

    const second = await owner.deal.create({ title: "Oro app", companyId: added.company.id });
    expect(second.company.id).toBe(added.company.id);

    const moved = await owner.deal.move({ id: added.id, stage: "proposal" });
    expect(moved.stage).toBe("proposal");
    expect((await owner.deal.list()).map((one) => [one.title, one.stage])).toEqual([
      ["Oro app", "lead"],
      ["Oro website", "proposal"],
    ]);

    const changed = await owner.deal.update({ id: second.id, valueMinor: 50_000, title: "App" });
    expect(changed).toMatchObject({ title: "App", valueMinor: 50_000 });
  });

  it("loses a deal only with a reason, and moving it back opens it again", async () => {
    const { owner } = await agency();
    const { id } = await owner.deal.create({ title: "Rebrand", companyName: "Acme" });
    expect(await errorCode(owner.deal.lose({ id, reason: "  " }))).toBe("BAD_REQUEST");
    const lost = await owner.deal.lose({ id, reason: "Went with a cheaper studio" });
    expect(lost).toMatchObject({ stage: "lost", closedReason: "Went with a cheaper studio" });
    expect(lost.closedAt).toBeInstanceOf(Date);

    const reopened = await owner.deal.move({ id, stage: "contacted" });
    expect(reopened).toMatchObject({ stage: "contacted", closedReason: null, closedAt: null });
  });

  it("puts the owner's overdue open deals in their inbox, and nobody else's", async () => {
    const { owner, join } = await agency();
    const sana = await join("sana", "staff");
    const late = await owner.deal.create({
      title: "Late one",
      companyName: "Oro",
      ownerId: sana.id,
      expectedCloseOn: day(-3),
    });
    await owner.deal.create({
      title: "On time",
      companyId: late.company.id,
      ownerId: sana.id,
      expectedCloseOn: day(3),
    });
    const lostLate = await owner.deal.create({
      title: "Lost and late",
      companyId: late.company.id,
      ownerId: sana.id,
      expectedCloseOn: day(-3),
    });
    await owner.deal.lose({ id: lostLate.id, reason: "No budget" });

    const inbox = await sana.api.inbox.list();
    expect(inbox.deals.map((one) => [one.title, one.overdue])).toEqual([["Late one", true]]);
    expect((await owner.inbox.list()).deals).toEqual([]);
  });
});

describe("winning a deal", () => {
  it("starts the project for its company in the same step, with its name and people", async () => {
    const { owner, ownerId, ws, join } = await agency();
    const sana = await join("sana", "staff");
    const vic = await join("vic", "staff");
    const { id, company } = await owner.deal.create({
      title: "Oro website",
      companyName: "Oro Coffee",
      ownerId: sana.id,
      valueMinor: 900_000,
    });

    const won = await owner.deal.win({
      id,
      reason: "Best portfolio",
      project: { mode: "create", memberIds: [vic.id] },
    });
    expect(won).toMatchObject({ stage: "won", closedReason: "Best portfolio" });
    expect(won.project?.name).toBe("Oro website");
    const projectId = won.project?.id ?? "";
    expect(events).toContainEqual({ type: "project.changed", workspaceId: ws.id, projectId });

    const page = await owner.project.get({ id: projectId });
    expect(page.company).toEqual(company);
    expect(Object.fromEntries(page.members.map((one) => [one.id, one.role]))).toEqual({
      [ownerId]: "manager",
      [sana.id]: "manager",
      [vic.id]: "contributor",
    });
    // The deal's owner can now work on it.
    expect((await sana.api.project.list()).map((one) => one.id)).toEqual([projectId]);

    // A won deal with a project stays won.
    expect(await errorCode(owner.deal.move({ id, stage: "lead" }))).toBe("CONFLICT");
    expect(await errorCode(owner.deal.lose({ id, reason: "Changed our minds" }))).toBe("CONFLICT");
    expect(await errorCode(owner.deal.win({ id, project: { mode: "create" } }))).toBe("CONFLICT");
  });

  it("links one of the company's own projects instead, and never another company's", async () => {
    const { owner, join } = await agency();
    const sana = await join("sana", "staff");
    const oro = await owner.company.create({ name: "Oro" });
    const acme = await owner.company.create({ name: "Acme" });
    const oroSite = await owner.project.create({ name: "Oro site", companyId: oro.id });
    const acmeSite = await owner.project.create({ name: "Acme site", companyId: acme.id });
    const { id } = await owner.deal.create({
      title: "Phase two",
      companyId: oro.id,
      ownerId: sana.id,
    });

    expect((await owner.deal.get({ id })).companyProjects.map((one) => one.name)).toEqual([
      "Oro site",
    ]);
    expect(
      await errorCode(owner.deal.win({ id, project: { mode: "link", projectId: acmeSite.id } })),
    ).toBe("BAD_REQUEST");
    const won = await owner.deal.win({ id, project: { mode: "link", projectId: oroSite.id } });
    expect(won.project).toEqual({ id: oroSite.id, name: "Oro site" });
    const members = await owner.project.get({ id: oroSite.id });
    expect(members.members.find((one) => one.id === sana.id)?.role).toBe("contributor");
  });

  it("is all or nothing: when the project cannot be made, the deal stays open and no project is left", async () => {
    const { owner, ws, join } = await agency();
    const client = await join("oro-client", "client");
    const { id } = await owner.deal.create({ title: "Shop", companyName: "Oro" });
    const before = await database.withWorkspace(ws.id, (tx) => tx.select().from(project));

    // A client cannot go on a project (ADR 0003); that check runs after the project is inserted.
    expect(
      await errorCode(owner.deal.win({ id, project: { mode: "create", memberIds: [client.id] } })),
    ).toBe("BAD_REQUEST");

    const after = await database.withWorkspace(ws.id, async (tx) => ({
      projects: await tx.select().from(project),
      members: await tx.select().from(projectMember),
      deal: (await tx.select().from(deal).where(eq(deal.id, id)))[0],
    }));
    expect(after.projects).toHaveLength(before.length);
    expect(after.members).toHaveLength(0);
    expect(after.deal).toMatchObject({ stage: "lead", projectId: null, closedAt: null });
  });

  it("can be won without a project, and someone who starts projects starts it later", async () => {
    const { owner, join } = await agency();
    const sana = await join("sana", ["sales_rep"]);
    const lea = await join("lea", ["sales_lead"]);
    const oro = await owner.company.create({ name: "Oro" });
    const { id } = await sana.api.deal.create({ title: "Retainer", companyId: oro.id });

    // A sales rep works a deal up to the proposal; winning it needs deal.win.
    expect(await errorCode(sana.api.deal.win({ id, reason: "Referral" }))).toBe("FORBIDDEN");
    // The sales lead wins it, but starting a project needs project.create.
    expect(await errorCode(lea.api.deal.win({ id, project: { mode: "create" } }))).toBe(
      "FORBIDDEN",
    );
    const won = await lea.api.deal.win({ id, reason: "Referral" });
    expect(won).toMatchObject({ stage: "won", project: null });

    const started = await owner.deal.win({ id, project: { mode: "create", name: "Oro retainer" } });
    expect(started).toMatchObject({ closedReason: "Referral", project: { name: "Oro retainer" } });
  });
});

describe("who sees the pipeline", () => {
  it("shows staff only the deals they own, and keeps them from giving deals away", async () => {
    const { owner, join } = await agency();
    const sana = await join("sana", "staff");
    const vic = await join("vic", "staff");
    const oro = await owner.company.create({ name: "Oro" });
    const ownersDeal = await owner.deal.create({ title: "Owner's", companyId: oro.id });
    const sanas = await sana.api.deal.create({ title: "Sana's", companyId: oro.id });
    expect(sanas.owner.id).toBe(sana.id);

    expect((await sana.api.deal.list()).map((one) => one.title)).toEqual(["Sana's"]);
    expect((await vic.api.deal.list()).map((one) => one.title)).toEqual([]);
    expect((await owner.deal.list()).map((one) => one.title).toSorted()).toEqual([
      "Owner's",
      "Sana's",
    ]);

    expect(await errorCode(sana.api.deal.get({ id: ownersDeal.id }))).toBe("NOT_FOUND");
    expect(await errorCode(vic.api.deal.move({ id: sanas.id, stage: "proposal" }))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(sana.api.deal.update({ id: sanas.id, ownerId: vic.id }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await errorCode(
        sana.api.deal.create({ title: "For Vic", companyId: oro.id, ownerId: vic.id }),
      ),
    ).toBe("FORBIDDEN");
    expect(await errorCode(sana.api.deal.create({ title: "New", companyName: "Acme" }))).toBe(
      "FORBIDDEN",
    );

    // An owner hands Sana's deal to Vic: it moves from her board to his.
    await owner.deal.update({ id: sanas.id, ownerId: vic.id });
    expect(await sana.api.deal.list()).toEqual([]);
    expect((await vic.api.deal.list()).map((one) => one.title)).toEqual(["Sana's"]);
  });

  it("gives client members nothing of it, and never a deal of their own", async () => {
    const { owner, join } = await agency();
    const client = await join("oro-client", "client");
    const { id, company } = await owner.deal.create({ title: "Shop", companyName: "Oro" });

    const calls: Array<() => Promise<object>> = [
      () => client.api.deal.list(),
      () => client.api.deal.get({ id }),
      () => client.api.deal.create({ title: "Mine", companyId: company.id }),
      () => client.api.deal.update({ id, title: "Mine" }),
      () => client.api.deal.move({ id, stage: "proposal" }),
      () => client.api.deal.win({ id }),
      () => client.api.deal.lose({ id, reason: "No" }),
    ];
    for (const call of calls) {
      expect(await errorCode(call())).toBe("FORBIDDEN");
    }
    expect(
      await errorCode(owner.deal.create({ title: "x", companyId: company.id, ownerId: client.id })),
    ).toBe("BAD_REQUEST");
    expect(await errorCode(owner.deal.update({ id, ownerId: client.id }))).toBe("BAD_REQUEST");
  });
});

describe("row-level security for deals", () => {
  it("keeps one workspace's deals out of another, through the API and in the database", async () => {
    const alpha = await agency("Alpha");
    const secret = await alpha.owner.deal.create({
      title: "Alpha's deal",
      companyName: "A client",
    });
    const bravo = await agency("Bravo");
    await bravo.owner.deal.create({ title: "Bravo's deal", companyName: "B client" });

    expect((await bravo.owner.deal.list()).map((one) => one.title)).toEqual(["Bravo's deal"]);
    for (const call of [
      () => bravo.owner.deal.get({ id: secret.id }),
      () => bravo.owner.deal.move({ id: secret.id, stage: "proposal" }),
      () => bravo.owner.deal.win({ id: secret.id }),
      () => bravo.owner.deal.lose({ id: secret.id, reason: "x" }),
    ]) {
      expect(await errorCode(call())).toBe("NOT_FOUND");
    }
    expect(
      await errorCode(bravo.owner.deal.create({ title: "x", companyId: secret.company.id })),
    ).toBe("BAD_REQUEST");

    // With no filter at all, the policy alone hides Alpha's deals from Bravo.
    const seen = await database.withWorkspace(bravo.ws.id, (tx) => tx.select().from(deal));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((row) => row.workspaceId === bravo.ws.id)).toBe(true);
    // Nor can Bravo write a deal into Alpha, or change Alpha's.
    await expect(
      database.withWorkspace(bravo.ws.id, (tx) =>
        tx.insert(deal).values({
          workspaceId: alpha.ws.id,
          companyId: secret.company.id,
          title: "Sneaky",
          ownerId: alpha.ownerId,
          createdById: alpha.ownerId,
        }),
      ),
    ).rejects.toThrow();
    const updated = await database.withWorkspace(bravo.ws.id, (tx) =>
      tx.update(deal).set({ title: "Hijacked" }).where(eq(deal.id, secret.id)).returning(),
    );
    expect(updated).toEqual([]);

    // The server role cannot read deals without switching into basewyse_app.
    await expect(
      database.db.transaction(async (tx) => {
        await tx.execute(sql`set local role basewyse_server`);
        return tx.select().from(deal).limit(1);
      }),
    ).rejects.toThrow();
  });
});
