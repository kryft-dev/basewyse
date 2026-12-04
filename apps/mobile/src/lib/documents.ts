import type { ApiClient } from "./api";

export type DocumentSummary = Awaited<ReturnType<ApiClient["document"]["list"]>>[number];
export type DocumentPage = Awaited<ReturnType<ApiClient["document"]["get"]>>;
export type PortalDocument = Awaited<ReturnType<ApiClient["portal"]["documents"]["get"]>>;
export type DocumentStatus = DocumentSummary["status"];

/** Where a document is (CONTEXT.md, Document status), in words. */
export const statusWords = {
  draft: "Draft",
  in_review: "In review",
  sent: "Sent",
  partly_signed: "Partly signed",
  executed: "Executed",
  superseded: "Superseded",
  void: "Void",
  expired: "Expired",
} as const satisfies Record<DocumentStatus, string>;

export const kindWords = {
  contract: "Contract",
  sow: "Statement of work",
  nda: "NDA",
  proposal: "Proposal",
  amendment: "Amendment",
  addendum: "Addendum",
  resolution: "Resolution",
  letter: "Letter",
  other: "Other",
} as const satisfies Record<DocumentSummary["kind"], string>;

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
export const formatWhen = (date: Date) => when.format(date);
