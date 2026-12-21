// Country rules (docs/adr/0015, "Country rules"): the starter pack's logic, without the API.
import { COUNTRY_RULES, countryChecks, countryCode, EEA } from "@basewyse/db/countries";
import { describe, expect, it } from "vite-plus/test";

describe("country checks", () => {
  it("asks for a transfer agreement only when data leaves for a country that is not adequate", () => {
    expect(countryChecks("GB", "PK").map((one) => one.addOn.key)).toEqual(["dpa", "uk_idta"]);
    expect(countryChecks("GB", "GB").map((one) => one.addOn.key)).toEqual(["dpa"]);
    expect(countryChecks("GB", "DE").map((one) => one.addOn.key)).toEqual(["dpa"]);
    expect(countryChecks("DE", "GB").map((one) => one.addOn.key)).toEqual(["dpa"]);
    expect(countryChecks("DE", "PK").map((one) => one.addOn.key)).toEqual(["dpa", "eu_scc"]);
    expect(countryChecks("DE", "FR").map((one) => one.addOn.key)).toEqual(["dpa"]);
    expect(countryChecks("PK", "GB")).toEqual([]);
    expect(countryChecks(null, "GB")).toEqual([]);
  });

  it("reads countries by code or name", () => {
    expect(countryCode("pk")).toBe("PK");
    expect(countryCode("Pakistan")).toBe("PK");
    expect(countryCode("United Kingdom")).toBe("GB");
    expect(countryCode("Atlantis")).toBeNull();
  });

  it("covers the starter pack's countries once each, with a review date", () => {
    const all = COUNTRY_RULES.flatMap((one) => [...one.countries]);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toEqual(expect.arrayContaining(["GB", "US", "PK", ...EEA]));
    expect(COUNTRY_RULES.every((one) => /^\d{4}-\d{2}-\d{2}$/.test(one.reviewedOn))).toBe(true);
  });
});
