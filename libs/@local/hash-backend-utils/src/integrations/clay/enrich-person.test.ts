import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildEnrichPersonInputs,
  parseEnrichPersonResult,
} from "./enrich-person.js";

/**
 * A made-up result in the shape of the live runs: a matched profile whose roles are all past, with no current role,
 * no top-level title or org, and extra outputs that aren't read.
 */
const noCurrentRoleResult = JSON.parse(
  readFileSync(
    new URL(
      "../../../tests/fixtures/clay/enrich-person-no-current-role.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { "Enrich person": Record<string, unknown> };

const profile = noCurrentRoleResult["Enrich person"];

/** The fixture's profile with `changes` made to it. */
const resultWith = (changes: Record<string, unknown>) => ({
  "Enrich person": { ...profile, ...changes },
});

const identity = {
  name: "Ada Example",
  headline: "Founder at Previous Example Co",
  linkedInUrl: "https://www.linkedin.com/in/ada-example",
};

const role = (fields: Record<string, unknown>) => ({
  url: null,
  org_id: 4004,
  summary: null,
  end_date: null,
  locality: "Example City",
  company_id: null,
  location_type: null,
  clay_company_id: 5005,
  yearly_revenue_range: null,
  ...fields,
});

const currentRole = role({
  title: "Head of Research",
  company: "Current Example Inc",
  company_domain: "current.example",
  is_current: true,
  start_date: "2025-04-01",
});

describe("buildEnrichPersonInputs", () => {
  it.each([
    [{ email: "ada@example.com" }, { Email: "ada@example.com" }],
    [
      { linkedInUrl: "https://www.linkedin.com/in/ada-example" },
      {
        "Professional Profile URL": "https://www.linkedin.com/in/ada-example",
      },
    ],
    [
      {
        email: "ada@example.com",
        linkedInUrl: "https://www.linkedin.com/in/ada-example",
      },
      {
        Email: "ada@example.com",
        "Professional Profile URL": "https://www.linkedin.com/in/ada-example",
      },
    ],
  ])("sends only the identifiers given: %o", (given, inputs) => {
    expect(buildEnrichPersonInputs(given)).toStrictEqual(inputs);
  });
});

describe("parseEnrichPersonResult", () => {
  it("reads a matched profile with no current role, without filling in its role from past jobs or its headline", () => {
    expect(parseEnrichPersonResult(noCurrentRoleResult)).toStrictEqual(
      identity,
    );
  });

  it("returns null for an empty result, as Clay reports a miss", () => {
    expect(parseEnrichPersonResult({})).toBeNull();
  });

  it.each([
    {
      name: "a result keyed otherwise",
      result: { "Enrich Person": { name: "Ada Example" } },
      message: 'no "Enrich person" output',
    },
    {
      name: "a null person",
      result: { "Enrich person": null },
      message: "null, not an object",
    },
    {
      name: "an empty person",
      result: { "Enrich person": {} },
      message: "is empty",
    },
    {
      name: "a person that is text",
      result: { "Enrich person": "Ada Example" },
      message: "a string, not an object",
    },
    {
      name: "a person that is a list",
      result: { "Enrich person": [profile] },
      message: "an array, not an object",
    },
  ])(
    "throws for $name, rather than report nobody found",
    ({ result, message }) => {
      expect(() => parseEnrichPersonResult(result)).toThrow(message);
    },
  );

  it("reads the current role's title, company and domain together, whatever past job is listed first", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({ current_experience: [currentRole] }),
      ),
    ).toStrictEqual({
      ...identity,
      title: "Head of Research",
      companyName: "Current Example Inc",
      companyDomain: "current.example",
    });
  });

  it("finds a current role marked in the job history, wherever it is in the list", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({
          experience: [...(profile.experience as unknown[]), currentRole],
        }),
      ),
    ).toMatchObject({
      title: "Head of Research",
      companyName: "Current Example Inc",
    });
  });

  it("doesn't take the latest job as current unless it is marked so", () => {
    const latest = role({
      title: "Founder",
      company: "Previous Example Co",
      company_domain: "previous.example",
      start_date: "2020-01-01",
    });

    expect(
      parseEnrichPersonResult(resultWith({ latest_experience: latest })),
    ).toStrictEqual(identity);

    expect(
      parseEnrichPersonResult(
        resultWith({ latest_experience: { ...latest, is_current: false } }),
      ),
    ).toStrictEqual(identity);

    expect(
      parseEnrichPersonResult(
        resultWith({ latest_experience: { ...latest, is_current: true } }),
      ),
    ).toMatchObject({ title: "Founder", companyDomain: "previous.example" });
  });

  it("ignores a role in current_experience that is marked not current", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [{ ...currentRole, is_current: false }],
        }),
      ),
    ).toStrictEqual(identity);
  });

  it("reads one role listed identically as current and in the job history", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [{ ...currentRole, is_current: undefined }],
          experience: [currentRole, ...(profile.experience as unknown[])],
        }),
      ),
    ).toMatchObject({
      title: "Head of Research",
      companyName: "Current Example Inc",
      companyDomain: "current.example",
    });
  });

  it("doesn't combine listings that share a company and title but differ otherwise", () => {
    /* One lacks the domain and start date the other has: they aren't taken to be the same role. */
    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [
            { ...currentRole, company_domain: null, start_date: null },
          ],
          experience: [currentRole],
        }),
      ),
    ).toStrictEqual(identity);
  });

  it("keeps the domain of the stint it picks when two current stints share a company and title", () => {
    const earlierStint = {
      ...currentRole,
      company_domain: "old-current.example",
      start_date: "2018-01-01",
    };

    expect(
      parseEnrichPersonResult(
        resultWith({ current_experience: [earlierStint, currentRole] }),
      ),
    ).toMatchObject({
      title: "Head of Research",
      companyDomain: "current.example",
    });

    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [
            currentRole,
            { ...earlierStint, start_date: "2026-01-01" },
          ],
        }),
      ),
    ).toMatchObject({ companyDomain: "old-current.example" });

    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [
            earlierStint,
            { ...currentRole, company_domain: null },
          ],
        }),
      ),
    ).toStrictEqual({
      ...identity,
      title: "Head of Research",
      companyName: "Current Example Inc",
    });
  });

  it("ignores a past stint that shares the current role's company and title", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [{ ...currentRole, company_domain: null }],
          experience: [
            {
              ...currentRole,
              is_current: false,
              company_domain: "past.example",
              start_date: "2010-01-01",
            },
          ],
        }),
      ),
    ).toStrictEqual({
      ...identity,
      title: "Head of Research",
      companyName: "Current Example Inc",
    });
  });

  it("picks the most recently started of several current roles, keeping its own domain", () => {
    const olderSideRole = role({
      title: "Advisor",
      company: "Side Example Org",
      company_domain: "side.example",
      is_current: true,
      start_date: "2023-01-01",
    });

    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [
            olderSideRole,
            currentRole,
            role({ start_date: "2020-01-01" }),
          ],
        }),
      ),
    ).toMatchObject({
      title: "Head of Research",
      companyName: "Current Example Inc",
      companyDomain: "current.example",
    });
  });

  it.each([
    ["one has no start date", { start_date: null }],
    ["both started the same day", { start_date: "2025-04-01" }],
  ])(
    "leaves out the role when several are current and %s",
    (_, sideRoleChanges) => {
      const sideRole = role({
        title: "Advisor",
        company: "Side Example Org",
        company_domain: "side.example",
        is_current: true,
        ...sideRoleChanges,
      });

      expect(
        parseEnrichPersonResult(
          resultWith({ current_experience: [currentRole, sideRole] }),
        ),
      ).toStrictEqual(identity);
    },
  );

  it.each([
    ["is newer", "2026-01-01"],
    ["has no start date", null],
    ["started the same day", "2025-04-01"],
  ])(
    "doesn't fall back to a populated role when a sparse current role %s",
    (_, startDate) => {
      expect(
        parseEnrichPersonResult(
          resultWith({
            current_experience: [currentRole, role({ start_date: startDate })],
          }),
        ),
      ).toStrictEqual(identity);
    },
  );

  it("leaves out fields of an unexpected type, or empty, keeping the rest of the same role", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({
          name: 42,
          headline: "  ",
          url: ["https://www.linkedin.com/in/ada-example"],
          current_experience: [
            { ...currentRole, title: 7, company_domain: { domain: "x" } },
          ],
        }),
      ),
    ).toStrictEqual({ companyName: "Current Example Inc" });
  });

  it("finds no role in history or current roles of an unexpected type", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({ current_experience: "Head of Research", experience: {} }),
      ),
    ).toStrictEqual(identity);
  });

  it("keeps a current role's domain when its company name and title are unusable", () => {
    expect(
      parseEnrichPersonResult(
        resultWith({
          current_experience: [{ ...currentRole, title: null, company: 42 }],
        }),
      ),
    ).toStrictEqual({ ...identity, companyDomain: "current.example" });
  });

  it("returns found with no fields for a profile without usable ones", () => {
    expect(
      parseEnrichPersonResult({ "Enrich person": { name: null, url: null } }),
    ).toStrictEqual({});
  });
});
