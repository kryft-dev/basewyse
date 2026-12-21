// Proposals (CONTEXT.md: Proposal; docs/adr/0015): a document made from a deal that becomes the
// SOW, whose signing wins the deal.
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, errorCode } from "./harness.ts";

afterAll(closeAll);

describe("proposals", () => {
  it("are written from a deal, become the SOW, and its signing wins the deal", async () => {
    const { owner, join } = await agency("Proposals");
    await owner.template.addStarters({ keys: ["sow"] });
    const rep = await join("rep", ["sales_rep"]);
    const oro = await owner.company.create({ name: "Oro" });
    const deal = await rep.api.deal.create({
      companyId: oro.id,
      title: "New website",
      valueMinor: 1_200_000,
      currency: "USD",
    });

    const proposal = await rep.api.document.fromDeal({ dealId: deal.id });
    expect(proposal).toMatchObject({
      kind: "proposal",
      title: "Proposal: New website",
      winsDeal: false,
    });
    expect(proposal.values.fee).toEqual({ amountMinor: 1_200_000, currency: "USD" });
    expect(proposal.values["project-name"]).toBe("New website");
    expect(proposal.values.client).toBe(oro.id);
    // A rep writes proposals but does not send them, nor make other documents.
    expect(await errorCode(rep.api.document.send({ id: proposal.id }))).toBe("FORBIDDEN");
    expect(await errorCode(rep.api.document.toSow({ id: proposal.id }))).toBe("FORBIDDEN");

    const sow = await owner.document.toSow({ id: proposal.id });
    expect(sow).toMatchObject({
      id: proposal.id,
      kind: "sow",
      title: "Statement of work: New website",
      winsDeal: true,
    });
    await owner.document.update({
      id: sow.id,
      fields: { scope: "A site", deliverables: "Pages", "effective-date": "2026-12-04" },
    });
    await owner.document.uploadSigned({
      id: sow.id,
      file: new File(["%PDF-1.4 signed"], "sow.pdf"),
    });
    const won = await owner.deal.get({ id: deal.id });
    expect(won.outcome).toBe("won");
    expect(won.closedReason).toBe("Signed: Statement of work: New website");
    // The deal's documents are listed with it.
    expect((await rep.api.document.list({ dealId: deal.id })).map((one) => one.id)).toEqual([
      sow.id,
    ]);
  }, 60_000);

  it("keeps a sent proposal and makes a new SOW from it", async () => {
    const { owner } = await agency("Sent proposal");
    await owner.template.addStarters({ keys: ["sow"] });
    const oro = await owner.company.create({ name: "Oro" });
    const deal = await owner.deal.create({
      companyId: oro.id,
      title: "App",
      valueMinor: 500_000,
      currency: "EUR",
    });
    const proposal = await owner.document.fromDeal({ dealId: deal.id });
    await owner.document.update({
      id: proposal.id,
      fields: { scope: "An app", deliverables: "Builds", "effective-date": "2026-12-04" },
    });
    await owner.document.send({ id: proposal.id });
    const sow = await owner.document.toSow({ id: proposal.id });
    expect(sow.id).not.toBe(proposal.id);
    expect(sow).toMatchObject({ kind: "sow", status: "draft", winsDeal: true });
    expect(sow.values.scope).toBe("An app");
    expect((await owner.document.get({ id: proposal.id })).kind).toBe("proposal");
  }, 60_000);
});
