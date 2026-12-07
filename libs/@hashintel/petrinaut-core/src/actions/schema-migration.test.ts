import { describe, expect, test } from "vitest";

import { createJsonDocHandle } from "../handle";
import { createPetrinaut } from "../instance/instance";
import { scenarioSchema } from "../schemas/scenario-schema";
import { formatUuid, toUuid } from "../tokens/uuid";
import { migrateScenarioRowsForTypeEdit } from "./schema-migration";

import type { Place, SDCPN } from "../types/sdcpn";

const NIL_UUID_STRING = "00000000-0000-0000-0000-000000000000";

const makePlace = (id: string, colorId: string | null): Place => ({
  id,
  colorId,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const makeBaseSDCPN = (): SDCPN => ({
  places: [makePlace("Beam", "Particle"), makePlace("Counter", null)],
  transitions: [],
  types: [
    {
      id: "Particle",
      iconSlug: "circle",
      displayColor: "#34a0fa",
      elements: [
        { id: "mass", type: "real" },
        { id: "count", type: "integer" },
        { id: "label", type: "string" },
      ],
    },
  ],
  differentialEquations: [],
  parameters: [],
  // A net of its own: its `Particle` and its `Beam` are not the document's,
  // though they share their ids.
  components: [
    {
      id: "Inner",
      places: [makePlace("Beam", "Particle"), makePlace("Held", "Particle")],
      transitions: [],
      types: [
        {
          id: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [{ id: "charge", type: "integer" }],
        },
      ],
      differentialEquations: [],
      parameters: [],
    },
  ],
  scenarios: [
    {
      id: "Baseline",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "per_place",
        content: {
          Beam: [
            [1.5, 2, "alpha"],
            [2.5, 3, "beta"],
          ],
          // No place of the document: a place of the component `Inner`.
          Held: [[9.5, 7, "gamma"]],
          Counter: "5",
        },
      },
    },
    {
      id: "Coded",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "code",
        content: "return {};",
      },
    },
  ],
});

const cloneSDCPN = (sdcpn: SDCPN): SDCPN =>
  (
    globalThis as typeof globalThis & {
      structuredClone: <Value>(value: Value) => Value;
    }
  ).structuredClone(sdcpn);

const createInstance = (initial: SDCPN = makeBaseSDCPN()) =>
  createPetrinaut({
    document: createJsonDocHandle({ initial: cloneSDCPN(initial) }),
  });

const getScenarioRows = (
  sdcpn: SDCPN,
  placeId: string,
): (number | boolean | string)[][] => {
  const scenario = sdcpn.scenarios![0]!;
  if (scenario.initialState.type !== "per_place") {
    throw new Error("expected per_place scenario");
  }
  const rows = scenario.initialState.content[placeId];
  if (!Array.isArray(rows)) {
    throw new Error(`expected rows for ${placeId}`);
  }
  return rows;
};

describe("migrateScenarioRowsForTypeEdit", () => {
  test("move applies the same permutation the elements array received", () => {
    const sdcpn = cloneSDCPN(makeBaseSDCPN());
    // Mirror the element move (index 0 → index 2) on the type itself first.
    const [moved] = sdcpn.types[0]!.elements.splice(0, 1);
    sdcpn.types[0]!.elements.splice(2, 0, moved!);

    migrateScenarioRowsForTypeEdit(sdcpn, "Particle", {
      kind: "move",
      fromIndex: 0,
      toIndex: 2,
    });

    expect(getScenarioRows(sdcpn, "Beam")).toEqual([
      [2, "alpha", 1.5],
      [3, "beta", 2.5],
    ]);
  });

  test("fills ragged rows with element defaults", () => {
    const sdcpn = cloneSDCPN(makeBaseSDCPN());
    const scenario = sdcpn.scenarios![0]!;
    if (scenario.initialState.type !== "per_place") {
      throw new Error("expected per_place scenario");
    }
    scenario.initialState.content.Beam = [[1.5]];

    sdcpn.types[0]!.elements.push({ id: "serial", type: "uuid" });
    migrateScenarioRowsForTypeEdit(sdcpn, "Particle", {
      kind: "add",
      element: sdcpn.types[0]!.elements[3]!,
    });

    // Missing integer/string cells default to 0/"" and the new uuid column
    // defaults to the nil UUID string.
    expect(getScenarioRows(sdcpn, "Beam")).toEqual([
      [1.5, 0, "", NIL_UUID_STRING],
    ]);
  });

  test("ignores types with no colored places and unknown types", () => {
    const sdcpn = cloneSDCPN(makeBaseSDCPN());
    const before = cloneSDCPN(sdcpn).scenarios;
    migrateScenarioRowsForTypeEdit(sdcpn, "Unknown", {
      kind: "remove",
      index: 0,
    });
    expect(sdcpn.scenarios).toEqual(before);
  });
});

