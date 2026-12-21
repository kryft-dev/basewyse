import { deal, project, projectMember } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode, events, stageNamed } from "./harness.ts";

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
      stage: { name: "Researched", kind: "open", probability: 5 },
      outcome: "open",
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

    const proposal = await stageNamed(owner, "Proposal sent");
    const moved = await owner.deal.move({ id: added.id, stageId: proposal });
    expect(moved.stage.name).toBe("Proposal sent");
    expect((await owner.deal.list()).map((one) => [one.title, one.stage.name])).toEqual([
      ["Oro app", "Researched"],
      ["Oro website", "Proposal sent"],
    ]);

    const changed = await owner.deal.update({ id: second.id, valueMinor: 50_000, title: "App" });
    expect(changed).toMatchObject({ title: "App", valueMinor: 50_000 });
  });

  it("says when a deal was last touched, when it reached its stage, and its stage history", async () => {
    const { owner } = await agency();
    const { id } = await owner.deal.create({ title: "Reel", companyName: "Tidewell" });
    const fresh = await owner.deal.get({ id });
    expect(fresh.lastTouchAt).toBeNull();
    expect(fresh.stageSince).toBeInstanceOf(Date);
    expect(fresh.stageHistory.map((one) => one.stage.name)).toEqual(["Researched"]);

    const happenedAt = new Date(Date.now() - 3 * 86_400_000);
    await owner.outreach.log({ dealId: id, channel: "email", direction: "out", happenedAt });
    const proposal = await stageNamed(owner, "Proposal sent");
    await owner.deal.move({ id, stageId: proposal });

    const [listed] = (await owner.deal.list()).filter((one) => one.id === id);
    expect(listed.lastTouchAt?.getTime()).toBe(happenedAt.getTime());
    expect(listed.stageSince?.getTime()).toBeGreaterThan(happenedAt.getTime());
    const page = await owner.deal.get({ id });
    expect(page.stageHistory.map((one) => one.stage.name)).toEqual(["Researched", "Proposal sent"]);
  });

  it("numbers each workspace's deals from 1, in the order they are added", async () => {
    const { owner } = await agency();
    const { owner: other } = await agency("Other");
    const first = await owner.deal.create({ title: "One", companyName: "Oro" });
    const second = await owner.deal.create({ title: "Two", companyId: first.company.id });
    const elsewhere = await other.deal.create({ title: "Elsewhere", companyName: "Tidewell" });
    expect([first.number, second.number, elsewhere.number]).toEqual([1, 2, 1]);
    expect((await owner.deal.get({ id: second.id })).number).toBe(2);
    // A deal keeps its number, even in the database.
    await expect(
      database.db.update(deal).set({ number: 9 }).where(eq(deal.id, first.id)),
    ).rejects.toThrow();
  });

  it("sets, changes and clears a deal's next step and its day", async () => {
    const { owner, join } = await agency();
    const rep = await join("rep", ["sales_rep"]);
    const made = await owner.deal.create({
      title: "Shop",
      companyName: "Oro",
      nextStep: "  Send the revised quote ",
      nextStepOn: day(2),
    });
    expect(made).toMatchObject({ nextStep: "Send the revised quote", nextStepOn: day(2) });
    const moved = await owner.deal.update({ id: made.id, nextStepOn: day(-1) });
    expect(moved).toMatchObject({ nextStep: "Send the revised quote", nextStepOn: day(-1) });
    const listed = (await owner.deal.list()).find((one) => one.id === made.id);
    expect(listed).toMatchObject({ nextStep: "Send the revised quote", nextStepOn: day(-1) });
    // Blank clears it, and the day goes with it.
    const cleared = await owner.deal.update({ id: made.id, nextStep: " " });
    expect(cleared).toMatchObject({ nextStep: null, nextStepOn: null });
    expect(await errorCode(owner.deal.update({ id: made.id, nextStep: "x".repeat(201) }))).toBe(
      "BAD_REQUEST",
    );
    // Someone who may not change the deal may not set its next step.
    expect(await errorCode(rep.api.deal.update({ id: made.id, nextStep: "Call them" }))).toBe(
      "NOT_FOUND",
    );
  });

  it("loses a deal only with a reason, and moving it back opens it again", async () => {
    const { owner } = await agency();
    const { id } = await owner.deal.create({ title: "Rebrand", companyName: "Acme" });
    expect(await errorCode(owner.deal.lose({ id, reason: "  " }))).toBe("BAD_REQUEST");
    const lost = await owner.deal.lose({ id, reason: "Went with a cheaper studio" });
    expect(lost).toMatchObject({
      stage: { name: "Lost", kind: "lost" },
      outcome: "lost",
      closedReason: "Went with a cheaper studio",
    });
    expect(lost.closedAt).toBeInstanceOf(Date);

    const contacted = await stageNamed(owner, "Contacted");
    const reopened = await owner.deal.move({ id, stageId: contacted });
    expect(reopened).toMatchObject({
      stage: { name: "Contacted" },
      outcome: "open",
      closedReason: null,
      closedAt: null,
    });
    // Won and lost are reached only by winning and losing.
    const won = await stageNamed(owner, "Won");
    expect(await errorCode(owner.deal.move({ id, stageId: won }))).toBe("BAD_REQUEST");

    // A lost reason from the list, its name the words when none are given.
    const { lostReasons } = await owner.pipeline.get();
    const budget = lostReasons.find((one) => one.name === "No budget")!;
    const again = await owner.deal.lose({ id, lostReasonId: budget.id });
    expect(again).toMatchObject({ closedReason: "No budget", lostReason: budget });
    expect(await errorCode(owner.deal.lose({ id }))).toBe("BAD_REQUEST");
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
    expect(won).toMatchObject({ outcome: "won", closedReason: "Best portfolio" });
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
    const first = await stageNamed(owner, "Researched");
    expect(await errorCode(owner.deal.move({ id, stageId: first }))).toBe("CONFLICT");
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
    expect(after.deal).toMatchObject({ outcome: "open", projectId: null, closedAt: null });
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
    expect(won).toMatchObject({ outcome: "won", project: null });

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
    const proposal = await stageNamed(owner, "Proposal sent");
    expect(await errorCode(vic.api.deal.move({ id: sanas.id, stageId: proposal }))).toBe(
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
    const { id, company, stage } = await owner.deal.create({ title: "Shop", companyName: "Oro" });

    const calls: Array<() => Promise<object>> = [
      () => client.api.deal.list(),
      () => client.api.deal.get({ id }),
      () => client.api.deal.create({ title: "Mine", companyId: company.id }),
      () => client.api.deal.update({ id, title: "Mine" }),
      () => client.api.deal.move({ id, stageId: stage.id }),
      () => client.api.pipeline.get(),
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
      () => bravo.owner.deal.move({ id: secret.id, stageId: secret.stage.id }),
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
          stageId: secret.stage.id,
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

describe("the board's stages", () => {
  it("starts every workspace with the default stages and lost reasons", async () => {
    const { owner } = await agency();
    const { stages, lostReasons, canConfigure } = await owner.pipeline.get();
    expect(stages.map((one) => [one.name, one.kind, one.probability])).toEqual([
      ["Researched", "open", 5],
      ["Contacted", "open", 10],
      ["Replied", "open", 20],
      ["Call booked", "open", 35],
      ["Proposal sent", "open", 50],
      ["Contract sent", "open", 75],
      ["Won", "won", 100],
      ["Lost", "lost", 0],
    ]);
    expect(lostReasons.map((one) => one.name)).toContain("No budget");
    expect(canConfigure).toBe(true);
  });

  it("renames, reorders, adds and removes open stages, moving the removed stage's deals", async () => {
    const { owner, join } = await agency();
    const rep = await join("rep", ["sales_rep"]);
    const before = (await owner.pipeline.get()).stages;
    const id = (name: string) => before.find((one) => one.name === name)!.id;
    const { id: dealId } = await owner.deal.create({
      title: "Shop",
      companyName: "Oro",
      stageId: id("Replied"),
    });
    // Each stage counts the deals in it, so the setup can say what moves when one goes.
    const counted = (await owner.pipeline.get()).stages;
    expect(counted.find((one) => one.id === id("Replied"))?.dealCount).toBe(1);
    expect(counted.find((one) => one.id === id("Contacted"))?.dealCount).toBe(0);

    const open = [
      { id: id("Contacted"), name: "Reached out", probability: 10 },
      { id: id("Researched"), name: "Researched", probability: 5 },
      { name: "Discovery", probability: 30 },
      { id: id("Proposal sent"), name: "Proposal sent", probability: 55 },
    ];
    // Replied, Call booked and Contract sent go; Replied still holds a deal.
    expect(await errorCode(owner.pipeline.saveStages({ open }))).toBe("CONFLICT");
    expect(
      await errorCode(
        owner.pipeline.saveStages({ open, moveDealsTo: { [id("Replied")]: id("Won") } }),
      ),
    ).toBe("CONFLICT");
    // The sales rep may not change the board.
    expect(
      await errorCode(
        rep.api.pipeline.saveStages({ open, moveDealsTo: { [id("Replied")]: id("Contacted") } }),
      ),
    ).toBe("FORBIDDEN");

    const saved = await owner.pipeline.saveStages({
      open,
      wonName: "Signed",
      moveDealsTo: { [id("Replied")]: id("Contacted") },
    });
    expect(saved.stages.map((one) => [one.name, one.kind, one.probability])).toEqual([
      ["Reached out", "open", 10],
      ["Researched", "open", 5],
      ["Discovery", "open", 30],
      ["Proposal sent", "open", 55],
      ["Signed", "won", 100],
      ["Lost", "lost", 0],
    ]);
    expect((await owner.deal.get({ id: dealId })).stage).toMatchObject({
      id: id("Contacted"),
      name: "Reached out",
    });
    // The won stage cannot be dropped or made open: it is not in the list of open stages.
    expect(
      await errorCode(
        owner.pipeline.saveStages({ open: [{ id: id("Won"), name: "x", probability: 1 }] }),
      ),
    ).toBe("BAD_REQUEST");
    // A removed stage takes no new deals.
    expect(await errorCode(owner.deal.move({ id: dealId, stageId: id("Call booked") }))).toBe(
      "BAD_REQUEST",
    );
  });

  it("gives each stage its own days before a deal goes stale, 14 unless set", async () => {
    const { owner } = await agency();
    const before = (await owner.pipeline.get()).stages;
    expect(before.map((one) => one.staleDays)).toEqual(before.map(() => 14));
    const open = before.filter((one) => one.kind === "open");
    const saved = await owner.pipeline.saveStages({
      open: [
        ...open.map((one, index) => ({
          id: one.id,
          name: one.name,
          probability: one.probability,
          // The first is set; the rest are left out and keep theirs.
          staleDays: index === 0 ? 30 : undefined,
        })),
        { name: "Negotiating", probability: 80 },
      ],
    });
    expect(saved.stages.find((one) => one.name === "Researched")?.staleDays).toBe(30);
    expect(saved.stages.find((one) => one.name === "Contacted")?.staleDays).toBe(14);
    expect(saved.stages.find((one) => one.name === "Negotiating")?.staleDays).toBe(14);
    // A deal carries its stage's days.
    const { stage } = await owner.deal.create({ title: "Shop", companyName: "Oro" });
    expect(stage).toMatchObject({ name: "Researched", staleDays: 30 });
    expect(
      await errorCode(
        owner.pipeline.saveStages({
          open: [{ id: open[0].id, name: "Researched", probability: 5, staleDays: 0 }],
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("edits the lost reasons, keeping a removed one on the deals lost for it", async () => {
    const { owner } = await agency();
    const { lostReasons } = await owner.pipeline.get();
    const budget = lostReasons.find((one) => one.name === "No budget")!;
    const { id } = await owner.deal.create({ title: "Shop", companyName: "Oro" });
    await owner.deal.lose({ id, lostReasonId: budget.id, reason: "Too dear" });

    const saved = await owner.pipeline.saveLostReasons({
      reasons: [{ name: "Price" }, { id: lostReasons[1].id, name: "Lost to a rival" }],
    });
    expect(saved.lostReasons.map((one) => one.name)).toEqual(["Price", "Lost to a rival"]);
    expect((await owner.deal.get({ id })).lostReason).toEqual(budget);
    expect(await errorCode(owner.deal.lose({ id, lostReasonId: budget.id }))).toBe("BAD_REQUEST");
  });

  it("moved the fixed stages' deals onto the defaults, keeping each deal's outcome (migration 0025)", async () => {
    // Every deal points at a stage whose kind is its outcome, enforced by a foreign key.
    const rows = await database.db.execute<{ bad: number }>(
      sql`select count(*)::int as bad from deal d join pipeline_stage s on s.id = d.stage_id
          where s.kind <> d.outcome or s.workspace_id <> d.workspace_id`,
    );
    expect(rows[0].bad).toBe(0);
    const { owner, ws } = await agency();
    const { stage } = await owner.deal.create({ title: "Shop", companyName: "Oro" });
    await expect(
      database.withWorkspace(ws.id, (tx) =>
        tx.update(deal).set({ outcome: "won" }).where(eq(deal.stageId, stage.id)),
      ),
    ).rejects.toThrow();
    // Seeding again adds nothing.
    await database.db.execute(sql`select seed_sales_defaults(${ws.id}::uuid)`);
    expect((await owner.pipeline.get()).stages).toHaveLength(8);
  });
});

describe("sources", () => {
  it("starts with the default channels, edits them, and puts an agency partner's jobs under it", async () => {
    const { owner, join } = await agency();
    const rep = await join("rep", ["sales_rep"]);
    const { sources } = await owner.source.list();
    expect(sources.map((one) => [one.name, one.kind])).toEqual([
      ["Upwork", "platform"],
      ["Other platform", "platform"],
      ["Hand-written outreach", "outreach"],
      ["Warm network", "warm"],
      ["Referral", "referral"],
    ]);
    const studio = await owner.company.create({ name: "Partner Studio" });
    const saved = await owner.source.save({
      sources: [
        ...sources.map(({ id, name, kind }) => ({ id, name, kind })),
        { name: "Partner Studio", kind: "partner", companyId: studio.id },
      ],
    });
    const partner = saved.sources.find((one) => one.kind === "partner")!;
    expect(partner.company).toEqual({ id: studio.id, name: "Partner Studio" });
    expect(await errorCode(rep.api.source.save({ sources: [] }))).toBe("FORBIDDEN");
    expect((await rep.api.source.list()).canConfigure).toBe(false);

    // Each job the partner sends is its own deal under the agency.
    const first = await owner.deal.create({ title: "Job: shop", sourceId: partner.id });
    const second = await owner.deal.create({ title: "Job: app", sourceId: partner.id });
    expect([first.company, second.company]).toEqual([
      { id: studio.id, name: "Partner Studio" },
      { id: studio.id, name: "Partner Studio" },
    ]);
    expect(first.source).toEqual({ id: partner.id, name: "Partner Studio", kind: "partner" });
    // A source that names no company does not stand in for one.
    expect(await errorCode(owner.deal.create({ title: "x", sourceId: sources[0].id }))).toBe(
      "BAD_REQUEST",
    );
    const changed = await owner.deal.update({ id: first.id, sourceId: sources[3].id });
    expect(changed.source?.name).toBe("Warm network");
  });
});
