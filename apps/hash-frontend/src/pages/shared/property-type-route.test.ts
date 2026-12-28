import { expect, it } from "vitest";

import { extractBaseUrl } from "@blockprotocol/type-system";

import { generateLinkParameters } from "../../shared/generate-link-parameters";
import { getTypeBaseUrl } from "../@/[shortname]/types/shared/get-type-base-url";
import { parsePropertyTypePath, propertyTypePath } from "./property-type-route";

import type { VersionedUrl } from "@blockprotocol/type-system";

const baseUrl = getTypeBaseUrl({
  slug: "airport-code",
  namespaceWithAt: "@alice",
  kind: "property-type",
});
const path = "/@alice/types/property-type/airport-code";

it("preserves the requested local version independently of slide state", () => {
  const id: VersionedUrl = `${baseUrl}v/3`;
  expect(propertyTypePath(id)).toBe(`${path}/v/3`);
  expect(parsePropertyTypePath(`${path}/v/3?slide=other#definition`)).toEqual({
    baseUrl,
    propertyTypeId: id,
  });
  expect(parsePropertyTypePath(path)).toEqual({ baseUrl });
});

it("routes external definitions with the same slug to the correct instance", () => {
  const id = "https://example.org/@alice/types/property-type/airport-code/v/2";
  const href = propertyTypePath(id);
  expect(href).toMatch(/^\/types\/external\/property-type\/[^/]+\/v\/2$/);
  expect(generateLinkParameters(id)).toEqual({ href, isExternal: false });
  expect(parsePropertyTypePath(href)).toEqual({
    baseUrl: extractBaseUrl(id),
    propertyTypeId: id,
  });
  expect(parsePropertyTypePath(href.slice(0, -4))).toEqual({
    baseUrl: extractBaseUrl(id),
  });
});

it("opens property types without a HASH namespace", () => {
  const id = "https://example.org/properties/café/v/4";
  expect(parsePropertyTypePath(propertyTypePath(id))?.propertyTypeId).toBe(id);
});

it.each(["0", "-1", "4294967296", "1.5", "1invalid", "1/extra"])(
  "rejects invalid version %s",
  (version) => {
    expect(parsePropertyTypePath(`${path}/v/${version}`)).toBeNull();
  },
);

it.each(["%", "foo", "aGVsbG8="])(
  "handles malformed external IDs (%s)",
  (encoded) => {
    expect(
      parsePropertyTypePath(`/types/external/property-type/${encoded}/v/1`),
    ).toBeNull();
  },
);
