import { describe, expect, it } from "vitest";

import { mustHaveAtLeastOne } from "@blockprotocol/type-system";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { maxViews, readViews, writeViews, resolveView } from "./collection";
import {
  hasViewContent,
  lookupParts,
  layoutSchema,
  selectDefaultView,
  updateLabels,
  viewId,
  viewScope,
  viewTargets,
} from "./model";
import { editViewPath, readViewRoute, viewTabPath } from "./view-route";

import type { TableSettings, View } from "./model";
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
    id: viewId(target).entityUuid,
    isDefault: true,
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

describe("multiple layouts per type", () => {
  const target = targetsFor(airport)[0]!;
  const name = "https://example.com/types/property-type/name/" as BaseUrl;
  const original = { fields: [name] };
  const first = readViews(target, "Original", original)[0]!;
  const second = { id: generateUuid(), name: "Second", layout: original };
  it("associates a collection with the kind and unversioned type within its web", () => {
    expect(viewScope(target)).toBe(
      `entity:${airport.metadata.recordId.baseUrl}`,
    );
    expect(viewScope({ ...target, type: makeType("Airport", 2) })).toBe(
      viewScope(target),
    );
    expect(viewScope({ ...target, kind: "type" })).not.toBe(viewScope(target));
  });
  it("bounds shared collections before reading any layouts and allows editing at the limit", () => {
    const views = Array.from({ length: maxViews }, () => ({
      ...second,
      id: generateUuid(),
    }));
    expect(readViews(target, "", { views })).toHaveLength(maxViews);
    expect(readViews(target, "", { views: [...views, first] })).toEqual([]);
    expect(readViews(target, "", { views: [second, second] })).toHaveLength(1);
    expect(() => writeViews(views, first, "save")).toThrow();
    expect(writeViews(views, views[0]!, "save").views).toHaveLength(maxViews);
    const group = {
      ...target,
      views: readViews(target, "", { views }),
      editable: true,
    };
    const path = editViewPath("/airport", group);
    expect(readViewRoute(path, [group])?.target).toBeUndefined();
  });
  it("saves a standalone file panel without copying a sample file into the shared view", () => {
    const panel = {
      id: generateUuid(),
      direction: "outgoing",
      label: "Terminal map",
      format: "image",
    } as const;
    const layout = { fields: [], filePreviews: [panel] };
    expect(hasViewContent(layout)).toBe(true);
    const views = writeViews([], { ...second, layout }, "save");
    expect(readViews(target, "", views)[0]?.layout).toEqual(layout);
    expect(readViews({ ...target, kind: "type" }, "", views)).toEqual([]);
    expect(
      layoutSchema.safeParse({ ...layout, filePreviews: [panel, panel] })
        .success,
    ).toBe(false);
    expect(
      layoutSchema.parse({
        fields: [],
        filePreviews: [{ ...panel, url: "https://example.com/temporary" }],
      }),
    ).toEqual(layout);
  });
  it("round-trips a shared table's sort, grouping and filters without adding view filters", () => {
    const table: TableSettings = {
      sort: { field: "entity", direction: "descending" },
      groupBy: name,
      filters: [
        {
          id: generateUuid(),
          baseUrl: name,
          title: "Name",
          kind: "string",
          operator: "contains",
          value: "North",
        },
      ],
    };
    const saved = writeViews(
      [first],
      {
        ...second,
        layout: {
          fields: [],
          lookup: {
            typeBaseUrl: terminal.metadata.recordId.baseUrl,
            direction: "outgoing",
            columns: [name],
            table,
          },
        },
      },
      "save",
    );
    const views = readViews(target, "", JSON.parse(JSON.stringify(saved)));
    expect(views[1]?.layout.lookup?.table).toEqual(table);
    expect(views[1]?.layout.lookup?.filters).toBeUndefined();
    expect(views[0]?.layout).toEqual(original);
  });

  it("keeps old links and layouts after adding a view, renaming it and changing the default", () => {
    const collection = writeViews([first], second, "save");
    const views = readViews(target, "", collection);
    expect(views.map((item) => item.name)).toEqual(["Original", "Second"]);
    expect(selectDefaultView(views)?.name).toBe("Original");
    expect(resolveView(views, undefined, second.id)?.name).toBe("Second");
    const promoted = readViews(
      target,
      "",
      writeViews(views, { ...second, name: "Renamed" }, "default"),
    );
    expect(selectDefaultView(promoted)?.name).toBe("Renamed");
    expect(
      resolveView(promoted, undefined, airport.metadata.recordId.baseUrl)?.name,
    ).toBe("Renamed");
    expect(resolveView(promoted, undefined, first.id)?.name).toBe("Original");
    expect(promoted[1]?.layout).toEqual(original);
  });
  it("breaks ties by type, then uses its designated default", () => {
    const airportViews = readViews(
      target,
      "",
      writeViews([first], second, "default"),
    );
    const all = [...airportViews, ...viewsFor(landmark)];
    expect(selectDefaultView(all)).toBeUndefined();
    expect(
      selectDefaultView(all, airport.metadata.recordId.baseUrl)?.name,
    ).toBe("Second");
    expect(
      selectDefaultView(
        [...airportViews, ...viewsFor(terminal)],
        airport.metadata.recordId.baseUrl,
      )?.name,
    ).toBe("Terminal");
  });
  it("only removes the selected item and promotes the next view", () => {
    const remaining = readViews(
      target,
      "",
      writeViews([first, second], first, "remove"),
    );
    expect(selectDefaultView(remaining)?.name).toBe("Second");
    expect(
      readViews(target, "", writeViews(remaining, second, "remove")),
    ).toEqual([]);
  });
  it("round trips individual metrics without adding removed columns back", () => {
    const old = {
      typeBaseUrl: airport.metadata.recordId.baseUrl,
      direction: "instances" as const,
      metric: name,
      columns: [],
    };
    const parts = lookupParts(old);
    expect(parts.metrics.map((item) => item.operation)).toEqual([
      "count",
      "sum",
      "average",
    ]);
    expect(parts.columns).toEqual([name]);
    const lookup = {
      direction: old.direction,
      typeBaseUrl: old.typeBaseUrl,
      columns: [],
      metrics: parts.metrics.slice(2),
    };
    const typeTarget = viewTargets({
      type: airport,
      parentIds: {},
      entityTypes: [],
    })[0]!;
    const config = writeViews(
      [],
      { ...second, layout: { fields: [], lookup } },
      "save",
    );
    expect(readViews(typeTarget, "", config)[0]?.layout.lookup).toEqual(lookup);
    expect(readViews(target, "", config)).toHaveLength(0);
  });
});

