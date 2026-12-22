import { describe, expect, it } from "vitest";

import { mustHaveAtLeastOne } from "@blockprotocol/type-system";

import { layoutSchema, selectDefaultView, viewId, viewTargets } from "./model";

import type { View } from "./model";
import type {
  BaseUrl,
  ClosedMultiEntityType,
  EntityTypeWithMetadata,
  VersionedUrl,
  WebId,
} from "@blockprotocol/type-system";

const webId = "ab97f115-83eb-434d-909b-287e98083c1a" as WebId;

const makeType = (title: string, version = 1) => {
  const baseUrl =
    `https://example.com/@air/types/entity-type/${title.toLowerCase()}/` as BaseUrl;
  return {
    schema: { title, $id: `${baseUrl}v/${version}` as VersionedUrl },
    metadata: { webId, recordId: { baseUrl } },
  } as EntityTypeWithMetadata;
};
const building = makeType("Building");
const airport = makeType("Airport");
const terminal = makeType("Terminal");
const landmark = makeType("Landmark");

const targetsFor = (...types: EntityTypeWithMetadata[]) => {
  const parentIds = {
    [terminal.schema.$id]: [airport.schema.$id, building.schema.$id],
    [airport.schema.$id]: [building.schema.$id],
  };
  const closedType: ClosedMultiEntityType = {
    properties: {},
    allOf: mustHaveAtLeastOne(
      types.map(({ schema }) => ({
        ...schema,
        description: "",
        allOf: mustHaveAtLeastOne(
          [schema.$id, ...(parentIds[schema.$id] ?? [])].map(($id, depth) => ({
            $id,
            depth,
          })),
        ),
      })),
    ),
  };
  return viewTargets({
    closedType,
    parentIds,
    entityTypes: [terminal, airport, building, landmark],
  });
};

const viewsFor = (...types: EntityTypeWithMetadata[]): View[] =>
  targetsFor(...types).map((target) => ({
    ...target,
    name: target.type.schema.title,
    layout: { fields: [] },
  }));

describe("shared views", () => {
  it("uses separate type and instance records, stable across type versions", () => {
    const keys = (type: EntityTypeWithMetadata) =>
      viewTargets({ type, entityTypes: [], parentIds: {} }).map(
        (target) => viewId(target).entityId,
      );
    expect(new Set(keys(airport)).size).toBe(2);
    expect(keys(airport)).toEqual(keys(makeType("Airport", 2)));
    expect(keys(airport)).not.toEqual(keys(building));
  });

  it("keeps every inherited view selectable and uses the closest available one", () => {
    const views = viewsFor(terminal);
    expect(views.map((view) => view.name)).toEqual([
      "Terminal",
      "Airport",
      "Building",
    ]);
    expect(
      selectDefaultView(views, airport.metadata.recordId.baseUrl)?.name,
    ).toBe("Terminal");
    expect(selectDefaultView(views.slice(1))?.name).toBe("Airport");
    expect(selectDefaultView(views.slice(2))?.name).toBe("Building");
  });

  it("deduplicates ancestors and resolves redundant direct types by specificity", () => {
    const views = viewsFor(building, terminal, airport);
    expect(views).toHaveLength(3);
    expect(
      selectDefaultView(views, building.metadata.recordId.baseUrl)?.name,
    ).toBe("Terminal");
  });

  it("prefers a direct type to an unrelated inherited view", () => {
    const views = viewsFor(terminal, landmark).filter(
      (view) => view.name !== "Terminal",
    );
    expect(
      selectDefaultView(views, airport.metadata.recordId.baseUrl)?.name,
    ).toBe("Landmark");
  });

  it("uses the source only for ties, independent of type order", () => {
    for (const views of [
      viewsFor(airport, landmark),
      viewsFor(landmark, airport),
    ]) {
      expect(
        selectDefaultView(views, landmark.metadata.recordId.baseUrl)?.name,
      ).toBe("Landmark");
      expect(
        selectDefaultView(views, airport.metadata.recordId.baseUrl)?.name,
      ).toBe("Airport");
      expect(
        selectDefaultView(views, terminal.metadata.recordId.baseUrl),
      ).toBeUndefined();
      expect(
        selectDefaultView(views, building.metadata.recordId.baseUrl),
      ).toBeUndefined();
      expect(selectDefaultView(views)).toBeUndefined();
    }
    expect(selectDefaultView([])).toBeUndefined();
  });

  it("ignores removed and malformed configurations", () => {
    expect(layoutSchema.safeParse({ disabled: true }).success).toBe(false);
    expect(layoutSchema.safeParse({}).success).toBe(false);
    expect(layoutSchema.safeParse({ fields: ["not a URL"] }).success).toBe(
      false,
    );
    expect(
      layoutSchema.safeParse({
        fields: [],
        lookup: {
          direction: "invalid",
          columns: [],
          typeBaseUrl: airport.metadata.recordId.baseUrl,
        },
      }).success,
    ).toBe(false);
  });
});
