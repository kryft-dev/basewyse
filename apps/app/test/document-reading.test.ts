import { describe, expect, it } from "vite-plus/test";

import { readingVersion, viewHistory } from "../src/lib/document-reading.ts";
import type { DocumentPage, DocumentVersion } from "../src/lib/document-reading.ts";

const createdAt = new Date("2026-12-01T13:00:00Z");
const sent = {
  id: "sent",
  number: 1,
  kind: "rendered",
  fileName: "terms.pdf",
  sha256: "hash",
  createdAt,
} satisfies DocumentVersion;
const scan = { ...sent, id: "scan", number: 2, kind: "signed_scan" } satisfies DocumentVersion;

const doc = {
  status: "expired",
  templateVersionId: "template",
  currentVersionId: sent.id,
  executedVersionId: scan.id,
  versions: [scan, sent],
} satisfies Pick<
  DocumentPage,
  "status" | "templateVersionId" | "currentVersionId" | "executedVersionId" | "versions"
>;

describe("document reading", () => {
  it("keeps the default reading on a sealed scan after expiry while allowing earlier frozen versions", () => {
    expect(readingVersion(doc)).toBe(scan);
    expect(readingVersion(doc, sent.id)).toBe(sent);
  });

  it("labels a revised template draft independently of its historical signed copy", () => {
    expect(readingVersion({ ...doc, status: "draft" })).toBeUndefined();
    expect(readingVersion({ ...doc, status: "in_review" }, sent.id)).toBe(sent);
    expect(readingVersion({ ...doc, status: "draft", templateVersionId: null })).toBe(scan);
  });

  it("uses the version out for signing, then the latest frozen version if there is no current pointer", () => {
    expect(readingVersion({ ...doc, executedVersionId: null })).toBe(sent);
    expect(readingVersion({ ...doc, executedVersionId: null, currentVersionId: null })).toBe(scan);
  });
});

describe("document view history", () => {
  it("keeps portal views attributed to the recorded membership and version, including historical viewers", () => {
    const base = { memberId: "signer", by: "Signer", ip: null, createdAt };
    const entries = viewHistory([
      { ...base, id: "1", type: "viewed", detail: { version: "sent" } },
      { ...base, id: "2", type: "signed", detail: { version: "sent" } },
      { ...base, id: "3", memberId: null, by: "Former viewer", type: "viewed", detail: {} },
    ]);
    expect(entries).toMatchObject([
      { id: "1", memberId: "signer", by: "Signer", versionId: "sent" },
      { id: "3", memberId: null, by: "Former viewer", versionId: null },
    ]);
  });
});
