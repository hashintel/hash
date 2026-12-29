import { expect, it } from "vitest";

import { extractBaseUrl } from "@blockprotocol/type-system";

import { propertyTypeUses } from "./property-type-uses";

import type {
  EntityType,
  PropertyType,
  VersionedUrl,
} from "@blockprotocol/type-system";

const id: VersionedUrl = "https://example.com/types/property-type/code/v/1";
const field = extractBaseUrl(id);
const entity = (
  name: string,
  version: number,
  properties: EntityType["properties"],
) => ({
  schema: {
    $id: `https://example.com/types/entity-type/${name}/v/${version}`,
    title: name,
    properties,
  } as EntityType,
});

it("tracks only the referenced version, including arrays and older parents of current types", () => {
  const airport = entity("airport", 1, {
    [field]: { type: "array", items: { $ref: id } },
  });
  const newer = entity("airport", 2, {
    [field]: { $ref: "https://example.com/types/property-type/code/v/2" },
  });
  const terminal = entity("terminal", 1, {});
  const station = entity("station", 1, { [field]: { $ref: id } });
  expect(
    propertyTypeUses(
      id,
      [airport, newer, terminal, station],
      [newer, terminal, station],
      { [terminal.schema.$id]: [airport.schema.$id] },
      [],
    ),
  ).toEqual([
    { schema: station.schema, inherited: false },
    { schema: terminal.schema, inherited: true },
  ]);
});

it("finds property references inside arrays of objects", () => {
  const nested = {
    schema: {
      $id: "https://example.com/types/property-type/route/v/1",
      title: "Route",
      description: "A list of stops",
      $schema:
        "https://blockprotocol.org/types/modules/graph/0.3/schema/property-type",
      kind: "propertyType",
      oneOf: [
        {
          type: "array",
          items: {
            oneOf: [{ type: "object", properties: { [field]: { $ref: id } } }],
          },
        },
      ],
    } satisfies PropertyType,
  };
  expect(propertyTypeUses(id, [], [], {}, [nested])).toEqual([
    { schema: nested.schema, inherited: false },
  ]);
});
