// Country rules (CONTEXT.md: Country rule; docs/adr/0015-documents-and-signing.md, "Country
// rules"): what a document with a party in a given country needs alongside it, and which personal
// details are fine to keep about that party.
//
// STARTER PACK, NOT LEGAL ADVICE. These rules are a short, general checklist written for
// Basewyse, so an agency remembers to ask the question. Laws change and every case differs:
// check with a lawyer in the party's country before relying on any of it. Each rule says when it
// was last reviewed. A workspace can add its own packs by extending COUNTRY_RULES in a fork, or
// later through the app.
//
// No imports, so the web app, the phone app and the API share it.

/** What every screen showing these rules says with them. */
export const COUNTRY_RULES_DISCLAIMER =
  "A starter checklist, not legal advice. Check with a lawyer in the party's country before relying on it.";

/** When an add-on applies. */
export type AddOnWhen =
  /** Whenever the agency handles personal data for the party (as their processor). */
  | "processing"
  /** When personal data goes from the party's country to the agency's, and that country lacks an adequacy decision there. */
  | "transfer_out"
  /** Whenever the party is in the country. */
  | "always";

export interface AddOn {
  /** Stable key; a template with this key satisfies it (such as `dpa`, `uk_idta`). */
  key: string;
  label: string;
  when: AddOnWhen;
  /** Why, in a sentence, with the law it comes from. */
  why: string;
}

export interface CountryRule {
  /** The pack's name, such as United Kingdom or European Economic Area. */
  name: string;
  countries: ReadonlyArray<string>;
  addOns: ReadonlyArray<AddOn>;
  /** Personal details that are fine to keep about a person in this country, with a reason to. */
  personalFieldsAcceptable: ReadonlyArray<string>;
  /** Personal details to keep only when a document or the law needs them, in the restricted field. */
  personalFieldsRestricted: ReadonlyArray<string>;
  notes: ReadonlyArray<string>;
  /** Where adequacy decisions let personal data go from here without an extra transfer agreement. */
  adequate?: ReadonlyArray<string>;
  reviewedOn: string;
}

/** The European Economic Area: the EU's 27 and Iceland, Liechtenstein and Norway. */
export const EEA = [
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "IS",
  "LI",
  "NO",
] as const;

/** Places with an EU adequacy decision, beyond the EEA (the US only for certified organisations). */
const EU_ADEQUATE = [
  "AD",
  "AR",
  "CA",
  "FO",
  "GG",
  "IL",
  "IM",
  "JP",
  "JE",
  "NZ",
  "KR",
  "CH",
  "GB",
  "UY",
];

/** Places the UK treats as adequate, beyond itself. */
const UK_ADEQUATE = [
  ...EEA,
  "AD",
  "AR",
  "CA",
  "FO",
  "GG",
  "IL",
  "IM",
  "JP",
  "JE",
  "NZ",
  "KR",
  "CH",
  "UY",
];

const BUSINESS_DETAILS = [
  "Name",
  "Business email",
  "Business address",
  "Job title",
  "Company registration number",
];

