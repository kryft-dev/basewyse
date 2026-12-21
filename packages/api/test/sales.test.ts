// Leads, qualification and the outreach log (docs/adr/0017-sales-and-outreach.md).
import { outreachTouch } from "@basewyse/db/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { AGENT_HEADER, router } from "../src/index.ts";
import { agency, clientFor, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);

/** What the database said when it refused a query, or "no error". */
const refusal = (query: Promise<unknown>) =>
  query.then(
    () => "no error",
    (error: unknown) => String(error instanceof Error && error.cause ? error.cause : error),
  );

/** An agency with a sales lead and two reps. */
export async function salesTeam() {
  const team = await agency();
  const lead = await team.join("lea", ["sales_lead"]);
  const rep = await team.join("rafi", ["sales_rep"]);
  const other = await team.join("ola", ["sales_rep"]);
  return { ...team, lead, rep, other };
}

/** The same member's API, as an AI agent acting for them. */
export function asAgent(headers: Headers, name = "lead-researcher") {
  const agentHeaders = new Headers(headers);
  agentHeaders.set(AGENT_HEADER, name);
  return clientFor(agentHeaders);
}

describe("leads", () => {
  it("shows a rep only the leads given to them; the sales lead sees and hands out all", async () => {
    const { lead, rep, other } = await salesTeam();
    const mine = await rep.api.lead.create({ name: "Oro Coffee", country: "de" });
    expect(mine).toMatchObject({ owner: { id: rep.id }, status: "open", country: "DE" });
    // A rep cannot give a lead to someone else.
    expect(await errorCode(rep.api.lead.create({ name: "For Ola", ownerId: other.id }))).toBe(
      "FORBIDDEN",
    );
    // The sales lead adds one for nobody yet, then gives it to Ola.
    const pooled = await lead.api.lead.create({ name: "Acme Plumbing", ownerId: null });
    expect(pooled.owner).toBeNull();
    expect((await other.api.lead.list()).map((one) => one.name)).toEqual([]);
    await lead.api.lead.assign({ id: pooled.id, ownerId: other.id });
    expect((await other.api.lead.list()).map((one) => one.name)).toEqual(["Acme Plumbing"]);
    expect((await rep.api.lead.list()).map((one) => one.name)).toEqual(["Oro Coffee"]);
    expect((await lead.api.lead.list()).map((one) => one.name).toSorted()).toEqual([
      "Acme Plumbing",
      "Oro Coffee",
    ]);
    expect(await errorCode(rep.api.lead.get({ id: pooled.id }))).toBe("NOT_FOUND");
    expect(await errorCode(rep.api.lead.assign({ id: mine.id, ownerId: other.id }))).toBe(
      "FORBIDDEN",
    );
  });

  it("becomes a deal only once every qualification check is ticked, once", async () => {
    const { rep, owner } = await salesTeam();
    const { sources } = await owner.source.list();
    const outreach = sources.find((one) => one.kind === "outreach")!;
    const found = await rep.api.lead.create({ name: "Oro Coffee", sourceId: outreach.id });
    const page = await rep.api.lead.get({ id: found.id });
    expect(page.qualificationChecks.map((one) => one.key)).toEqual([
      "reachable",
      "need",
      "fit",
      "rules",
    ]);
    expect(page.canConvert).toBe(false);
    expect(await errorCode(rep.api.lead.convert({ id: found.id }))).toBe("BAD_REQUEST");
    expect(await errorCode(rep.api.lead.check({ id: found.id, checks: { nonsense: true } }))).toBe(
      "BAD_REQUEST",
    );
    const checked = await rep.api.lead.check({
      id: found.id,
      checks: { reachable: true, need: true, fit: true, rules: true },
    });
    expect(checked.qualified).toBe(true);
    await rep.api.outreach.log({ leadId: found.id, channel: "email", direction: "out" });

    const { lead, deal } = await rep.api.lead.convert({ id: found.id, valueMinor: 500_000 });
    expect(lead).toMatchObject({ status: "converted", deal: { id: deal.id, title: "Oro Coffee" } });
    expect(deal).toMatchObject({
      owner: { id: rep.id },
      source: { id: outreach.id },
      company: { name: "Oro Coffee" },
      outcome: "open",
      stage: { name: "Researched" },
    });
    expect(await errorCode(rep.api.lead.convert({ id: found.id }))).toBe("CONFLICT");
    // The lead's touches count for its deal.
    expect((await rep.api.outreach.list({ dealId: deal.id })).length).toBe(1);
  });

  it("is set aside with a reason and taken back", async () => {
    const { rep } = await salesTeam();
    const found = await rep.api.lead.create({ name: "Zed" });
    const out = await rep.api.lead.disqualify({ id: found.id, reason: "No website, no need" });
    expect(out).toMatchObject({
      status: "disqualified",
      disqualifiedReason: "No website, no need",
    });
    expect((await rep.api.lead.reopen({ id: found.id })).status).toBe("open");
  });
});

