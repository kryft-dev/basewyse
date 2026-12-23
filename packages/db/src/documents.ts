// What a template asks for and where a document stands (CONTEXT.md: Template, Field, Document,
// Document status). Plain data and functions with no imports, so the web app, the phone app, the
// API and the migrations share them, as they share permissions.ts.

/**
 * The kinds of fill-in field a template version declares. Each is handed to Typst as data
 * (docs/adr/0015-documents-and-signing.md, "Rendering"):
 * - `text`: a string, as typed.
 * - `rich_text`: Typst markup (paragraphs, `*bold*`, `_italic_`, `- lists`), evaluated as content.
 *   Code (`#`) is escaped, so a field can never run anything.
 * - `date`: a calendar day, passed written out ("4 December 2026").
 * - `money`: an amount and currency, passed written out ("USD 1,200.00").
 * - `party`: one of the document's parties, passed as a dictionary of its public details, the same
 *   shape as a party file in a Typst project (`name`, `address`, `country`, `email`, ...).
 * - `company_fact`: a fact from the agency's legal profile as it stood on the document's date,
 *   read from Records, not typed; `fact` names it, such as `name` or `registered_office.city`.
 */
export const FIELD_KINDS = ["text", "rich_text", "date", "money", "party", "company_fact"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export const FIELD_KIND_LABELS: Record<FieldKind, string> = {
  text: "Text",
  rich_text: "Rich text",
  date: "Date",
  money: "Money",
  party: "Party",
  company_fact: "Company fact",
};

/** One fill-in field of a template version. Its key is the name of the Typst parameter it fills. */
export interface FieldDefinition {
  key: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  /** A line of help under the field. */
  help?: string;
  /** For `company_fact`: the fact's key in the legal profile, dotted for nested values. */
  fact?: string;
}

/** A field's key: a Typst identifier, so it can be a parameter name. */
export const FIELD_KEY = /^[a-z][a-z0-9_-]{0,39}$/;

/** A value that is plain JSON: what facts, party details and filled fields are made of. */
export type Json = string | number | boolean | null | Array<Json> | JsonObject;

export type DocumentCommentAnchor =
  | { kind: "field"; fieldKey: string; templateVersionId: string }
  | { kind: "page"; versionId: string; page: number; quote?: string };
export interface JsonObject {
  [key: string]: Json;
}

/** Whether a JSON value is an object of named values. */
export const isJsonObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A filled money field: integer minor units and a currency, as all money is (ADR 0001). */
export interface MoneyValue {
  amountMinor: number;
  currency: string;
}

/** A filled field: text, rich text and dates as strings, money as an amount, a party by id. */
export type FieldValue = string | MoneyValue;

/** A document's filled fields, by key. */
export type FilledFields = Record<string, FieldValue>;

/** What a template is for. A document takes its kind from its template. */
export const TEMPLATE_KINDS = [
  "contract",
  "sow",
  "nda",
  "proposal",
  "amendment",
  "addendum",
  "resolution",
  "letter",
  "other",
] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

export const TEMPLATE_KIND_LABELS: Record<TemplateKind, string> = {
  contract: "Contract",
  sow: "Statement of work",
  nda: "NDA",
  proposal: "Proposal",
  amendment: "Amendment",
  addendum: "Addendum",
  resolution: "Resolution",
  letter: "Letter",
  other: "Other",
};

// ---------------------------------------------------------------------------------------------
// Document statuses

/**
 * Where a document is (CONTEXT.md, Document status). Draft and in review can change; sent waits on
 * signers; partly signed has some of them; executed is signed by all and locked; superseded,
 * void and expired are finished.
 */
export const DOCUMENT_STATUSES = [
  "draft",
  "in_review",
  "sent",
  "partly_signed",
  "executed",
  "superseded",
  "void",
  "expired",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  draft: "Draft",
  in_review: "In review",
  sent: "Sent",
  partly_signed: "Partly signed",
  executed: "Executed",
  superseded: "Superseded",
  void: "Void",
  expired: "Expired",
};

/**
 * Every move a document's status may make. The database refuses any other (migration 0017,
 * `document_status_moves`), so this table and that function must agree; the tests check both.
 * - Back to draft from in review or sent: withdrawn to change it. Signatures are reset.
 * - Partly signed and executed come only from signing, never from a call that sets a status.
 * - Superseded only from executed, when a later document replaces it.
 */
export const DOCUMENT_MOVES: Readonly<Record<DocumentStatus, ReadonlyArray<DocumentStatus>>> = {
  draft: ["in_review", "sent", "void"],
  in_review: ["draft", "sent", "void"],
  sent: ["draft", "partly_signed", "executed", "void", "expired"],
  partly_signed: ["executed", "void", "expired"],
  executed: ["superseded", "expired"],
  superseded: [],
  void: [],
  expired: [],
};

/** Whether a document may move from `from` to `to`. Staying put is not a move. */
export const canMove = (from: DocumentStatus, to: DocumentStatus) =>
  DOCUMENT_MOVES[from].includes(to);

/** Statuses whose content may still change: fields, parties, signers. */
export const EDITABLE_STATUSES: ReadonlyArray<DocumentStatus> = ["draft", "in_review"];

/** Statuses waiting on signatures. */
export const SIGNING_STATUSES: ReadonlyArray<DocumentStatus> = ["sent", "partly_signed"];

/** The review flag on a document before it is sent (CONTEXT.md, Review). */
export const REVIEW_FLAGS = ["green", "yellow", "red"] as const;
export type ReviewFlag = (typeof REVIEW_FLAGS)[number];

// ---------------------------------------------------------------------------------------------
// Parties

/** What a party is to the agency (CONTEXT.md, Party). */
export const PARTY_KINDS = [
  "client",
  "agency_partner",
  "vendor",
  "contractor",
  "advisor",
  "authority",
] as const;
export type PartyKind = (typeof PARTY_KINDS)[number];

export const PARTY_KIND_LABELS: Record<PartyKind, string> = {
  client: "Client",
  agency_partner: "Agency partner",
  vendor: "Vendor",
  contractor: "Contractor",
  advisor: "Advisor",
  authority: "Authority",
};

/** The kinds of number kept in a party's restricted field. */
export const RESTRICTED_KINDS = ["identity", "tax"] as const;
export type RestrictedKind = (typeof RESTRICTED_KINDS)[number];
