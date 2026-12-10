import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildEnrichCompanyInputs,
  parseEnrichCompanyResult,
} from "./enrich-company.js";

/** The result of the matched item in a captured Enrich Company run. */
const capturedResult = (
  JSON.parse(
    readFileSync(
      new URL(
        "../../../tests/fixtures/clay/run-results-complete.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { data: { id: string; result: Record<string, unknown> }[] }
).data.find(({ id }) => id === "hash-ai")!.result;

describe("buildEnrichCompanyInputs", () => {
  it("keys the identifier under Clay's Company Identifier input", () => {
    expect(buildEnrichCompanyInputs("hash.ai")).toStrictEqual({
      "Company Identifier": "hash.ai",
    });
  });
});

describe("parseEnrichCompanyResult", () => {
  it("reads a company from a captured result, ignoring fields it doesn't use", () => {
    expect(parseEnrichCompanyResult(capturedResult)).toStrictEqual({
      name: "HASH",
      description:
        "HASH is the open-source platform for decision-making, combining knowledge capture and modeling tools with fast, effective, distributed simulation of complex systems.",
      industry: "Technology, Information and Internet",
      website: "https://hash.ai/",
      domain: "hash.ai",
      employeeCount: 50,
      size: "11-50 employees",
      country: "GB",
      founded: 2019,
    });
  });

  it("returns null for an empty result, as Clay reports a miss", () => {
    expect(parseEnrichCompanyResult({})).toBeNull();
  });

  it.each([
    {
      name: "a result keyed otherwise",
      result: { "Enrich person": { name: "Ada Example" } },
      message: 'no "Enrich Company" output, only "Enrich person"',
    },
    {
      name: "a null company",
      result: { "Enrich Company": null },
      message: "null, not an object",
    },
    {
      name: "an empty company",
      result: { "Enrich Company": {} },
      message: "is empty",
    },
    {
      name: "a company that is text",
      result: { "Enrich Company": "HASH" },
      message: "a string, not an object",
    },
    {
      name: "a company that is a list",
      result: { "Enrich Company": [{ name: "HASH" }] },
      message: "an array, not an object",
    },
  ])(
    "throws for $name, rather than report no company found",
    ({ result, message }) => {
      expect(() => parseEnrichCompanyResult(result)).toThrow(message);
    },
  );

  it("leaves out fields Clay didn't return", () => {
    expect(
      parseEnrichCompanyResult({
        "Enrich Company": { name: "Acme", employee_count: 0 },
      }),
    ).toStrictEqual({ name: "Acme", employeeCount: 0 });
  });

  it("treats fields of an unexpected type as absent", () => {
    expect(
      parseEnrichCompanyResult({
        "Enrich Company": {
          name: 42,
          domain: "acme.com",
          employee_count: "50",
          size: ["11-50 employees"],
          country: "  ",
          founded: "circa 1999",
        },
      }),
    ).toStrictEqual({ domain: "acme.com" });
  });

  it("reads the year founded given as a string, as the routine's schema advertises", () => {
    expect(
      parseEnrichCompanyResult({ "Enrich Company": { founded: "1999" } }),
    ).toStrictEqual({ founded: 1999 });
  });
});
