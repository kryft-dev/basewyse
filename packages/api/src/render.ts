// How a document becomes a Typst project (docs/adr/0015-documents-and-signing.md, "Rendering").
//
// The project has the layout a hand-kept Typst repository of contracts has, so templates written
// for one import unchanged:
//
//   templates/<key>/v<N>.typ   the template version, which defines `render(...)`
//   lib/, assets/, fonts/,     the workspace's template files; data/ holds data files templates
//   data/                      read, such as a blank party for a default (the document's own win)
//   data/company.yaml          the legal profile as it stood on the document's date (Records)
//   data/parties/<slug>.yaml   each party's public details
//   data/basewyse.json         the filled fields, the draft flag and the signing record
//   main.typ                   imports the version and calls `render` with one argument per field
//
// YAML is a superset of JSON, so the `.yaml` files are written as JSON. Fields are passed as data,
// never pasted into Typst source, except rich text, which is evaluated as markup with code escaped.
import { isJsonObject } from "@basewyse/db/documents";
import type {
  FieldDefinition,
  FieldValue,
  Json,
  JsonObject,
  MoneyValue,
} from "@basewyse/db/documents";

import type { TypstProject } from "./typst.ts";
import { safeMarkup, typstString } from "./typst.ts";

/** A party's public details, as a template sees them. Never identity numbers unless asked for. */
export type PartyData = JsonObject & { name: string; slug: string };

/** One line of the signing record on an executed document's last page. */
export interface SignatureLine {
  /** Who signed, as they typed their name or as the scan names them. */
  name: string;
  /** Whom they signed for: the agency's name or the party's. */
  for: string;
  /** How: in the portal, in the app for the agency, or on paper (a scan). */
  method: "portal" | "agency" | "scan";
  signedAt: string;
  /** The address the signature came from, for signatures made in Basewyse. */
  ip: string | null;
}

/** The record Basewyse adds as the last page of an executed document. */
export interface Certificate {
  title: string;
  /** The SHA-256 of the version the signers saw and signed. */
  signedSha256: string;
  executedAt: string;
  signatures: Array<SignatureLine>;
}

export interface RenderInput {
  template: { key: string; version: number; source: string; fields: Array<FieldDefinition> };
  /** The workspace's template files (`lib/`, `assets/`, `fonts/`, `data/`). */
  library: Array<{ path: string; content: Uint8Array }>;
  /** The legal profile on the document's date: nested facts, such as `registered_office.city`. */
  company: JsonObject;
  /** The document's parties by id. */
  parties: Map<string, PartyData>;
  values: Record<string, FieldValue | undefined>;
  /** Draws DRAFT across every page: anything not yet executed. */
  draft: boolean;
  certificate?: Certificate;
  createdAt?: Date;
}

const LONG_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** A calendar day written out, such as 4 December 2026. */
export const longDate = (day: string) => LONG_DATE.format(new Date(`${day}T00:00:00Z`));

/** An amount written out, such as USD 1,200.00, with the currency's own minor digits. */
export function moneyText(value: MoneyValue): string {
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency: value.currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  const major = value.amountMinor / 10 ** digits;
  return `${value.currency} ${major.toLocaleString("en", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

/** A value from nested facts by a dotted key, or undefined. */
export function factAt(facts: JsonObject, key: string): Json | undefined {
  let value: Json | undefined = facts;
  for (const part of key.split(".")) {
    if (isJsonObject(value) && Object.hasOwn(value, part)) {
      value = value[part];
    } else {
      return undefined;
    }
  }
  return value;
}

/** A file name for a party's data file: its name in lower case, unique within the document. */
export function partySlug(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replaceAll(/[^a-z0-9]+/g, "_")
      .replaceAll(/^_|_$/g, "")
      .slice(0, 40) || "party";
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) {
    slug = `${base}_${n}`;
  }
  taken.add(slug);
  return slug;
}

const encoder = new TextEncoder();

/** The Typst project for one rendering of a document. */
export function documentProject(input: RenderInput): TypstProject {
  const { template } = input;
  const files = new Map<string, string | Uint8Array>();
  for (const file of input.library) {
    files.set(file.path, file.content);
  }
  const versionPath = `templates/${template.key}/v${template.version}.typ`;
  files.set(versionPath, template.source);
  files.set("data/company.yaml", JSON.stringify(input.company, null, 2));
  for (const party of input.parties.values()) {
    files.set(`data/parties/${party.slug}.yaml`, JSON.stringify(party, null, 2));
  }

  // What each field becomes: data in basewyse.json, and one argument of the render call.
  const data: JsonObject = {};
  const args: Array<string> = [];
  for (const field of template.fields) {
    const value = input.values[field.key];
    const placeholder = `[${field.label}]`;
    const at = `bw.fields.at(${typstString(field.key)})`;
    switch (field.kind) {
      case "party": {
        const party = typeof value === "string" ? input.parties.get(value) : undefined;
        args.push(
          `${field.key}: ${party ? `yaml(${typstString(`/data/parties/${party.slug}.yaml`)})` : `(name: ${typstString(placeholder)})`}`,
        );
        break;
      }
      case "rich_text": {
        const text = typeof value === "string" && value.trim() ? value : null;
        data[field.key] = text === null ? (field.required ? placeholder : null) : safeMarkup(text);
        args.push(`${field.key}: if ${at} == none { none } else { eval(${at}, mode: "markup") }`);
        break;
      }
      case "company_fact": {
        const fact = factAt(input.company, field.fact ?? field.key);
        data[field.key] = fact === undefined || fact === null || fact === "" ? placeholder : fact;
        args.push(`${field.key}: ${at}`);
        break;
      }
      default: {
        let text: string | null = null;
        if (field.kind === "money" && value && typeof value === "object") {
          text = moneyText(value);
        } else if (field.kind === "date" && typeof value === "string" && value) {
          text = longDate(value);
        } else if (typeof value === "string" && value.trim()) {
          text = value.trim();
        }
        data[field.key] = text ?? (field.required ? placeholder : null);
        args.push(`${field.key}: ${at}`);
      }
    }
  }
  files.set(
    "data/basewyse.json",
    encoder.encode(
      JSON.stringify({ draft: input.draft, fields: data, certificate: input.certificate ?? null }),
    ),
  );

  files.set(
    "main.typ",
    [
      `#import ${typstString(`/${versionPath}`)}: render`,
      `#let bw = json("/data/basewyse.json")`,
      DRAFT_MARK,
      `#render(`,
      ...args.map((arg) => `  ${arg},`),
      `)`,
      CERTIFICATE,
    ].join("\n"),
  );
  return { entry: "main.typ", files, createdAt: input.createdAt };
}

