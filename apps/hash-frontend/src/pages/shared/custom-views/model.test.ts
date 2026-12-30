import { describe, expect, it, vi } from "vitest";

import { mustHaveAtLeastOne } from "@blockprotocol/type-system";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { builtInViews } from "./built-in-views";
import { maxViews, readViews, writeView, resolveView } from "./collection";
import {
  hasViewContent,
  layoutSchema,
  selectDefaultView,
  updateLabels,
  updateSchedules,
  viewId,
  viewScope,
  viewTargets,
} from "./model";
import {
  editViewPath,
  readViewRoute,
  viewTabPath,
  withOriginatingType,
} from "./view-route";

import type { ViewRecord } from "./collection";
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

const record = (
  configuration: unknown,
  createdAt = "2026-01-01T00:00:00.000Z",
): ViewRecord => ({
  configuration,
  createdAt,
  editable: true,
  entityId: `${webId}~${generateUuid()}` as ViewRecord["entityId"],
  editionId: generateUuid() as ViewRecord["editionId"],
});

describe("multiple layouts per type", () => {
  const target = targetsFor(airport)[0]!;
  const name = "https://example.com/types/property-type/name/" as BaseUrl;
  const original = { fields: [name] };
  const first = { id: generateUuid(), name: "Original", layout: original };
  const firstRecord = record(
    writeView(first, false, false),
    "2025-01-01T00:00:00.000Z",
  );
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
    const records = views.map((item) => record(writeView(item, false, false)));
    expect(readViews(target, records)).toHaveLength(maxViews);
    expect(readViews(target, [...records, firstRecord])).toBeUndefined();
    expect(readViews(target, [firstRecord, firstRecord])).toBeUndefined();
    for (const broken of [
      original,
      undefined,
      { views: [first] },
      { ...writeView(second, true, false), views: [first] },
      { view: { ...second, id: "bad" }, published: false },
    ]) {
      expect(readViews(target, [firstRecord, record(broken)])).toBeUndefined();
    }
    expect(readViews(target, [])).toEqual([]);
    const group = {
      ...target,
      views: readViews(target, records)!,
      editable: true,
    };
    const path = editViewPath("/airport", group);
    expect(readViewRoute(path, [group])?.target).toBeUndefined();
    expect(
      readViewRoute(editViewPath("/airport", group, group.views[0]), [group])
        ?.target,
    ).toBeDefined();
  });

  it("keeps each view’s history, filters and public setting on its own record", () => {
    const privateView = record(writeView(first, false, false));
    const published = writeView(second, true, true);
    expect(JSON.stringify(published)).not.toContain(first.id);
    expect(published.published).toBe(true);
    const records = [privateView, record(published)];
    const shared = readViews(target, records)!;
    expect(shared[0]?.record).toMatchObject({
      published: true,
      entityId: records[1]!.entityId,
    });
    expect(shared[1]?.record?.published).toBe(false);
    const saved = writeView(second, false, true, shared[0]);
    expect(saved.published).toBe(false);
    expect(saved.promotedAt).toBe(published.promotedAt);
    expect(readViews(target, [privateView])?.[0]?.isDefault).toBe(true);
    expect(readViews(target, [record(published)])?.map(({ id }) => id)).toEqual(
      [second.id],
    );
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
    const views = [record(writeView({ ...second, layout }, false, false))];
    expect(readViews(target, views)?.[0]?.layout).toEqual(layout);
    expect(readViews({ ...target, kind: "type" }, views)).toBeUndefined();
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
    const saved = writeView(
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
      false,
      false,
    );
    const views = readViews(target, [
      firstRecord,
      record(JSON.parse(JSON.stringify(saved))),
    ])!;
    expect(views[1]?.layout.lookup?.table).toEqual(table);
    expect(views[1]?.layout.lookup?.filters).toBeUndefined();
    expect(views[0]?.layout).toEqual(original);
  });

  it("keeps old links and layouts after adding a view, renaming it and changing the default", () => {
    const collection = [firstRecord, record(writeView(second, false, false))];
    const views = readViews(target, collection)!;
    expect(views.map((item) => item.name)).toEqual(["Original", "Second"]);
    expect(selectDefaultView(views)?.name).toBe("Original");
    expect(resolveView(views, undefined, second.id)?.name).toBe("Second");
    const promoted = readViews(target, [
      firstRecord,
      record(writeView({ ...second, name: "Renamed" }, false, true)),
    ])!;
    expect(selectDefaultView(promoted)?.name).toBe("Renamed");
    expect(
      resolveView(promoted, undefined, airport.metadata.recordId.baseUrl)?.name,
    ).toBe("Renamed");
    expect(resolveView(promoted, undefined, first.id)?.name).toBe("Original");
    expect(promoted[1]?.layout).toEqual(original);
  });
  it("breaks ties by type, then uses its designated default", () => {
    const airportViews = readViews(target, [
      firstRecord,
      record(writeView(second, false, true)),
    ])!;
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
    const remaining = readViews(target, [
      record(writeView(second, false, false)),
    ])!;
    expect(selectDefaultView(remaining)?.name).toBe("Second");
    expect(readViews(target, [])).toEqual([]);
  });
  it("round trips individual metrics without adding removed columns back", () => {
    const lookup = {
      typeBaseUrl: airport.metadata.recordId.baseUrl,
      direction: "instances" as const,
      columns: [],
      metrics: [{ operation: "average" as const, property: name }],
    };
    const typeTarget = viewTargets({
      type: airport,
      parentIds: {},
      entityTypes: [],
    })[0]!;
    const config = [
      record(
        writeView({ ...second, layout: { fields: [], lookup } }, false, false),
      ),
    ];
    expect(readViews(typeTarget, config)?.[0]?.layout.lookup).toEqual(lookup);
    expect(readViews(target, config)).toBeUndefined();
  });
});

