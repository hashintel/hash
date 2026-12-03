import { describe, expect, it } from "vitest";

import { formatUuid, toUuid, type SDCPN } from "@hashintel/petrinaut-core";

import {
  migrateInitialMarkingForTypeChanges,
  snapshotTypeElements,
} from "./migrate-initial-marking";

const NIL_UUID_STRING = "00000000-0000-0000-0000-000000000000";

const makeSDCPN = (): SDCPN => ({
  places: [
    {
      id: "Pool",
      colorId: "Particle",
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "Plain",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [
    {
      id: "Particle",
      iconSlug: "circle",
      displayColor: "#34a0fa",
      elements: [
        { id: "mass", type: "real" },
        { id: "count", type: "integer" },
      ],
    },
  ],
  differentialEquations: [],
  parameters: [],
  components: [
    {
      id: "Inner",
      places: [
        {
          id: "SubPool",
          colorId: "SubToken",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      types: [
        {
          id: "SubToken",
          iconSlug: "square",
          displayColor: "#ff0000",
          elements: [{ id: "level", type: "real" }],
        },
      ],
      differentialEquations: [],
      parameters: [],
    },
  ],
});

describe("migrateInitialMarkingForTypeChanges", () => {
  it("returns null when type schemas did not change (including pure additions and reorders)", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    // Pure addition + reorder: records keyed by attribute id need no migration.
    after.types[0]!.elements = [
      { id: "count", type: "integer" },
      { id: "mass", type: "real" },
      { id: "label", type: "string" },
    ];

    expect(
      migrateInitialMarkingForTypeChanges({
        initialMarking: { Pool: [{ mass: 1.5, count: 2 }] },
        previousTypeElements,
        sdcpn: after,
      }),
    ).toBeNull();
  });

  it("re-keys renamed elements", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    after.types[0]!.elements[0]!.id = "mass_kg";

    const migrated = migrateInitialMarkingForTypeChanges({
      initialMarking: {
        Pool: [
          { mass: 1.5, count: 2 },
          { mass: 2.5, count: 3 },
        ],
      },
      previousTypeElements,
      sdcpn: after,
    });

    expect(migrated).toEqual({
      Pool: [
        { mass_kg: 1.5, count: 2 },
        { mass_kg: 2.5, count: 3 },
      ],
    });
  });

  it("coerces re-typed elements, falling back to defaults when coercion fails", () => {
    const before = makeSDCPN();
    before.types[0]!.elements = [
      { id: "mass", type: "real" },
      { id: "count", type: "integer" },
      { id: "label", type: "string" },
      { id: "flag", type: "integer" },
      { id: "tag", type: "integer" },
    ];
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    after.types[0]!.elements = [
      { id: "mass", type: "integer" },
      { id: "count", type: "integer" },
      { id: "label", type: "integer" },
      { id: "flag", type: "boolean" },
      { id: "tag", type: "uuid" },
    ];

    const migrated = migrateInitialMarkingForTypeChanges({
      initialMarking: {
        Pool: [{ mass: 1.7, count: 2, label: "abc", flag: 0, tag: 42 }],
      },
      previousTypeElements,
      sdcpn: after,
    });

    expect(migrated).toEqual({
      Pool: [
        {
          mass: 2, // real 1.7 → integer rounds
          count: 2,
          label: 0, // "abc" → integer falls back to default
          flag: false, // 0 → boolean
          tag: formatUuid(toUuid(42)), // number → canonical UUIDv5 string
        },
      ],
    });
  });

  it("uses the nil UUID string for missing values coerced to uuid", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    after.types[0]!.elements[1] = { id: "count", type: "uuid" };

    const migrated = migrateInitialMarkingForTypeChanges({
      initialMarking: { Pool: [{ mass: 1.5 }] },
      previousTypeElements,
      sdcpn: after,
    });

    expect(migrated).toEqual({
      Pool: [{ mass: 1.5, count: NIL_UUID_STRING }],
    });
  });

  it("drops keys of removed elements and stale keys", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    after.types[0]!.elements = [{ id: "mass", type: "real" }];

    const migrated = migrateInitialMarkingForTypeChanges({
      initialMarking: {
        Pool: [{ mass: 1.5, count: 2, stale: "junk" }],
      },
      previousTypeElements,
      sdcpn: after,
    });

    expect(migrated).toEqual({ Pool: [{ mass: 1.5 }] });
  });

  it("skips uncoloured (number) markings and untouched places", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    after.types[0]!.elements[0]!.id = "mass_kg";

    const untouchedRecords = [{ level: 1 }];
    const migrated = migrateInitialMarkingForTypeChanges({
      initialMarking: {
        Pool: [{ mass: 1.5, count: 2 }],
        Plain: 5,
        SubPool: untouchedRecords,
      },
      previousTypeElements,
      sdcpn: after,
    });

    expect(migrated).not.toBeNull();
    expect(migrated!.Plain).toBe(5);
    // Unchanged place keeps its identity (no render churn for readers).
    expect(migrated!.SubPool).toBe(untouchedRecords);
  });

  it("migrates component types and component places", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    after.components![0]!.types[0]!.elements[0]!.id = "water_level";

    const migrated = migrateInitialMarkingForTypeChanges({
      initialMarking: { SubPool: [{ level: 0.3 }] },
      previousTypeElements,
      sdcpn: after,
    });

    expect(migrated).toEqual({ SubPool: [{ water_level: 0.3 }] });
  });

  it("reads the token type of the net that holds the place", () => {
    // The root net and the component each have a type `Particle`.
    const withSharedTypeId = (): SDCPN => {
      const sdcpn = makeSDCPN();
      const component = sdcpn.components![0]!;
      component.types[0]!.id = "Particle";
      component.places[0]!.colorId = "Particle";
      return sdcpn;
    };
    const previousTypeElements = snapshotTypeElements(withSharedTypeId());

    const after = withSharedTypeId();
    after.types[0]!.elements = [{ id: "mass", type: "real" }];

    const componentRecords = [{ level: 1, count: 3 }];
    const migrated = migrateInitialMarkingForTypeChanges({
      initialMarking: {
        Pool: [{ mass: 1.5, count: 2 }],
        SubPool: componentRecords,
      },
      previousTypeElements,
      sdcpn: after,
    });

    expect(migrated).toEqual({
      Pool: [{ mass: 1.5 }],
      SubPool: [{ level: 1, count: 3 }],
    });
    expect(migrated!.SubPool).toBe(componentRecords);
  });

  it("does not read an element removed and another added as a rename", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    after.types[0]!.elements = [
      { id: "count", type: "integer" },
      { id: "weight", type: "real" },
    ];

    expect(
      migrateInitialMarkingForTypeChanges({
        initialMarking: { Pool: [{ mass: 1.5, count: 2 }] },
        previousTypeElements,
        sdcpn: after,
      }),
    ).toEqual({ Pool: [{ count: 2 }] });
  });

  it("returns null when records already match the new schema", () => {
    const before = makeSDCPN();
    const previousTypeElements = snapshotTypeElements(before);

    const after = makeSDCPN();
    // Element removed, but no record ever stored a value for it.
    after.types[0]!.elements = [{ id: "mass", type: "real" }];

    expect(
      migrateInitialMarkingForTypeChanges({
        initialMarking: { Pool: [{ mass: 1.5 }] },
        previousTypeElements,
        sdcpn: after,
      }),
    ).toBeNull();
  });
});
