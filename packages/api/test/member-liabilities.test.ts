import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, errorCode } from "./harness.ts";

afterAll(closeAll);

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const mappingFor = (id: string, memberId: string | null) => ({
  id,
  memberId,
  expectedMemberId: null,
  reason: "Historic balance",
});

describe("member liability mapping", () => {
  it("previews unmatched balances, audits corrections, and keeps postings intact", async () => {
    const { owner, join } = await agency();
    const alice = await join("alice", ["developer"]);
    const bob = await join("bob", ["developer"]);
    const expense = await owner.ledger.accounts.create({ path: "Expenses:Hosting" });
    const historical = await owner.ledger.accounts.create({ path: "Liabilities:Old books" });
    const postCredit = (postedOn: string, minor: number) =>
      owner.ledger.post({
        postedOn,
        memo: "Historical liability",
        lines: [
          { accountId: expense.id, currency: "USD", amountMinor: minor },
          { accountId: historical.id, currency: "USD", amountMinor: -minor },
        ],
      });
    await postCredit("2019-12-26", 300);
    const posting = await postCredit("2020-01-03", 600);
    await postCredit("2020-01-04", 150);
    await owner.ledger.accounts.update({ id: historical.id, archived: true });
    expect((await owner.ledger.accounts.memberLiabilities()).accounts).toContainEqual({
      id: historical.id,
      path: historical.path,
      name: historical.name,
      canMap: true,
      archived: true,
      minor: 1050,
      amounts: [{ currency: "USD", minor: 1050 }],
      memberId: null,
    });
    expect((await owner.report.overview()).owedToMembersMinor).toBe(0);

    const first = {
      id: historical.id,
      memberId: alice.id,
      expectedMemberId: null,
      reason: "Opening balance from the old books",
    };
    await owner.ledger.accounts.mapMember(first);
    await owner.ledger.accounts.mapMember(first);
    expect((await owner.report.people()).owedToMembers).toEqual([
      { memberId: alice.id, name: "alice", minor: 1050 },
    ]);
    expect((await owner.report.overview({ asOf: "2020-01-03" })).owedToMembersMinor).toBe(900);
    expect((await owner.report.overview()).owedToMembersMinor).toBe(1050);

    const correction = { ...first, memberId: bob.id, reason: "Corrected from the signed records" };
    expect(await errorCode(owner.ledger.accounts.mapMember(correction))).toBe("CONFLICT");
    await owner.ledger.accounts.mapMember({ ...correction, expectedMemberId: alice.id });
    await owner.member.remove({ id: bob.id });
    expect((await owner.ledger.accounts.memberLiabilities()).members).toContainEqual(
      expect.objectContaining({ id: bob.id, name: "bob", removed: true }),
    );
    expect((await owner.report.people()).owedToMembers).toEqual([
      { memberId: bob.id, name: "bob", minor: 1050 },
    ]);
    await owner.ledger.accounts.mapMember({
      id: historical.id,
      memberId: null,
      expectedMemberId: bob.id,
      reason: "Needs further reconciliation",
    });
    expect(await owner.ledger.accounts.memberMappingHistory({ id: historical.id })).toEqual([
      expect.objectContaining({
        memberId: null,
        previousMemberId: bob.id,
        reason: "Needs further reconciliation",
      }),
      expect.objectContaining({
        memberId: bob.id,
        previousMemberId: alice.id,
        reason: correction.reason,
      }),
      expect.objectContaining({ memberId: alice.id, previousMemberId: null, reason: first.reason }),
    ]);
    expect((await owner.report.people()).owedToMembers).toEqual([]);
    expect((await owner.report.overview()).owedToMembersMinor).toBe(0);
    expect(await owner.ledger.entries.get({ id: posting.id })).toEqual(posting);
  });

  it("reconciles imported and expense claim balances once per member across reimbursement", async () => {
    const { owner, join } = await agency();
    const member = await join("designer", ["developer"]);
    const bookkeeper = await join("keeper", ["bookkeeper"]);
    const tools = await owner.ledger.accounts.create({ path: "Expenses:Tools" });
    await owner.ledger.import.journal({
      files: [
        {
          name: "main.ledger",
          text: "2020-04-05 Opening balance\n    Expenses:Tools  2.50 USD\n    Liabilities:Old advance\n",
        },
      ],
      main: "main.ledger",
    });
    const preview = await owner.ledger.accounts.memberLiabilities();
    const imported = preview.accounts.find(
      (account) => account.path === "Liabilities:Old advance",
    )!;
    expect(imported).toMatchObject({ minor: 250, memberId: null, canMap: true });
    await owner.ledger.accounts.mapMember({
      id: imported.id,
      memberId: member.id,
      expectedMemberId: null,
      reason: "Old agency advance",
    });
    const claim = await member.api.expense.submit({
      spentOn: day(-3),
      vendor: "Supply Co",
      currency: "USD",
      totalMinor: 500,
      receipt: new File(["%PDF-1.4 receipt"], "receipt.pdf", { type: "application/pdf" }),
    });
    await owner.expense.approve({ id: claim.id, accountId: tools.id });
    const due = (await owner.ledger.accounts.memberLiabilities()).accounts.find(
      (account) => !account.canMap && account.memberId === member.id,
    )!;
    expect(due).toMatchObject({ minor: 500 });
    expect(
      await errorCode(
        owner.ledger.accounts.mapMember({
          id: due.id,
          memberId: null,
          expectedMemberId: member.id,
          reason: "Do not change a claim's posting account",
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect((await bookkeeper.api.report.people()).owedToMembers).toEqual([
      { memberId: member.id, name: "designer", minor: 750 },
    ]);
    expect((await owner.report.overview()).owedToMembersMinor).toBe(750);
    expect((await bookkeeper.api.expense.reimburse({ id: claim.id })).status).toBe("reimbursed");
    expect((await owner.report.people()).owedToMembers).toEqual([
      { memberId: member.id, name: "designer", minor: 250 },
    ]);
    expect(await owner.report.overview()).toMatchObject({
      owedToMembersMinor: 250,
      owedByUsMinor: 0,
    });
    const chart = await owner.ledger.accounts.list();
    expect(chart.find((account) => account.id === due.id)?.baseMinor).toBe(0);
    expect(chart.find((account) => account.id === imported.id)?.baseMinor).toBe(-250);
  });

  it("checks permission, workspace, account type and active team membership", async () => {
    const { owner, join } = await agency();
    const other = await agency("Another workspace");
    const member = await join("designer", ["developer"]);
    const gone = await join("former", ["developer"]);
    const manager = await join("chart-manager", ["cfo"]);
    const role = (await owner.role.list()).find((one) => one.preset === "cfo")!;
    await owner.role.update({ id: role.id, permissions: ["ledger.accounts.manage"] });
    await owner.member.remove({ id: gone.id });

    await owner.ledger.accounts.seed({});
    const company = await owner.company.create({ name: "Client company" });
    const client = await join("client-contact", "client", company.id);
    const foreign = await other.owner.ledger.accounts.create({ path: "Liabilities:Foreign" });
    const local = await owner.ledger.accounts.create({ path: "Liabilities:Local" });
    const equity = await owner.ledger.accounts.create({ path: "Equity:Private", sensitive: false });
    const confidential = await owner.ledger.accounts.create({
      path: "Liabilities:Sensitive",
      sensitive: true,
    });
    const tradePayable = (await owner.ledger.accounts.list()).find(
      (account) => account.code === "payable",
    )!;
    const mapping = mappingFor(local.id, member.id);
    expect(await errorCode(member.api.ledger.accounts.memberLiabilities())).toBe("FORBIDDEN");
    expect(await errorCode(member.api.ledger.accounts.mapMember(mapping))).toBe("FORBIDDEN");
    expect(await errorCode(client.api.ledger.accounts.memberLiabilities())).toBe("FORBIDDEN");
    expect(await errorCode(client.api.ledger.accounts.mapMember(mapping))).toBe("FORBIDDEN");
    expect(
      await errorCode(manager.api.ledger.accounts.mapMember(mappingFor(local.id, other.ownerId))),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(manager.api.ledger.accounts.mapMember(mappingFor(local.id, gone.id))),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(manager.api.ledger.accounts.mapMember(mappingFor(local.id, client.id))),
    ).toBe("BAD_REQUEST");
    for (const account of [foreign, equity, confidential, tradePayable]) {
      expect(
        await errorCode(manager.api.ledger.accounts.mapMember(mappingFor(account.id, member.id))),
      ).toBe("NOT_FOUND");
      expect(
        await errorCode(manager.api.ledger.accounts.memberMappingHistory({ id: account.id })),
      ).toBe("NOT_FOUND");
    }
    expect(
      (await manager.api.ledger.accounts.memberLiabilities()).accounts.map((row) => row.id),
    ).toEqual([local.id]);
    await manager.api.ledger.accounts.mapMember(mapping);
    expect(await manager.api.ledger.accounts.memberMappingHistory({ id: local.id })).toEqual([
      expect.objectContaining({
        memberId: member.id,
        changedBy: { id: manager.id, name: "chart-manager" },
      }),
    ]);
    expect(await errorCode(manager.api.audit.list({ subjectId: local.id }))).toBe("FORBIDDEN");
  });

  it("keeps private and mixed equity payouts out of a bookkeeper's People report", async () => {
    const { owner, join } = await agency();
    const reader = await join("keeper", ["bookkeeper"]);
    const imported = await owner.ledger.import.journal({
      files: [
        {
          name: "main.ledger",
          text: `2020-07-05 Member | Reimbursed supplies
    ; source: payout
    Liabilities:Member expenses  2.50 USD
    Assets:Checking

2020-07-06 Partner | Private mixed payout
    ; source: payout
    Liabilities:Member expenses  1.00 USD
    Equity:Partner draws  6.00 USD
    Assets:Checking

2021-07-05 Member | Following year
    ; source: payout
    Liabilities:Member expenses  3.50 USD
    Assets:Checking
`,
        },
      ],
    });
    expect(imported).toMatchObject({ posted: 3, problems: [] });
    expect((await reader.api.report.people({ year: 2020 })).payouts).toEqual([
      { on: "2020-07-05", payee: "Member", memo: "Reimbursed supplies", minor: 250 },
    ]);
    expect((await owner.report.people({ year: 2020 })).payouts).toContainEqual({
      on: "2020-07-06",
      payee: "Partner",
      memo: "Private mixed payout",
      minor: 700,
    });
  });
});