describe("shared view routes", () => {
  it("retains a multi-type entity’s origin and draft across Definition and History", () => {
    const origin = airport.metadata.recordId.baseUrl;
    const path = withOriginatingType(
      "/@alice/entities/123?draftId=abc",
      origin,
    );
    for (const tab of ["overview", "history"]) {
      const url = new URL(viewTabPath(path, tab), "https://example.com");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        draftId: "abc",
        fromType: origin,
        tab,
      });
    }
  });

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

  it("identifies new views by their scope", () => {
    const page = "/@alice/entities/123?fromType=airport";
    expect(readViewRoute(editViewPath(page, group), [group])?.target).toEqual({
      group,
      creating: true,
      source: undefined,
    });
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
  it("omits development fixtures from production dashboards", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      for (const key of [
        "airport",
        "airline",
        "flight",
        "studyRecord",
        "purchaseOrder",
        "salesOrder",
        "shipment",
      ] as const) {
        const type = makeType(key);
        type.metadata.recordId.baseUrl =
          systemEntityTypes[key].entityTypeBaseUrl;
        const [target] = viewTargets({ type, entityTypes: [], parentIds: {} });
        expect(builtInViews(target!)).toHaveLength(
          ["purchaseOrder", "salesOrder", "shipment"].includes(key) ? 1 : 0,
        );
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    "company",
    "airport",
    "airline",
    "flight",
    "academicPaper",
    "studyRecord",
    "purchaseOrder",
    "salesOrder",
    "shipment",
  ] as const)("provides overridable layouts for %s", (key) => {
    const system = systemEntityTypes[key];
    const type = makeType(key);
    type.metadata.recordId.baseUrl = system.entityTypeBaseUrl;
    const targets = viewTargets({ type, entityTypes: [], parentIds: {} });
    expect(targets).toHaveLength(2);
    for (const target of targets) {
      const [original] = builtInViews(target);
      expect(original?.isDefault).toBe(true);
      const overrides = [
        record(writeView({ ...original!, name: "New label" }, false, false)),
      ];
      const views = readViews(target, overrides);
      expect(views).toHaveLength(1);
      expect(views?.[0]?.name).toBe("New label");
      expect(readViews(target, [])).toEqual([original]);
    }
  });
  it.each([
    ["salesOrder", "salesOrderItem"],
    ["shipment", "delivery"],
  ] as const)("lists the linked records of a %s", (key, linkedKey) => {
    const type = makeType(key);
    type.metadata.recordId.baseUrl = systemEntityTypes[key].entityTypeBaseUrl;
    const [directory, detail] = viewTargets({
      type,
      entityTypes: [],
      parentIds: {},
    }).map((target) => builtInViews(target)[0]?.layout);
    for (const layout of [directory, detail]) {
      expect(layoutSchema.safeParse(layout).success).toBe(true);
    }
    expect(directory?.lookup).toMatchObject({
      direction: "instances",
      typeBaseUrl: systemEntityTypes[key].entityTypeBaseUrl,
    });
    expect(detail?.lookup).toMatchObject({
      direction: "outgoing",
      typeBaseUrl: systemEntityTypes[linkedKey].entityTypeBaseUrl,
    });
  });
  it("finds a shipment's deliveries through its shipment items", () => {
    const type = makeType("shipment");
    type.metadata.recordId.baseUrl =
      systemEntityTypes.shipment.entityTypeBaseUrl;
    const [, detail] = viewTargets({ type, entityTypes: [], parentIds: {} });
    const lookup = builtInViews(detail!)[0]?.layout.lookup;
    expect(lookup?.through).toEqual({
      typeBaseUrl: systemEntityTypes.shipmentItem.entityTypeBaseUrl,
      direction: "outgoing",
    });
    for (const direction of ["instances", "matching"] as const) {
      expect(
        layoutSchema.safeParse({ fields: [], lookup: { ...lookup, direction } })
          .success,
      ).toBe(false);
    }
  });
  it("does not match a user type with the same name", () => {
    expect(builtInViews(targetsFor(airport)[0]!)).toEqual([]);
  });
});

describe("updateSchedules", () => {
  const [start, end] = ["start", "end"].map(
    (name) =>
      `https://example.com/@air/types/property-type/${name}/` as BaseUrl,
  ) as [BaseUrl, BaseUrl];
  const own = { property: start };
  const linked = { property: end, linked: true as const };

  it("keeps the setting with its property and drops it on removal", () => {
    expect(updateSchedules([end, start], { [start]: own })).toEqual({
      [start]: own,
    });
    expect(updateSchedules([end], { [start]: own })).toBeUndefined();
  });

  it("applies an edit to one property", () => {
    expect(
      updateSchedules(
        [start, end],
        { [start]: own },
        { field: end, schedule: linked },
      ),
    ).toEqual({ [start]: own, [end]: linked });
    expect(
      updateSchedules([start], { [start]: own }, { field: start }),
    ).toBeUndefined();
  });

  it("is kept when a layout is read", () => {
    const layout = { fields: [start], fieldSchedules: { [start]: linked } };
    expect(layoutSchema.parse(layout)).toEqual(layout);
  });
});