export const COUNTRY_RULES: ReadonlyArray<CountryRule> = [
  {
    name: "United Kingdom",
    countries: ["GB"],
    adequate: UK_ADEQUATE,
    addOns: [
      {
        key: "dpa",
        label: "Data processing addendum",
        when: "processing",
        why: "UK GDPR Article 28: a processor handles personal data only under a written contract with these terms.",
      },
      {
        key: "uk_idta",
        label: "UK International Data Transfer Agreement (or the UK Addendum to the EU SCCs)",
        when: "transfer_out",
        why: "UK GDPR Chapter V: personal data leaving the UK for a country without UK adequacy regulations needs an approved transfer mechanism.",
      },
    ],
    personalFieldsAcceptable: BUSINESS_DETAILS,
    personalFieldsRestricted: [
      "Passport or ID number",
      "Home address",
      "Date of birth",
      "National Insurance number",
    ],
    notes: [
      "Keep only what you need for the contract, and say why (data minimisation).",
      "A sole trader's home address is personal data: use a business address where they have one.",
    ],
    reviewedOn: "2026-12-04",
  },
  {
    name: "European Economic Area",
    countries: EEA,
    adequate: [...EEA, ...EU_ADEQUATE],
    addOns: [
      {
        key: "dpa",
        label: "Data processing addendum",
        when: "processing",
        why: "GDPR Article 28: a processor handles personal data only under a written contract with these terms.",
      },
      {
        key: "eu_scc",
        label: "EU Standard Contractual Clauses",
        when: "transfer_out",
        why: "GDPR Chapter V: personal data leaving the EEA for a country without an adequacy decision needs an approved transfer mechanism.",
      },
    ],
    personalFieldsAcceptable: BUSINESS_DETAILS,
    personalFieldsRestricted: [
      "Passport or national ID number",
      "Home address",
      "Date of birth",
      "Tax number of a person",
    ],
    notes: [
      "Keep only what you need for the contract, and say why (data minimisation).",
      "Some member states add their own rules, such as on employee data: check the party's.",
    ],
    reviewedOn: "2026-12-04",
  },
  {
    name: "United States",
    countries: ["US"],
    addOns: [
      {
        key: "service_provider_terms",
        label: "Service provider terms for state privacy laws",
        when: "processing",
        why: "State laws such as California's CCPA/CPRA require a contract with set terms when a business hands personal information to a service provider.",
      },
    ],
    personalFieldsAcceptable: BUSINESS_DETAILS,
    personalFieldsRestricted: [
      "Social Security number",
      "Taxpayer identification number",
      "Home address",
      "Date of birth",
    ],
    notes: [
      "There is no general federal privacy law; the rules depend on the states the people live in.",
      "Tax forms such as W-8 or W-9 hold tax numbers: keep those numbers in the restricted field only.",
    ],
    reviewedOn: "2026-12-04",
  },
  {
    name: "Pakistan",
    countries: ["PK"],
    addOns: [],
    personalFieldsAcceptable: [...BUSINESS_DETAILS, "City"],
    personalFieldsRestricted: [
      "CNIC or NICOP number",
      "NTN of a person",
      "Home address",
      "Father's name",
    ],
    notes: [
      "Check the current status of Pakistan's personal data protection law before relying on there being no add-on.",
      "Withholding tax may apply to payments for services; record a party's NTN in the restricted field when a filing needs it.",
      "Stamp duty may apply to some agreements signed in Pakistan: check the province's rules.",
    ],
    reviewedOn: "2026-12-04",
  },
];

/** The starter pack's rule for a country, if it has one. */
export const ruleFor = (country: string | null | undefined) =>
  country ? COUNTRY_RULES.find((one) => one.countries.includes(country)) : undefined;

/** One line of a document's country checklist. */
export interface CountryCheck {
  /** The party's country. */
  country: string;
  rule: string;
  addOn: AddOn;
  /** Whether it applies outright, or only if the agency handles personal data for the party. */
  applies: "yes" | "if_processing";
}

/**
 * What a party in `partyCountry` needs alongside a document with an agency in `agencyCountry`:
 * each add-on of its country's rule that applies, given where the agency is.
 */
export function countryChecks(
  partyCountry: string | null | undefined,
  agencyCountry: string | null | undefined,
): Array<CountryCheck> {
  const rule = ruleFor(partyCountry);
  if (!rule || !partyCountry) {
    return [];
  }
  return rule.addOns.flatMap((addOn): Array<CountryCheck> => {
    if (addOn.when === "transfer_out") {
      // Leaving for the agency's country: needed unless that country is in or adequate for it.
      const staysIn =
        agencyCountry !== null &&
        agencyCountry !== undefined &&
        (rule.countries.includes(agencyCountry) || (rule.adequate ?? []).includes(agencyCountry));
      return staysIn
        ? []
        : [{ country: partyCountry, rule: rule.name, addOn, applies: "if_processing" }];
    }
    return [
      {
        country: partyCountry,
        rule: rule.name,
        addOn,
        applies: addOn.when === "always" ? "yes" : "if_processing",
      },
    ];
  });
}

/** Every ISO 3166-1 alpha-2 code in use, for country pickers. Names come from Intl.DisplayNames. */
export const COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS " +
  "BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE " +
  "EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN " +
  "HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC " +
  "LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ " +
  "NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS " +
  "RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN " +
  "TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW"
).split(" ");

const NAMES = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

/** A country's ISO code from a code or an English name, such as Pakistan; null if unknown. */
export function countryCode(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) {
    return null;
  }
  if (/^[A-Za-z]{2}$/.test(text)) {
    const code = text.toUpperCase();
    return COUNTRY_CODES.includes(code) ? code : null;
  }
  const wanted = text.toLowerCase();
  return COUNTRY_CODES.find((code) => NAMES.of(code)?.toLowerCase() === wanted) ?? null;
}