describe("shared view routes", () => {
  const view = viewsFor(airport)[0]!;
  const group = { ...view, editable: true, views: [view] };

  it.each([
    "/@alice/types/entity-type/airport",
    "/@alice/types/entity-type/airport/v/1?tab=definition",
    "/@alice/entities/123?fromType=airport&tab=overview",
  ])(
    "reopens the selected editor and preserves the return page for %s",
    (page) => {
      const path = editViewPath(page, group, view);
      expect(path).toContain(`/views/${view.id}/edit`);
      expect(readViewRoute(path, [group])).toEqual({
        page,
        target: { source: view, group, creating: false },
      });
      expect(readViewRoute(page, [group])).toBeUndefined();
    },
  );

  it("recognizes only a complete, trailing edit path", () => {
    const page = "/@alice/types/entity-type/airport/v/1";
    const path = editViewPath(page, group, view);
    expect(readViewRoute(`${path}/?tab=definition`, [group])?.page).toBe(
      `${page}?tab=definition`,
    );
    expect(readViewRoute(`${path}/extra`, [group])).toBeUndefined();
    expect(readViewRoute(`${page}/views//edit`, [group])).toBeUndefined();
  });

  it("identifies new views separately from their templates", () => {
    const page = "/@alice/entities/123?fromType=airport";
    expect(readViewRoute(editViewPath(page, group), [group])?.target).toEqual({
      group,
      creating: true,
      source: undefined,
    });
    const template = editViewPath(page, group, view, true);
    expect(readViewRoute(template, [group])).toEqual({
      page,
      target: { group, creating: true, source: view },
    });
    expect(
      readViewRoute(template, [{ ...group, views: [] }])?.target,
    ).toBeUndefined();
    expect(viewTabPath(page, view.id)).toBe(`${page}&tab=${view.id}`);
  });

  it("never opens an inaccessible or missing view for editing", () => {
    const path = editViewPath("/@alice/entities/123", group, view);
    expect(
      readViewRoute(path, [{ ...group, editable: false }])?.target,
    ).toBeUndefined();
    expect(readViewRoute(path, [])?.target).toBeUndefined();
  });
});

describe("editing dashboard items", () => {
  const city = "https://example.com/types/property-type/city/" as BaseUrl;
  const gates = "https://example.com/types/property-type/gates/" as BaseUrl;
  it("keeps labels on reorder and drops deleted or reset labels", () => {
    const labels = { [city]: "Location", [gates]: "Total gates" };
    expect(updateLabels([gates, city], labels)).toEqual(labels);
    expect(updateLabels([gates], labels)).toEqual({ [gates]: "Total gates" });
    expect(updateLabels([city], labels, { field: city })).toBeUndefined();
    expect(
      updateLabels([city], labels, { field: city, label: "Host city" }),
    ).toEqual({ [city]: "Host city" });
  });
  it("saves independent labels for featured properties, metrics and columns", () => {
    const layout = {
      fields: [city],
      fieldLabels: { [city]: "Location" },
      lookup: {
        direction: "outgoing",
        typeBaseUrl: airport.metadata.recordId.baseUrl,
        metrics: [
          { operation: "average", property: gates, label: "Gates per airport" },
        ],
        columns: [city],
        columnLabels: { [city]: "Destination" },
      },
    };
    expect(layoutSchema.parse(layout)).toEqual(layout);
  });
});

describe("views supplied by HASH", () => {
  it.each([
    "company",
    "airport",
    "airline",
    "flight",
    "academicPaper",
    "studyRecord",
    "purchaseOrder",
  ] as const)("provides overridable layouts for %s", (key) => {
    const system = systemEntityTypes[key];
    const type = makeType(key);
    type.metadata.recordId.baseUrl = system.entityTypeBaseUrl;
    const targets = viewTargets({ type, entityTypes: [], parentIds: {} });
    expect(targets).toHaveLength(2);
    for (const target of targets) {
      const [original] = readViews(target, undefined, undefined);
      expect(original?.isDefault).toBe(true);
      expect(
        readViews(target, "Saved", writeViews([], original!, "save")),
      ).toEqual([original]);
      expect(
        readViews(
          target,
          "Saved",
          writeViews([original!], { ...original!, name: "New label" }, "save"),
        )[0]?.name,
      ).toBe("New label");
      expect(readViews(target, "Removed", { views: [] })).toEqual([]);
    }
  });
  it("does not match a user type with the same name", () => {
    expect(readViews(targetsFor(airport)[0]!, undefined, undefined)).toEqual(
      [],
    );
  });
});
