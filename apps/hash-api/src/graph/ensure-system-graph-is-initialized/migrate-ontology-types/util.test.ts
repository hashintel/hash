import { describe, expect, it } from "vitest";

import { blockProtocolDataTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  generateSystemEntityTypeSchema,
  generateSystemPropertyTypeSchema,
} from "./util";

import type { BaseUrl, VersionedUrl } from "@blockprotocol/type-system";

describe("generateSystemPropertyTypeSchema", () => {
  it("mixed array item types", () => {
    const text = { $ref: blockProtocolDataTypes.text.dataTypeId };
    const number = { $ref: blockProtocolDataTypes.number.dataTypeId };
    const schema = generateSystemPropertyTypeSchema({
      propertyTypeId: "https://hash.ai/@h/types/property-type/example/v/1",
      title: "Example",
      description: "An array of text and numbers.",
      possibleValues: [
        { type: "array", items: { oneOf: [text, number] }, minItems: 1 },
      ],
    });

    expect(schema.oneOf).toEqual([
      { type: "array", items: { oneOf: [text, number] }, minItems: 1 },
    ]);
  });
});

describe("generateSystemEntityTypeSchema", () => {
  it("preserves entity type metadata fields", () => {
    const entityTypeId =
      "https://hash.ai/@h/types/entity-type/example/v/1" as VersionedUrl;
    const labelProperty =
      "https://hash.ai/@h/types/property-type/name/" as BaseUrl;

    const schema = generateSystemEntityTypeSchema({
      entityTypeId,
      title: "Example",
      titlePlural: "Examples",
      description: "An example entity type.",
      inverse: {
        title: "Example Of",
        titlePlural: "Examples Of",
      },
      labelProperty,
      icon: "/icons/types/example.svg",
    });

    expect(schema).toMatchObject({
      $id: entityTypeId,
      title: "Example",
      titlePlural: "Examples",
      description: "An example entity type.",
      inverse: {
        title: "Example Of",
        titlePlural: "Examples Of",
      },
      labelProperty,
      icon: "/icons/types/example.svg",
    });
  });
});
