import type { client } from "#/lib/orpc.ts";

export type DocumentPage = Awaited<ReturnType<typeof client.document.get>>;
export type DocumentVersion = DocumentPage["versions"][number];
export type PageAnchor = Extract<
  NonNullable<DocumentPage["comments"][number]["anchor"]>,
  { kind: "page" }
>;

export const VERSION_LABELS = {
  rendered: "Sent for signing",
  uploaded: "Uploaded",
  signed_scan: "Signed scan",
  executed: "Executed",
} satisfies Record<DocumentVersion["kind"], string>;

/** Mirrors the default PDF endpoint so the reader labels and anchors the file actually shown. */
export function readingVersion(
  doc: Pick<
    DocumentPage,
    "status" | "templateVersionId" | "versions" | "executedVersionId" | "currentVersionId"
  >,
  selectedId?: string,
) {
  if (selectedId) {
    return doc.versions.find((one) => one.id === selectedId);
  }
  if ((doc.status === "draft" || doc.status === "in_review") && doc.templateVersionId) {
    return undefined;
  }
  const current = doc.executedVersionId ?? doc.currentVersionId;
  return current ? doc.versions.find((one) => one.id === current) : doc.versions[0];
}

export function viewHistory(events: DocumentPage["events"]) {
  return events.flatMap((event) =>
    event.type === "viewed"
      ? [
          {
            ...event,
            versionId: typeof event.detail.version === "string" ? event.detail.version : null,
          },
        ]
      : [],
  );
}
