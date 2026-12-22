import { describe, expect, it } from "vitest";

import { systemDataTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { generateSystemPropertyTypeSchema } from "../../graph/ensure-system-graph-is-initialized/migrate-ontology-types/util";
import { usdProperty } from "./usd-property";

import type { VersionedUrl } from "@blockprotocol/type-system";

const quotaBaseUrl = "https://hash.ai/@h/types/property-type/crm-quota/";
const quota = (dataTypeId: VersionedUrl) =>
  generateSystemPropertyTypeSchema({
    title: "Quota",
    description: "A sales rep's quota.",
    propertyTypeId: `${quotaBaseUrl}v/1` as VersionedUrl,
    possibleValues: [{ dataTypeId }],
  });

describe("CRM currency values", () => {
  it("uses the USD version of each property when a seed mixes existing and new types", () => {
    const usdV1 = "https://hash.ai/@h/types/data-type/usd/v/1" as VersionedUrl;
    for (const dataTypeId of [usdV1, systemDataTypes.usd.dataTypeId]) {
      expect(usdProperty(quota(dataTypeId), 500)).toEqual({
        [quotaBaseUrl]: { value: 500, metadata: { dataTypeId } },
      });
    }
  });

  it("rejects a property that only accepts a different currency", () => {
    expect(() =>
      usdProperty(quota(systemDataTypes.cad.dataTypeId), 500),
    ).toThrow(`${quotaBaseUrl}v/1 does not accept USD`);
  });
});
