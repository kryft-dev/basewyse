// Parties (docs/adr/0015-documents-and-signing.md, "Parties"): public details on the company,
// identity and tax numbers in a restricted field behind their own permissions, audited, never
// for clients.
import { partyRestricted } from "@basewyse/db/schema";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);

async function setUp() {
  const team = await agency("Parties");
  const ada = await team.owner.company.create({ name: "Ada Lovelace" });
  const party = await team.owner.party.update({
    id: ada.id,
    kind: "contractor",
    individual: true,
    country: "gb",
    address: "1 Sample Street, Leeds",
    email: "ada@example.com",
  });
  return { ...team, ada, party };
}

describe("parties", () => {
  it("keeps public details on the company, with its country", async () => {
    const { owner, party, ada } = await setUp();
    expect(party).toMatchObject({
      kind: "contractor",
      individual: true,
      country: "GB",
      countryName: "United Kingdom",
    });
    expect(await errorCode(owner.party.update({ id: ada.id, country: "XX" }))).toBe("BAD_REQUEST");
    const contractors = await owner.party.list({ kind: "contractor" });
    expect(contractors.map((one) => one.id)).toEqual([ada.id]);
  });

  it("keeps identity numbers behind their own permission, with a reason, audited", async () => {
    const { owner, join, ada } = await setUp();
    // A reason is required.
    expect(
      await errorCode(
        owner.party.restricted.add({
          companyId: ada.id,
          kind: "identity",
          label: "Passport",
          value: "123456789",
          reason: "",
        }),
      ),
    ).toBe("BAD_REQUEST");
    await owner.party.restricted.add({
      companyId: ada.id,
      kind: "identity",
      label: "Passport",
      value: "123456789",
      reason: "The contractor agreement names it",
    });
    await owner.party.restricted.add({
      companyId: ada.id,
      kind: "tax",
      label: "UTR",
      value: "98765",
      reason: "Withholding statements",
    });

    // COO sees identity and tax; the bookkeeper tax only; a developer and a sales rep nothing.
    const coo = await join("coo", ["coo"]);
    const bookkeeper = await join("books", ["bookkeeper"]);
    const dev = await join("dev", ["developer"]);
    const rep = await join("rep", ["sales_rep"]);
    expect(
      (await coo.api.party.restricted.list({ companyId: ada.id }))
        .map((one) => one.label)
        .toSorted(),
    ).toEqual(["Passport", "UTR"]);
    expect(
      (await bookkeeper.api.party.restricted.list({ companyId: ada.id })).map((one) => one.label),
    ).toEqual(["UTR"]);
    expect(
      await errorCode(
        bookkeeper.api.party.restricted.list({ companyId: ada.id, kind: "identity" }),
      ),
    ).toBe("FORBIDDEN");
    expect(await errorCode(dev.api.party.restricted.list({ companyId: ada.id }))).toBe("FORBIDDEN");
    expect(await errorCode(rep.api.party.restricted.list({ companyId: ada.id }))).toBe("FORBIDDEN");
    expect(
      await errorCode(
        bookkeeper.api.party.restricted.add({
          companyId: ada.id,
          kind: "identity",
          label: "Passport",
          value: "1",
          reason: "Trying",
        }),
      ),
    ).toBe("FORBIDDEN");
    const page = await bookkeeper.api.party.get({ id: ada.id });
    expect(page.restricted).toEqual({ view: ["tax"], manage: ["tax"] });

    // A correction is a new entry; an empty value removes it.
    await owner.party.restricted.add({
      companyId: ada.id,
      kind: "identity",
      label: "Passport",
      value: "",
      reason: "No longer needed",
    });
    expect(await owner.party.restricted.list({ companyId: ada.id, kind: "identity" })).toEqual([]);

    // Every look and every entry is in the audit log.
    const log = await owner.audit.list({ subjectType: "company", subjectId: ada.id });
    expect(log.map((one) => one.action)).toEqual(
      expect.arrayContaining([
        "party.restricted.viewed",
        "party.restricted.recorded",
        "party.restricted.removed",
      ]),
    );
    expect(JSON.stringify(log)).not.toContain("123456789");
    expect(await errorCode(dev.api.audit.list({}))).toBe("FORBIDDEN");
  });

  it("never shows restricted numbers to clients, even by raw query", async () => {
    const { owner, join, ada } = await setUp();
    await owner.party.restricted.add({
      companyId: ada.id,
      kind: "identity",
      label: "Passport",
      value: "123456789",
      reason: "The contractor agreement names it",
    });
    const client = await join("client", "client", ada.id);
    expect(await errorCode(client.api.party.restricted.list({ companyId: ada.id }))).toBe(
      "FORBIDDEN",
    );
    const rows = await database.withWorkspace(
      (await owner.me()).activeWorkspaceId!,
      (tx) => tx.select().from(partyRestricted),
      { membershipId: client.id, client: true, clientCompanyId: ada.id },
    );
    expect(rows).toEqual([]);
    // Nor can anyone change one, the owner of the tables included.
    const changed = await database.db
      .execute(sql`update party_restricted set value = 'x'`)
      .then(() => "no error")
      .catch((error: unknown) =>
        String(
          error instanceof Error && error.cause instanceof Error ? error.cause.message : error,
        ),
      );
    expect(changed).toMatch(/never changed or deleted/);
  });
});

describe("country rules", () => {
  it("shows a UK party's add-ons by where the agency is, as a starter pack", async () => {
    const { owner, ada } = await setUp();
    // With no country in the legal profile, a transfer out of the UK is assumed.
    const uk = await owner.party.countryRules({ country: "GB" });
    expect(uk.rule?.name).toBe("United Kingdom");
    expect(uk.checks.map((one) => one.key)).toEqual(["dpa", "uk_idta"]);
    expect(uk.disclaimer).toMatch(/not legal advice/);
    expect(uk.rule?.personalFieldsRestricted).toContain("Passport or ID number");
    const us = await owner.party.countryRules({ country: "US" });
    expect(us.checks.map((one) => one.key)).toEqual(["service_provider_terms"]);
    const pk = await owner.party.countryRules({ country: "PK" });
    expect(pk.checks).toEqual([]);
    const fr = await owner.party.countryRules({ country: "FR" });
    expect(fr.checks.map((one) => one.key)).toEqual(["dpa", "eu_scc"]);
    expect(await owner.party.countryRules({ country: "BR" })).toMatchObject({
      rule: null,
      checks: [],
    });
    expect(ada.id).toBeTruthy();
  });
});
