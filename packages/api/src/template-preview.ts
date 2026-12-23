import { isJsonObject } from "@basewyse/db/documents";
import type { FilledFields, JsonObject } from "@basewyse/db/documents";
import { ORPCError } from "@orpc/server";

import { documentProject, factAt } from "./render.ts";
import type { PartyData, RenderInput } from "./render.ts";

const SAMPLE_DAY = "2026-01-15";
const SAMPLE_ADDRESS = {
  street: "1 Example Street",
  city: "Sample City",
  postal_code: "EX1 1AA",
  country: "United Kingdom",
};

function addSampleFact(company: JsonObject, key: string, sample: string) {
  const parts = key.split(".");
  let target = company;
  for (const part of parts.slice(0, -1)) {
    if (!Object.hasOwn(target, part)) {
      Object.defineProperty(target, part, { value: {}, enumerable: true });
    }
    const next = target[part];
    if (!isJsonObject(next)) {
      return;
    }
    target = next;
  }
  const leaf = parts.at(-1)!;
  if (!Object.hasOwn(target, leaf)) {
    Object.defineProperty(target, leaf, { value: sample, enumerable: true });
  }
}

/** Builds a throwaway project without consulting the workspace's people or Records. */
export function templatePreviewProject(
  template: RenderInput["template"],
  library: RenderInput["library"],
) {
  const company: JsonObject = {
    name: "Example Studio Ltd",
    address: { ...SAMPLE_ADDRESS },
    registered_office: { ...SAMPLE_ADDRESS },
    country: "GB",
    email: "studio@example.com",
    website: "https://studio.example.com",
    registration_number: "SAMPLE-001",
    registration_date: "2020-01-15",
  };
  const values: FilledFields = {};
  const parties = new Map<string, PartyData>();
  // A custom fact's children establish its shape before another field reads the parent.
  const factFields = template.fields
    .filter((field) => field.kind === "company_fact")
    .map((field) => ({ ...field, fact: field.fact ?? field.key }));
  for (const field of factFields.toSorted((left, right) => right.fact.length - left.fact.length)) {
    addSampleFact(company, field.fact, `Sample ${field.label}`);
  }
  const missing = factFields.filter((field) => factAt(company, field.fact) === undefined);
  if (missing.length) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Missing sample fields: ${missing.map((field) => `${field.label} (${field.fact})`).join(", ")}. Check the company fact paths.`,
      data: { fields: missing.map(({ key, label, fact }) => ({ key, label, fact })) },
    });
  }

  for (const field of template.fields) {
    switch (field.kind) {
      case "party": {
        const name = `Example ${field.label} Ltd`;
        const slug = `sample-${field.key}`;
        parties.set(slug, {
          slug,
          name,
          display_name: name,
          kind: "client",
          individual: false,
          country: "GB",
          country_name: "United Kingdom",
          address: { ...SAMPLE_ADDRESS, street: "2 Example Street" },
          email: "party@example.com",
          website: "https://party.example.com",
          registration_number: "SAMPLE-002",
          signatory_name: "Sample Person",
          signatory_title: "Director",
          id_type: "[ID type]",
          id_number: "[ID number]",
        });
        values[field.key] = slug;
        break;
      }
      case "date":
        values[field.key] = SAMPLE_DAY;
        break;
      case "money":
        values[field.key] = { amountMinor: 120_000, currency: "USD" };
        break;
      case "rich_text":
        values[field.key] = `*Sample ${field.label}*\n\n- Example item`;
        break;
      case "text":
        values[field.key] = `Sample ${field.label}`;
        break;
      case "company_fact":
        break;
    }
  }
  return documentProject({
    template,
    library,
    company,
    parties,
    values,
    draft: true,
    createdAt: new Date(`${SAMPLE_DAY}T00:00:00Z`),
  });
}