/** A whole uploaded PDF, page by page, with the signing record after it. */
export function uploadedProject(input: {
  pdf: Uint8Array;
  pages: number;
  draft: boolean;
  certificate?: Certificate;
  createdAt?: Date;
}): TypstProject {
  const files = new Map<string, string | Uint8Array>();
  files.set("data/original.pdf", input.pdf);
  files.set(
    "data/basewyse.json",
    encoder.encode(
      JSON.stringify({ draft: input.draft, fields: {}, certificate: input.certificate ?? null }),
    ),
  );
  files.set(
    "main.typ",
    [
      `#let bw = json("/data/basewyse.json")`,
      DRAFT_MARK,
      `#for n in range(1, ${input.pages + 1}) {`,
      `  page(margin: 0pt, header: none, footer: none, image("/data/original.pdf", page: n, width: 100%, height: 100%, fit: "contain"))`,
      `}`,
      CERTIFICATE,
    ].join("\n"),
  );
  return { entry: "main.typ", files, createdAt: input.createdAt };
}

const DRAFT_MARK = `#set page(foreground: if bw.draft { place(center + horizon, rotate(-35deg, text(84pt, weight: "bold", fill: rgb(120, 120, 128, 46), "DRAFT"))) })`;

/** The signing record: who signed what, when and from where. */
const CERTIFICATE = `#if bw.certificate != none {
  let c = bw.certificate
  page(margin: (x: 22mm, y: 24mm), header: none, footer: none, foreground: none)[
    #set text(9.5pt, font: "Libertinus Serif")
    #text(14pt, weight: "bold")[Signing record]
    #v(2mm)
    #text(fill: rgb("#6b6b73"))[Added by Basewyse when the last signer signed.]
    #v(6mm)
    #grid(columns: (32mm, 1fr), row-gutter: 3mm,
      [Document], c.title,
      [Executed], c.executedAt,
      [Version signed], text(font: "DejaVu Sans Mono", size: 7.5pt, c.signedSha256),
    )
    #v(6mm)
    #table(
      columns: (1.3fr, 1.3fr, 0.8fr, 1.2fr, 1fr),
      inset: 6pt,
      stroke: 0.4pt + rgb("#c8c8cc"),
      table.header(..([Signed by], [For], [How], [When (UTC)], [From]).map(strong)),
      ..c.signatures.map(s => (s.name, s.for, s.method, s.signedAt, if s.ip == none { "" } else { s.ip })).flatten(),
    )
    #v(6mm)
    #text(8.5pt, fill: rgb("#6b6b73"))[The hash of this file is kept by Basewyse and checked whenever it is opened. A copy that does not match it has been changed.]
  ]
}`;

/**
 * How many pages a PDF has, read from its page tree, inside compressed object streams too. Zero if
 * it cannot be read, which callers treat as not a PDF.
 */
export async function pdfPageCount(pdf: Uint8Array): Promise<number> {
  const { inflateSync } = await import("node:zlib");
  const latin = Buffer.from(pdf).toString("latin1");
  let count = 0;
  const scan = (text: string) => {
    for (const match of text.matchAll(
      /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g,
    )) {
      count = Math.max(count, Number(match[1] ?? match[2]));
    }
  };
  scan(latin);
  if (count === 0) {
    for (const match of latin.matchAll(/stream\r?\n/g)) {
      const start = (match.index ?? 0) + match[0].length;
      const end = latin.indexOf("endstream", start);
      if (end < 0) {
        break;
      }
      try {
        scan(inflateSync(pdf.subarray(start, end)).toString("latin1"));
      } catch {
        // Not a compressed stream: nothing to read in it.
      }
    }
  }
  return count;
}

/** Whether bytes look like a PDF. */
export const isPdf = (bytes: Uint8Array) =>
  bytes.length > 5 && Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";
