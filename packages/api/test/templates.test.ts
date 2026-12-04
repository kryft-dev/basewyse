// Templates (docs/adr/0015-documents-and-signing.md): starters, frozen versions, Typst rendering.
import { templateVersion } from "@basewyse/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { STARTER_TEMPLATES } from "../src/starters/index.ts";
import { agency, closeAll, database, errorCode } from "./harness.ts";

afterAll(closeAll);

/** The database's own message behind a failed query. */
const causeOf = (error: unknown) => {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return cause instanceof Error ? cause.message : String(cause);
};

const isPdf = async (file: File) =>
  Buffer.from(await file.arrayBuffer())
    .subarray(0, 5)
    .toString("latin1") === "%PDF-";

describe("templates", () => {
  it("adds the starters once, with their library", async () => {
    const { owner } = await agency("Templates");
    const before = await owner.template.list();
    expect(before.templates).toEqual([]);
    expect(before.starters.map((one) => one.key).toSorted()).toEqual(
      STARTER_TEMPLATES.map((one) => one.key).toSorted(),
    );
    const added = await owner.template.addStarters({});
    expect(added).toHaveLength(STARTER_TEMPLATES.length);
    expect(added.every((one) => one.latestVersion === 1)).toBe(true);
    // Again changes nothing.
    expect(await owner.template.addStarters({})).toHaveLength(STARTER_TEMPLATES.length);
    const files = await owner.template.files.list();
    expect(files.map((one) => one.path)).toEqual(["lib/basewyse.typ"]);
    expect((await owner.template.list()).starters.every((one) => one.added)).toBe(true);
  });

  it("renders every starter template with Typst", async () => {
    const { owner } = await agency("Render");
    const added = await owner.template.addStarters({});
    for (const one of added) {
      const pdf = await owner.template.preview({ versionId: one.latestVersionId });
      expect(pdf.type).toBe("application/pdf");
      expect(await isPdf(pdf)).toBe(true);
      expect(pdf.size).toBeGreaterThan(5000);
    }
  }, 60_000);

  it("never changes a version: new terms are a new version", async () => {
    const { owner } = await agency("Frozen");
    const made = await owner.template.create({
      key: "letter",
      name: "Letter",
      kind: "letter",
      source: '#let render(to: "") = [Dear #to]',
      fields: [{ key: "to", label: "To", kind: "text", required: true }],
    });
    const second = await owner.template.addVersion({
      id: made.id,
      source: '#let render(to: "") = [Hello #to]',
      fields: [{ key: "to", label: "To", kind: "text", required: true }],
      notes: "Friendlier",
    });
    expect(second.version).toBe(2);
    const page = await owner.template.get({ id: made.id });
    expect(page.versions.map((one) => one.version)).toEqual([2, 1]);
    expect(page.source).toContain("Hello");

    // Not even the owner of the tables may rewrite one.
    const error = await database.db
      .update(templateVersion)
      .set({ source: "changed" })
      .where(eq(templateVersion.id, made.latestVersionId))
      .then(() => "no error")
      .catch(causeOf);
    expect(error).toMatch(/never changed or deleted/);
    const deleted = await database.db
      .delete(templateVersion)
      .where(eq(templateVersion.id, made.latestVersionId))
      .then(() => "no error")
      .catch(causeOf);
    expect(deleted).toMatch(/never changed or deleted/);
  });

  it("keeps data files a template reads, such as the blank party its default names", async () => {
    const { owner } = await agency("Data files");
    // Typst evaluates a default even when the argument is given, as a contracts repository's
    // templates do with a blank party file.
    const made = await owner.template.create({
      key: "with_blank",
      name: "With a blank party",
      source:
        '#let render(party: yaml("/data/parties/_blank.yaml")) = [Agreement with #party.name]',
      fields: [{ key: "party", label: "Party", kind: "party", required: true }],
    });
    expect(await errorCode(owner.template.preview({ versionId: made.latestVersionId }))).toBe(
      "UNPROCESSABLE_CONTENT",
    );
    await owner.template.files.put({
      path: "data/parties/_blank.yaml",
      file: new Blob(['{"name": "[Name]"}']),
    });
    expect(await isPdf(await owner.template.preview({ versionId: made.latestVersionId }))).toBe(
      true,
    );
    // The legal profile and the filled fields are Basewyse's own, written for each document.
    for (const path of ["data/company.yaml", "data/basewyse.json", "data/../lib/x.typ"]) {
      expect(await errorCode(owner.template.files.put({ path, file: new Blob(["{}"]) }))).toBe(
        "BAD_REQUEST",
      );
    }
  });

  it("explains a Typst error instead of failing", async () => {
    const { owner } = await agency("Broken");
    const made = await owner.template.create({
      key: "broken",
      name: "Broken",
      source: "#let render() = [#undefined-thing]",
      fields: [],
    });
    expect(await errorCode(owner.template.preview({ versionId: made.latestVersionId }))).toBe(
      "UNPROCESSABLE_CONTENT",
    );
  });

  it("checks field definitions", async () => {
    const { owner } = await agency("Fields");
    expect(
      await errorCode(
        owner.template.create({
          key: "dupes",
          name: "Dupes",
          source: "#let render() = []",
          fields: [
            { key: "a", label: "A", kind: "text", required: false },
            { key: "a", label: "A again", kind: "date", required: false },
          ],
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await errorCode(
        owner.template.create({
          key: "nofact",
          name: "No fact",
          source: "#let render() = []",
          fields: [{ key: "x", label: "X", kind: "company_fact", required: false }],
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("is for those who draft documents or change templates, never clients", async () => {
    const { owner, join } = await agency("Who");
    const oro = await owner.company.create({ name: "Oro" });
    const dev = await join("dev", ["developer"]);
    const client = await join("client", "client", oro.id);
    const coo = await join("coo", ["coo"]);
    expect(await errorCode(dev.api.template.list())).toBe("FORBIDDEN");
    expect(await errorCode(client.api.template.list())).toBe("FORBIDDEN");
    expect(await errorCode(dev.api.template.addStarters({}))).toBe("FORBIDDEN");
    expect((await coo.api.template.addStarters({})).length).toBeGreaterThan(0);
  });
});