describe("the outreach log", () => {
  it("is append-only: no change or delete, even in the database; a correction is a new touch", async () => {
    const { rep, ws } = await salesTeam();
    const found = await rep.api.lead.create({ name: "Oro Coffee" });
    const first = await rep.api.outreach.log({
      leadId: found.id,
      channel: "linkedin",
      direction: "out",
      proofUrl: "https://example.com/messages/1",
      note: "Wrote about their slow checkout",
    });
    expect(first).toMatchObject({ member: { id: rep.id }, channel: "linkedin", byAgent: null });

    // Not as the app's role, and not even as the table's owner.
    await expect(
      database.withWorkspace(ws.id, (tx) =>
        tx.update(outreachTouch).set({ note: "Edited" }).where(eq(outreachTouch.id, first.id)),
      ),
    ).rejects.toThrow();
    await expect(
      database.withWorkspace(ws.id, (tx) =>
        tx.delete(outreachTouch).where(eq(outreachTouch.id, first.id)),
      ),
    ).rejects.toThrow();
    expect(
      await refusal(
        database.db.execute(sql`update outreach_touch set note = 'x' where id = ${first.id}`),
      ),
    ).toMatch(/never changed or deleted/);
    expect(
      await refusal(database.db.execute(sql`delete from outreach_touch where id = ${first.id}`)),
    ).toMatch(/never changed or deleted/);

    const fixed = await rep.api.outreach.log({
      leadId: found.id,
      channel: "email",
      direction: "out",
      correctsId: first.id,
      note: "It was an email, not LinkedIn",
    });
    const log = await rep.api.outreach.list({ leadId: found.id });
    expect(log.map((one) => one.id).toSorted()).toEqual([first.id, fixed.id].toSorted());
    expect(log.find((one) => one.id === first.id)?.correctedBy).toEqual([fixed.id]);
    // A touch has already happened.
    expect(
      await errorCode(
        rep.api.outreach.log({
          leadId: found.id,
          channel: "call",
          direction: "out",
          happenedAt: new Date(Date.now() + 86_400_000),
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("keeps proof files with their hash", async () => {
    const { rep } = await salesTeam();
    const found = await rep.api.lead.create({ name: "Oro Coffee" });
    const touch = await rep.api.outreach.log({
      leadId: found.id,
      channel: "platform",
      direction: "out",
      proof: new File([new Uint8Array([137, 80, 78, 71])], "sent.png", { type: "image/png" }),
    });
    expect(touch.proofFile).toEqual({ name: "sent.png", type: "image/png" });
    const file = await rep.api.outreach.proof({ id: touch.id });
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
  });

  it("shows a rep only their own touches and those on their leads", async () => {
    const { rep, other, lead } = await salesTeam();
    const theirs = await rep.api.lead.create({ name: "Oro" });
    const olas = await other.api.lead.create({ name: "Acme" });
    await rep.api.outreach.log({ leadId: theirs.id, channel: "email", direction: "out" });
    await other.api.outreach.log({ leadId: olas.id, channel: "email", direction: "out" });
    expect((await rep.api.outreach.list()).map((one) => one.leadId)).toEqual([theirs.id]);
    expect((await lead.api.outreach.list()).length).toBe(2);
    // Nor may a rep log on someone else's lead.
    expect(
      await errorCode(rep.api.outreach.log({ leadId: olas.id, channel: "call", direction: "out" })),
    ).toBe("NOT_FOUND");
  });
});

describe("AI agents", () => {
  it("never send: they log only replies that came in, and never convert or hand out leads", async () => {
    const { rep, lead } = await salesTeam();
    const agent = asAgent(rep.headers);
    const found = await agent.lead.create({ name: "Researched by an agent" });
    expect(
      await errorCode(agent.outreach.log({ leadId: found.id, channel: "email", direction: "out" })),
    ).toBe("FORBIDDEN");
    const reply = await agent.outreach.log({ leadId: found.id, channel: "email", direction: "in" });
    expect(reply.byAgent).toBe("lead-researcher");
    await agent.lead.check({
      id: found.id,
      checks: { reachable: true, need: true, fit: true, rules: true },
    });
    expect(await errorCode(agent.lead.convert({ id: found.id }))).toBe("FORBIDDEN");
    expect(
      await errorCode(asAgent(lead.headers).lead.assign({ id: found.id, ownerId: lead.id })),
    ).toBe("FORBIDDEN");
    // Nothing anywhere in the API sends outreach: there is no such procedure to call.
    expect(Object.keys(router.outreach).toSorted()).toEqual(["list", "log", "proof"]);
  });
});

describe("lead briefs", () => {
  it("land in the rep's Inbox, capped per day per workspace", async () => {
    const { rep, other, lead } = await salesTeam();
    await lead.api.sales.updateSettings({ briefDailyCap: 2 });
    expect(await errorCode(rep.api.sales.updateSettings({ briefDailyCap: 50 }))).toBe("FORBIDDEN");
    const oro = await rep.api.lead.create({ name: "Oro Coffee" });
    const acme = await rep.api.lead.create({ name: "Acme" });
    const pooled = await lead.api.lead.create({ name: "Nobody's", ownerId: null });

    // The agent works for the sales lead, who may work every lead.
    const agent = asAgent(lead.headers, "brief-writer");
    expect(
      await errorCode(agent.brief.create({ leadId: pooled.id, summary: "x", body: "x" })),
    ).toBe("PRECONDITION_FAILED");
    const brief = await agent.brief.create({
      leadId: oro.id,
      summary: "Checkout breaks on phones",
      body: "## What we found\n\nTheir shop's checkout fails on small screens.",
    });
    expect(brief).toMatchObject({
      forMember: { id: rep.id },
      byAgent: "brief-writer",
      writtenBy: { id: lead.id },
      doneAt: null,
    });
    await agent.brief.create({ leadId: acme.id, summary: "Second", body: "Second" });
    expect(
      await errorCode(agent.brief.create({ leadId: acme.id, summary: "Third", body: "Third" })),
    ).toBe("TOO_MANY_REQUESTS");

    const inbox = await rep.api.inbox.list();
    expect(inbox.briefs.map((one) => one.summary).toSorted()).toEqual([
      "Checkout breaks on phones",
      "Second",
    ]);
    expect((await other.api.inbox.list()).briefs).toEqual([]);
    expect(await errorCode(other.api.brief.done({ id: brief.id }))).toBe("NOT_FOUND");
    await rep.api.brief.done({ id: brief.id });
    expect((await rep.api.inbox.list()).briefs.map((one) => one.summary)).toEqual(["Second"]);
    expect((await rep.api.lead.get({ id: oro.id })).briefs[0].doneAt).toBeInstanceOf(Date);
  });

  it("holds the cap when agents file at the same moment", async () => {
    const { rep, lead } = await salesTeam();
    await lead.api.sales.updateSettings({ briefDailyCap: 3 });
    const oro = await rep.api.lead.create({ name: "Oro Coffee" });
    const agent = asAgent(lead.headers);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        errorCode(agent.brief.create({ leadId: oro.id, summary: `B${index}`, body: "x" })),
      ),
    );
    expect(results.filter((one) => one === "no error")).toHaveLength(3);
    expect(results.filter((one) => one === "TOO_MANY_REQUESTS")).toHaveLength(5);
  });
});

describe("the sales dashboard", () => {
  it("forecasts against the target from the weighted open deals, and counts the funnel", async () => {
    const { owner, lead, rep } = await salesTeam();
    const year = new Date().getUTCFullYear();
    await owner.target.set({ year, amountMinor: 1_000_000 });
    const oro = await owner.company.create({ name: "Oro" });
    const stage = async (name: string) =>
      (await owner.pipeline.get()).stages.find((one) => one.name === name)!.id;

    // Won and paid this year: $1,000 of revenue.
    const won = await owner.deal.create({ title: "Won", companyId: oro.id, valueMinor: 100_000 });
    await owner.deal.move({ id: won.id, stageId: await stage("Proposal sent") });
    await owner.deal.win({ id: won.id });
    const draft = await owner.invoice.create({
      companyId: oro.id,
      dealId: won.id,
      lines: [{ description: "Work", quantity: 1, unitPriceMinor: 100_000 }],
    });
    await owner.invoice.send({ id: draft.id });
    await owner.payment.record({ invoiceId: draft.id, amountMinor: 100_000 });

    // Open: $2,000 at 50% closing this year, $1,000 at 5% undated, $5,000 closing next year.
    const proposal = await rep.api.deal.create({
      title: "Proposal",
      companyId: oro.id,
      valueMinor: 200_000,
      expectedCloseOn: `${year}-12-31`,
    });
    await rep.api.deal.move({ id: proposal.id, stageId: await stage("Contacted") });
    await rep.api.deal.move({ id: proposal.id, stageId: await stage("Proposal sent") });
    await rep.api.deal.create({ title: "Early", companyId: oro.id, valueMinor: 100_000 });
    await owner.deal.create({
      title: "Next year",
      companyId: oro.id,
      valueMinor: 500_000,
      expectedCloseOn: `${year + 1}-06-30`,
    });
    const lostOne = await owner.deal.create({ title: "Lost", companyId: oro.id });
    const { lostReasons } = await owner.pipeline.get();
    await owner.deal.lose({ id: lostOne.id, lostReasonId: lostReasons[0].id });

    const seen = await lead.api.sales.overview();
    expect(seen.all).toBe(true);
    expect(seen.open).toMatchObject({ count: 3, valueMinor: 800_000 });
    // 100,000 + 5,000 + 25,000 weighted; the forecast leaves out next year's.
    expect(seen.open.weightedMinor).toBe(130_000);
    expect(seen.target).toMatchObject({
      targetMinor: 1_000_000,
      actualMinor: 100_000,
      forecastMinor: 100_000 + 100_000 + 5000,
    });
    expect(seen.closed).toMatchObject({ won: 1, wonValueMinor: 100_000, lost: 1, winRate: 0.5 });
    expect(seen.lostReasons).toEqual([{ name: lostReasons[0].name, count: 1 }]);
    const reached = Object.fromEntries(seen.funnel.map((one) => [one.stage.name, one.reached]));
    // Every deal starts Researched; two reached Proposal sent, one of them won.
    expect(reached).toMatchObject({ Researched: 5, Contacted: 2, "Proposal sent": 2, Won: 1 });
    expect(seen.funnel.find((one) => one.stage.name === "Proposal sent")?.conversion).toBe(0.5);

    // A rep sees only their own deals, and no target.
    const theirs = await rep.api.sales.overview();
    expect(theirs).toMatchObject({ all: false, target: null, open: { count: 2 } });
  });
});
