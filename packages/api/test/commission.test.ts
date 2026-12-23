// Commission from net receipts (docs/adr/0017-sales-and-outreach.md).
import { commissionAttributionDecision } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { share, tierFor } from "../src/commission.ts";
import { AGENT_HEADER } from "../src/index.ts";
import { agency, clientFor, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * A Pakistani agency (books in PKR) with a rep on a pay rule, a referrer, and a won $1,000 deal
 * invoiced in USD, booked at 280.
 */
async function wonDeal() {
  const team = await agency();
  const { owner } = team;
  await owner.finance.setup({ baseCurrency: "PKR", reportingCurrency: "USD" });
  await owner.fx.set({ currency: "USD", on: day(-60), rate: "280" });
  const rep = await team.join("rafi", ["sales_rep"]);
  const other = await team.join("ola", ["sales_rep"]);
  const salesLead = await team.join("lea", ["sales_lead"]);
  const cfo = await team.join("cfo", ["cfo"]);
  const referrer = await team.join("ref", ["developer"]);

  // 5% on deals up to PKR 100,000, 10% above; touches must fall in the 90 days before the win.
  await cfo.api.commission.setRule({
    memberId: rep.id,
    startsOn: day(-365),
    tiers: [
      { upToMinor: 10_000_000, basisPoints: 500 },
      { upToMinor: null, basisPoints: 1000 },
    ],
    attributionDays: 90,
  });
  await cfo.api.commission.setRule({
    memberId: referrer.id,
    startsOn: day(-365),
    tiers: [{ upToMinor: null, basisPoints: 0 }],
    referrerBasisPoints: 200,
  });

  const found = await rep.api.lead.create({ name: "Oro Coffee" });
  await rep.api.outreach.log({
    leadId: found.id,
    channel: "email",
    direction: "out",
    happenedAt: new Date(Date.now() - 10 * 86_400_000),
  });
  await rep.api.lead.check({
    id: found.id,
    checks: { reachable: true, need: true, fit: true, rules: true },
  });
  const { deal } = await rep.api.lead.convert({
    id: found.id,
    valueMinor: 100_000,
    currency: "USD",
  });
  await owner.deal.update({ id: deal.id, referrerId: referrer.id });
  await salesLead.api.deal.win({ id: deal.id, reason: "Fast reply" });

  const draft = await owner.invoice.create({
    companyId: deal.company.id,
    dealId: deal.id,
    currency: "USD",
    lines: [{ description: "Shop", quantity: 1, unitPriceMinor: 100_000 }],
  });
  await owner.invoice.send({ id: draft.id, issuedOn: day(-5) });
  return { ...team, rep, other, salesLead, cfo, referrer, deal, invoiceId: draft.id };
}

describe("the maths", () => {
  it("picks the first tier a value fits, and rounds a share to the nearest unit", () => {
    const tiers = [
      { upToMinor: 100, basisPoints: 500 },
      { upToMinor: null, basisPoints: 1000 },
    ];
    expect(tierFor(tiers, 100)?.basisPoints).toBe(500);
    expect(tierFor(tiers, 101)?.basisPoints).toBe(1000);
    expect(share(24_514_000, 1000)).toBe(2_451_400);
    expect(share(15, 1000)).toBe(2);
  });
});

describe("commission", () => {
  it("allocates a partner's partial payments to the chosen job or the project's won deal", async () => {
    const { owner, join } = await agency();
    const shopRep = await join("shop-rep", ["sales_rep"]);
    const appRep = await join("app-rep", ["sales_rep"]);
    await owner.commission.setRule({
      memberId: shopRep.id,
      startsOn: day(-10),
      tiers: [{ upToMinor: null, basisPoints: 500 }],
    });
    await owner.commission.setRule({
      memberId: appRep.id,
      startsOn: day(-10),
      tiers: [{ upToMinor: null, basisPoints: 1000 }],
    });
    const studio = await owner.company.create({ name: "Partner Studio" });
    const { sources } = await owner.source.list();
    const saved = await owner.source.save({
      sources: [
        ...sources.map(({ id, name, kind }) => ({ id, name, kind })),
        { name: studio.name, kind: "partner", companyId: studio.id },
      ],
    });
    const partner = saved.sources.find((one) => one.kind === "partner")!;
    const shop = await owner.deal.create({
      title: "Shop",
      sourceId: partner.id,
      ownerId: shopRep.id,
    });
    const app = await owner.deal.create({
      title: "App",
      sourceId: partner.id,
      ownerId: appRep.id,
    });
    const won = await owner.deal.win({ id: shop.id, project: { mode: "create" } });
    await owner.deal.win({ id: app.id });
    const projectId = won.project!.id;
    expect(
      (await owner.invoice.dealOptions({ companyId: studio.id })).deals.map((one) => one.id),
    ).toEqual([app.id, shop.id]);

    const input = {
      companyId: studio.id,
      lines: [{ description: "Partner work", quantity: 1, unitPriceMinor: 10_000 }],
    };
    const linked = await owner.invoice.create({ ...input, projectId, dealId: shop.id });
    expect((await owner.invoice.update({ id: linked.id, dealId: app.id })).deal?.id).toBe(app.id);
    const fallback = await owner.invoice.create({ ...input, projectId });
    const unlinked = await owner.invoice.create(input);
    expect(fallback.deal).toBeNull();
    expect(unlinked.deal).toBeNull();

    async function payPart(invoiceId: string) {
      await owner.invoice.send({ id: invoiceId });
      const page = await owner.payment.record({
        invoiceId,
        amountMinor: 4000,
        receivedOn: day(0),
        legs: [{ kind: "platform_fee", currency: "USD", amountMinor: 500 }],
      });
      expect(page.state).toBe("partly_paid");
      return { paymentId: page.payments[0].id };
    }

    const explicitPayment = await payPart(linked.id);
    expect(await errorCode(owner.invoice.update({ id: linked.id, dealId: shop.id }))).toBe(
      "CONFLICT",
    );
    expect((await owner.commission.statement(explicitPayment)).lines).toEqual([
      expect.objectContaining({
        deal: { id: app.id, title: app.title },
        member: expect.objectContaining({ id: appRep.id }),
        netBaseMinor: 3500,
        amountMinor: 350,
      }),
    ]);
    const fallbackPayment = await payPart(fallback.id);
    expect((await owner.commission.statement(fallbackPayment)).lines).toEqual([
      expect.objectContaining({
        deal: { id: shop.id, title: shop.title },
        member: expect.objectContaining({ id: shopRep.id }),
        netBaseMinor: 3500,
        amountMinor: 175,
      }),
    ]);
    const unlinkedPayment = await payPart(unlinked.id);
    expect((await owner.commission.statement(unlinkedPayment)).lines).toEqual([]);
    expect(await errorCode(shopRep.api.commission.statement(unlinkedPayment))).toBe("NOT_FOUND");
  });

  it("accrues from the net of a multi-leg payment, by deal tier, with the referrer's share", async () => {
    const { owner, rep, referrer, invoiceId } = await wonDeal();
    // Withheld, the platform's cut, a withdrawal fee, converted at 282, a bank fee.
    const page = await owner.payment.record({
      invoiceId,
      amountMinor: 100_000,
      receivedOn: day(-1),
      route: "Platform → Wallet → Bank",
      legs: [
        { kind: "withholding", currency: "USD", amountMinor: 3000 },
        { kind: "platform_fee", currency: "USD", amountMinor: 9700 },
        { kind: "withdrawal_fee", currency: "USD", amountMinor: 300 },
        { kind: "conversion", toCurrency: "PKR", toMinor: 24_534_000 },
        { kind: "transfer_fee", currency: "PKR", amountMinor: 20_000 },
      ],
      net: { currency: "PKR", amountMinor: 24_514_000 },
    });
    const paymentId = page.payments[0].id;

    // The deal is worth PKR 280,000 at 280, so the 10% tier; 10% of the PKR 245,140 that landed.
    const theirs = await rep.api.commission.statement({ paymentId });
    expect(theirs.currency).toBe("PKR");
    expect(theirs.lines).toEqual([
      expect.objectContaining({
        kind: "rep",
        member: expect.objectContaining({ id: rep.id }),
        netBaseMinor: 24_514_000,
        basisPoints: 1000,
        amountMinor: 2_451_400,
        attributed: true,
        attributionException: null,
      }),
    ]);
    const referred = await referrer.api.commission.statement({ paymentId });
    expect(referred.lines).toEqual([
      expect.objectContaining({ kind: "referrer", basisPoints: 200, amountMinor: 490_280 }),
    ]);

    const overview = await rep.api.commission.overview();
    expect(overview.members).toEqual([
      expect.objectContaining({ earnedMinor: 2_451_400, expectedMinor: 0 }),
    ]);
  });

  it("shows each rep only their own; the sales lead and the CFO see everyone's", async () => {
    const { owner, rep, other, salesLead, cfo, invoiceId } = await wonDeal();
    const page = await owner.payment.record({
      invoiceId,
      amountMinor: 50_000,
      receivedOn: day(-1),
    });
    const paymentId = page.payments[0].id;
    // A second deal of Ola's, still open, gives her expected commission once she has a rule.
    await cfo.api.commission.setRule({
      memberId: other.id,
      startsOn: day(-30),
      tiers: [{ upToMinor: null, basisPoints: 1000 }],
    });
    const acme = await owner.company.create({ name: "Acme" });
    const hers = await other.api.deal.create({
      title: "Acme app",
      companyId: acme.id,
      valueMinor: 1_000_000,
      currency: "PKR",
    });

    expect(await errorCode(other.api.commission.statement({ paymentId }))).toBe("NOT_FOUND");
    const olas = await other.api.commission.overview();
    expect(olas.all).toBe(false);
    expect(olas.lines).toEqual([]);
    // Researched is 5% likely: PKR 10,000 weighted to 500, 10% of that.
    expect(olas.expected).toEqual([
      expect.objectContaining({
        deal: expect.objectContaining({ id: hers.id }),
        expectedMinor: 5000,
      }),
    ]);
    expect((await other.api.commission.rules()).rules.map((one) => one.member.id)).toEqual([
      other.id,
    ]);

    for (const who of [salesLead, cfo]) {
      const everyone = await who.api.commission.overview();
      expect(everyone.all).toBe(true);
      expect(everyone.members.some((one) => one.member.id === rep.id)).toBe(true);
      expect(everyone.members.some((one) => one.member.id === other.id)).toBe(true);
    }
    // Only payrule.manage sets rules.
    expect(
      await errorCode(
        salesLead.api.commission.setRule({
          memberId: rep.id,
          startsOn: day(0),
          tiers: [{ upToMinor: null, basisPoints: 5000 }],
        }),
      ),
    ).toBe("FORBIDDEN");
    expect(
      await errorCode(
        rep.api.commission.setRule({
          memberId: rep.id,
          startsOn: day(0),
          tiers: [{ upToMinor: null, basisPoints: 5000 }],
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  it("reviews a missing touch with an owner-only exception and auditable corrections", async () => {
    const team = await agency();
    const rep = await team.join("rafi", ["sales_rep"]);
    const cfo = await team.join("cfo", ["cfo"]);
    await team.owner.commission.setRule({
      memberId: rep.id,
      startsOn: day(-365),
      tiers: [{ upToMinor: null, basisPoints: 1000 }],
      attributionDays: 30,
    });
    // A deal they own, but never touched.
    const mine = await team.owner.deal.create({
      title: "Shop",
      companyName: "Oro",
      ownerId: rep.id,
      valueMinor: 100_000,
    });
    await team.owner.deal.win({ id: mine.id });
    const draft = await team.owner.invoice.create({
      companyId: mine.company.id,
      dealId: mine.id,
      lines: [{ description: "Shop", quantity: 1, unitPriceMinor: 100_000 }],
    });
    await team.owner.invoice.send({ id: draft.id, issuedOn: day(-2) });
    const firstPage = await team.owner.payment.record({
      invoiceId: draft.id,
      amountMinor: 70_000,
      receivedOn: day(0),
    });
    const paymentId = firstPage.payments[0].id;
    const read = () => rep.api.commission.statement({ paymentId });
    expect(await read()).toMatchObject({
      canOverrideAttribution: false,
      lines: [{ attributed: false, amountMinor: 0, note: expect.stringContaining("30 days") }],
    });
    const target = { dealId: mine.id, memberId: rep.id };
    const input = {
      ...target,
      action: "grant" as const,
      reason: "Reviewed the original introduction.",
      expectedId: null,
    };
    const ownerAgentHeaders = new Headers(team.ownerHeaders);
    ownerAgentHeaders.set(AGENT_HEADER, "sales-assistant");
    for (const actor of [rep.api, cfo.api, clientFor(ownerAgentHeaders)]) {
      expect(await errorCode(actor.commission.setAttributionException(input))).toBe("FORBIDDEN");
      expect(await errorCode(actor.commission.attributionHistory(target))).toBe("FORBIDDEN");
    }
    const other = await agency();
    expect(await errorCode(other.owner.commission.setAttributionException(input))).toBe(
      "NOT_FOUND",
    );
    expect(await errorCode(other.owner.commission.attributionHistory(target))).toBe("NOT_FOUND");
    expect(
      await errorCode(team.owner.commission.setAttributionException({ ...input, reason: "  " })),
    ).toBe("BAD_REQUEST");

    const granted = await team.owner.commission.setAttributionException(input);
    expect(granted).toMatchObject({
      ...target,
      owner: { id: team.ownerId },
      reason: input.reason,
      recordedAt: expect.stringMatching(/Z$/),
    });
    expect(await errorCode(team.owner.commission.setAttributionException(input))).toBe("CONFLICT");

    await team.owner.payment.record({
      invoiceId: draft.id,
      amountMinor: 30_000,
      receivedOn: day(0),
    });
    const line = {
      attributed: true,
      amountMinor: 7000,
      attributionException: { ...granted, applied: true },
    };
    for (const statement of await Promise.all([read(), read(), read()])) {
      expect(statement.lines).toHaveLength(1);
      expect(statement.lines[0]).toMatchObject(line);
    }
    const overview = await team.owner.commission.overview({ year: Number(day(0).slice(0, 4)) });
    expect(overview.canOverrideAttribution).toBe(true);
    expect(overview.lines).toHaveLength(2);
    expect(overview.members).toMatchObject([{ earnedMinor: 10_000, unattributedCount: 0 }]);

    const corrected = await team.owner.commission.setAttributionException({
      ...input,
      expectedId: granted.id,
      reason: "Confirmed the rep led the original client introduction.",
    });
    expect((await read()).lines[0]).toMatchObject({
      amountMinor: 7000,
      attributionException: { ...corrected, applied: true },
    });
    const revoked = await team.owner.commission.setAttributionException({
      ...input,
      expectedId: corrected.id,
      action: "revoke",
      reason: "The client confirmed a different introduction.",
    });
    expect((await read()).lines[0]).toMatchObject({
      attributed: false,
      amountMinor: 0,
      attributionException: { ...revoked, applied: false },
    });
    expect(await team.owner.commission.attributionHistory(target)).toEqual({
      decisions: [revoked, corrected, granted],
    });
    await expect(
      database.withWorkspace(
        team.ws.id,
        (tx) =>
          tx
            .update(commissionAttributionDecision)
            .set({ reason: "Rewritten" })
            .where(eq(commissionAttributionDecision.id, granted.id)),
        { membershipId: team.ownerId },
      ),
    ).rejects.toThrow();
    expect(await rep.api.outreach.list({ dealId: mine.id })).toEqual([]);
  });

  it("starts a new rule the day after the old one ends, and never before it", async () => {
    const team = await agency();
    const rep = await team.join("rafi", ["sales_rep"]);
    const first = { upToMinor: null, basisPoints: 500 };
    await team.owner.commission.setRule({ memberId: rep.id, startsOn: day(-10), tiers: [first] });
    expect(
      await errorCode(
        team.owner.commission.setRule({ memberId: rep.id, startsOn: day(-20), tiers: [first] }),
      ),
    ).toBe("CONFLICT");
    await team.owner.commission.setRule({
      memberId: rep.id,
      startsOn: day(0),
      tiers: [{ upToMinor: null, basisPoints: 800 }],
    });
    const { rules } = await rep.api.commission.rules();
    expect(rules.map((one) => [one.startsOn, one.endsOn])).toEqual([
      [day(-10), day(-1)],
      [day(0), null],
    ]);
  });
});
