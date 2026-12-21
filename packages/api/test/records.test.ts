// Records (docs/adr/0015-documents-and-signing.md, "Records"): the dated legal profile templates
// read, statutory files under their own names, numbered resolutions, acknowledged policies.
import { recordFact } from "@basewyse/db/schema";
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { agency, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);

describe("the legal profile", () => {
  it("keeps dated history, and templates read the facts as they stood on the document's date", async () => {
    const { owner } = await agency("Records");
    await owner.records.profile.set({
      key: "name",
      category: "identity",
      value: "Example Agency LLP",
      validFrom: "2025-01-01",
    });
    await owner.records.profile.set({
      key: "registered_office",
      category: "address",
      value: { street: "1 Old Road", city: "Lahore", country: "Pakistan" },
      validFrom: "2025-01-01",
    });
    await owner.records.profile.set({
      key: "registered_office",
      category: "address",
      value: { street: "2 New Road", city: "Lahore", country: "Pakistan" },
      validFrom: "2026-06-01",
      note: "Moved",
    });
    const now = await owner.records.profile.get({});
    expect(now.country).toBe("PK");
    expect(now.facts).toMatchObject({
      name: "Example Agency LLP",
      registered_office: { street: "2 New Road" },
    });
    expect(now.history.filter((one) => one.key === "registered_office")).toHaveLength(2);
    const before = await owner.records.profile.get({ on: "2026-01-01" });
    expect(before.facts).toMatchObject({ registered_office: { street: "1 Old Road" } });

    // A document dated before the move renders the old address; the agency's country changes
    // which transfer agreement a UK party needs.
    const [msa] = await owner.template.addStarters({ keys: ["msa"] });
    const oro = await owner.company.create({ name: "Oro" });
    await owner.party.update({ id: oro.id, country: "GB" });
    const doc = await owner.document.create({
      templateVersionId: msa.latestVersionId,
      companyId: oro.id,
      fields: { "effective-date": "2026-01-01", "governing-law": "England" },
    });
    await owner.document.update({ id: doc.id, effectiveOn: "2026-01-01" });
    const page = await owner.document.get({ id: doc.id });
    expect(page.checklist.map((one) => one.key)).toEqual(["dpa", "uk_idta"]);
    expect(page.checklist.every((one) => !one.satisfied)).toBe(true);

    // Facts are history: never rewritten.
    const changed = await database.db
      .update(recordFact)
      .set({ note: "x" })
      .then(() => "no error")
      .catch((error: unknown) =>
        String(
          error instanceof Error && error.cause instanceof Error ? error.cause.message : error,
        ),
      );
    expect(changed).toMatch(/never changed or deleted/);
  }, 60_000);

  it("is for records.view and records.manage only", async () => {
    const { owner, join } = await agency("Who records");
    const dev = await join("dev", ["developer"]);
    const cfo = await join("cfo", ["cfo"]);
    expect(await errorCode(dev.api.records.profile.get({}))).toBe("FORBIDDEN");
    expect(
      await errorCode(
        cfo.api.records.profile.set({ key: "name", value: "X", validFrom: "2026-01-01" }),
      ),
    ).toBe("FORBIDDEN");
    const coo = await join("coo", ["coo"]);
    await coo.api.records.profile.set({
      key: "tax.ntn",
      category: "tax",
      value: "1234567-8",
      validFrom: "2026-01-01",
    });
    expect((await owner.records.profile.get({})).current.map((one) => one.key)).toContain(
      "tax.ntn",
    );
  });
});

describe("statutory records, resolutions and policies", () => {
  it("files records under their original name with a hash, and never deletes them", async () => {
    const { owner } = await agency("Files");
    const bytes = new TextEncoder().encode("%PDF-1.4 certificate");
    const filed = await owner.records.files.upload({
      file: new File([bytes], "NTN-certificate 2026.pdf", { type: "application/pdf" }),
      title: "NTN certificate",
      category: "tax",
      authority: "FBR",
      reference: "ABC-1",
      issuedOn: "2026-02-01",
      factKeys: ["tax.ntn"],
    });
    expect(filed).toMatchObject({
      fileName: "NTN-certificate 2026.pdf",
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    const back = await owner.records.files.download({ id: filed.id });
    expect(back.name).toBe("NTN-certificate 2026.pdf");
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes);
    await owner.records.files.archive({ id: filed.id, archived: true });
    expect(await owner.records.files.list({ archived: false })).toEqual([]);
    expect((await owner.records.files.list({ archived: true })).map((one) => one.id)).toEqual([
      filed.id,
    ]);
  });

  it("numbers resolutions in order and links them to what they authorise", async () => {
    const { owner } = await agency("Resolutions");
    const oro = await owner.company.create({ name: "Oro" });
    const deal = await owner.deal.create({
      companyId: oro.id,
      title: "Big job",
      valueMinor: 0,
      currency: "USD",
    });
    const first = await owner.records.resolutions.create({
      title: "Open a bank account",
      passedOn: "2026-01-10",
      links: [{ kind: "note", note: "Any partner may sign alone" }],
    });
    const second = await owner.records.resolutions.create({
      title: "Take the big job",
      passedOn: "2026-02-10",
      links: [{ kind: "deal", targetId: deal.id }],
    });
    expect([first.number, second.number]).toEqual([1, 2]);
    expect(second.links[0]).toMatchObject({ kind: "deal", label: "Big job" });
    expect(
      await errorCode(
        owner.records.resolutions.create({
          title: "Bad",
          passedOn: "2026-02-10",
          links: [{ kind: "deal", targetId: crypto.randomUUID() }],
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("versions policies that each member acknowledges", async () => {
    const { owner, join } = await agency("Policies");
    const dev = await join("dev", ["developer"]);
    const v1 = await owner.records.policies.publish({
      key: "security",
      title: "Security",
      body: "Use a password manager.",
      effectiveOn: "2026-01-01",
    });
    await dev.api.records.policies.acknowledge({ versionId: v1.id });
    expect((await dev.api.records.policies.list())[0]?.current?.acknowledged).toBe(true);
    // Developers do not see who else acknowledged; records.view does.
    expect((await dev.api.records.policies.list())[0]?.current?.acknowledgedBy).toEqual([]);
    expect((await owner.records.policies.list())[0]?.current?.acknowledgedBy).toHaveLength(1);
    // A new version is acknowledged afresh.
    const v2 = await owner.records.policies.publish({
      key: "security",
      title: "Security",
      body: "Use a password manager and 2FA.",
      effectiveOn: "2026-06-01",
    });
    expect(v2.version).toBe(2);
    expect((await dev.api.records.policies.list())[0]?.current?.acknowledged).toBe(false);
    expect(
      await errorCode(
        dev.api.records.policies.publish({
          key: "x",
          title: "X",
          body: "Y",
          effectiveOn: "2026-01-01",
        }),
      ),
    ).toBe("FORBIDDEN");
  });
});