describe("scenario row migration through actions", () => {
  test("addTypeElement appends default cells to the rows of the document's places, and to no row under the id of a place of a component", () => {
    const instance = createInstance();

    instance.mutations.addTypeElement({
      typeId: "Particle",
      element: { id: "serial", type: "uuid" },
    });

    const definition = instance.definition.get();
    expect(getScenarioRows(definition, "Beam")).toEqual([
      [1.5, 2, "alpha", NIL_UUID_STRING],
      [2.5, 3, "beta", NIL_UUID_STRING],
    ]);
    expect(getScenarioRows(definition, "Held")).toEqual([[9.5, 7, "gamma"]]);
  });

  test("removeTypeElement splices the matching column out of each row", () => {
    const instance = createInstance();

    instance.mutations.removeTypeElement({
      typeId: "Particle",
      elementId: "count",
    });

    const definition = instance.definition.get();
    expect(getScenarioRows(definition, "Beam")).toEqual([
      [1.5, "alpha"],
      [2.5, "beta"],
    ]);
    expect(getScenarioRows(definition, "Held")).toEqual([[9.5, 7, "gamma"]]);
  });

  test("moveTypeElement permutes row columns, clamping out-of-range targets", () => {
    const instance = createInstance();

    instance.mutations.moveTypeElement({
      typeId: "Particle",
      elementId: "mass",
      toIndex: 99,
    });

    const definition = instance.definition.get();
    expect(definition.types[0]!.elements.map((el) => el.id)).toEqual([
      "count",
      "label",
      "mass",
    ]);
    expect(getScenarioRows(definition, "Beam")).toEqual([
      [2, "alpha", 1.5],
      [3, "beta", 2.5],
    ]);
  });

  test("changing an element type coerces cells, with default fallback", () => {
    const instance = createInstance();

    // real → integer: 1.5 rounds to 2 (and 2.5 to 3, banker-free Math.round).
    instance.mutations.updateTypeElement({
      typeId: "Particle",
      elementId: "mass",
      update: { type: "integer" },
    });
    expect(getScenarioRows(instance.definition.get(), "Beam")).toEqual([
      [2, 2, "alpha"],
      [3, 3, "beta"],
    ]);

    // string "alpha" → integer: not numeric, falls back to the default 0.
    instance.mutations.updateTypeElement({
      typeId: "Particle",
      elementId: "label",
      update: { type: "integer" },
    });
    expect(getScenarioRows(instance.definition.get(), "Beam")).toEqual([
      [2, 2, 0],
      [3, 3, 0],
    ]);

    // integer → boolean: nonzero numbers become true.
    instance.mutations.updateTypeElement({
      typeId: "Particle",
      elementId: "label",
      update: { type: "boolean" },
    });
    expect(getScenarioRows(instance.definition.get(), "Beam")).toEqual([
      [2, 2, false],
      [3, 3, false],
    ]);

    // integer → uuid: numbers convert deterministically to canonical
    // lowercase UUIDv5 strings.
    instance.mutations.updateTypeElement({
      typeId: "Particle",
      elementId: "count",
      update: { type: "uuid" },
    });
    expect(getScenarioRows(instance.definition.get(), "Beam")).toEqual([
      [2, formatUuid(toUuid(2)), false],
      [3, formatUuid(toUuid(3)), false],
    ]);
    expect(getScenarioRows(instance.definition.get(), "Held")).toEqual([
      [9.5, 7, "gamma"],
    ]);
  });

  test("an edit of a token type of a component migrates no rows, whatever ids its net shares with the document's", () => {
    const instance = createInstance();
    const scenariosBefore = instance.definition.get().scenarios;

    instance.mutations.addTypeElement({
      targetComponentId: "Inner",
      typeId: "Particle",
      element: { id: "spin", type: "real" },
    });
    instance.mutations.moveTypeElement({
      targetComponentId: "Inner",
      typeId: "Particle",
      elementId: "spin",
      toIndex: 0,
    });
    instance.mutations.updateTypeElement({
      targetComponentId: "Inner",
      typeId: "Particle",
      elementId: "charge",
      update: { type: "boolean" },
    });
    instance.mutations.removeTypeElement({
      targetComponentId: "Inner",
      typeId: "Particle",
      elementId: "charge",
    });

    const definition = instance.definition.get();
    expect(definition.components?.[0]?.types[0]?.elements).toEqual([
      { id: "spin", type: "real" },
    ]);
    // The document's `Particle` and the rows of its `Beam` are as they were.
    expect(definition.types).toEqual(makeBaseSDCPN().types);
    expect(definition.scenarios).toEqual(scenariosBefore);
  });

  test("a change of an element's id leaves rows untouched", () => {
    const instance = createInstance();

    instance.mutations.renameEntity({
      kind: "typeElement",
      ownerId: "Particle",
      id: "mass",
      to: "mass_kg",
    });
    expect(
      instance.definition.get().types[0]!.elements.map((el) => el.id),
    ).toEqual(["mass_kg", "count", "label"]);

    expect(getScenarioRows(instance.definition.get(), "Beam")).toEqual([
      [1.5, 2, "alpha"],
      [2.5, 3, "beta"],
    ]);
  });

  test("leaves uncolored expressions and code scenarios untouched, and keeps scenarios valid", () => {
    const instance = createInstance();

    instance.mutations.addTypeElement({
      typeId: "Particle",
      element: { id: "active", type: "boolean" },
    });
    instance.mutations.removeTypeElement({
      typeId: "Particle",
      elementId: "mass",
    });

    const definition = instance.definition.get();
    const perPlaceScenario = definition.scenarios![0]!;
    if (perPlaceScenario.initialState.type !== "per_place") {
      throw new Error("expected per_place scenario");
    }
    expect(perPlaceScenario.initialState.content["Counter"]).toBe("5");
    expect(definition.scenarios![1]!.initialState).toEqual({
      type: "code",
      content: "return {};",
    });

    for (const scenario of definition.scenarios!) {
      expect(() => scenarioSchema.parse(scenario)).not.toThrow();
    }
  });

  test("undoing a type-element edit restores the migrated rows atomically", () => {
    const instance = createInstance();

    instance.mutations.removeTypeElement({
      typeId: "Particle",
      elementId: "count",
    });
    expect(getScenarioRows(instance.definition.get(), "Beam")).toEqual([
      [1.5, "alpha"],
      [2.5, "beta"],
    ]);

    instance.handle.history!.undo();

    const definition = instance.definition.get();
    expect(definition.types[0]!.elements).toHaveLength(3);
    expect(getScenarioRows(definition, "Beam")).toEqual([
      [1.5, 2, "alpha"],
      [2.5, 3, "beta"],
    ]);
  });
});
