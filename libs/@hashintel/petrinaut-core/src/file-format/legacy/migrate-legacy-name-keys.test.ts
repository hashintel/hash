import { describe, expect, test } from "vitest";

import { scenarioParameterIdFromName } from "../../document/petrinaut-id";
import { migrateLegacyNameKeys } from "./migrate-legacy-name-keys";

describe("migrateLegacyNameKeys", () => {
  test("returns a current document itself", () => {
    const document = {
      places: [],
      transitions: [],
      parameters: [
        {
          id: "p",
          name: "rate",
          title: "Rate",
          type: "real",
          defaultValue: "1",
        },
      ],
      types: [{ id: "t", name: "Item", elements: [{ id: "e", name: "x" }] }],
      fusions: [{ id: "f", members: [] }],
      scenarios: [
        {
          id: "s",
          name: "Base",
          scenarioParameters: [{ id: "sp", name: "load", type: "real" }],
        },
      ],
      components: [{ id: "c", name: "Line", places: [], transitions: [] }],
    };

    expect(migrateLegacyNameKeys(document)).toBe(document);
  });

  test("a parameter's `variableName` becomes its `name`, and its former name its `title`", () => {
    const migrated = migrateLegacyNameKeys({
      parameters: [
        {
          id: "p",
          name: "Infection rate",
          variableName: "infection_rate",
          type: "real",
          defaultValue: "3",
        },
      ],
    });

    expect(migrated.parameters).toEqual([
      {
        id: "p",
        name: "infection_rate",
        title: "Infection rate",
        type: "real",
        defaultValue: "3",
      },
    ]);
  });

  test("a parameter whose former name says what its `variableName` does takes no `title`", () => {
    const migrated = migrateLegacyNameKeys({
      parameters: [{ id: "p", name: "dt", variableName: "dt" }],
    });

    expect(migrated.parameters).toEqual([{ id: "p", name: "dt" }]);
  });

  test("a token attribute's `elementId` becomes its `id`", () => {
    const migrated = migrateLegacyNameKeys({
      types: [
        {
          id: "t",
          name: "Item",
          elements: [{ elementId: "e1", name: "x", type: "real" }],
        },
      ],
    });

    expect(migrated.types[0]?.elements).toEqual([
      { id: "e1", name: "x", type: "real" },
    ]);
  });

  test("a scenario parameter's `identifier` becomes its `name`, with the id its name gives", () => {
    const migrated = migrateLegacyNameKeys({
      scenarios: [
        {
          id: "s",
          name: "Base",
          scenarioParameters: [
            { type: "integer", identifier: "population", default: 100 },
          ],
        },
      ],
    });

    expect(migrated.scenarios[0]?.scenarioParameters).toEqual([
      {
        id: scenarioParameterIdFromName("population"),
        name: "population",
        type: "integer",
        default: 100,
      },
    ]);
  });

  test("a scenario parameter written with a `name` and no `id` takes the id its name gives", () => {
    const migrated = migrateLegacyNameKeys({
      scenarios: [
        { id: "s", scenarioParameters: [{ name: "load", type: "real" }] },
      ],
    });

    expect(migrated.scenarios[0]?.scenarioParameters).toEqual([
      { id: scenarioParameterIdFromName("load"), name: "load", type: "real" },
    ]);
  });

  test("a fusion loses its `name` and its `description`", () => {
    const members = [{ kind: "place", placeId: "buffer" }];
    const migrated = migrateLegacyNameKeys({
      fusions: [{ id: "f", name: "Belt", description: "Between", members }],
    });

    expect(migrated.fusions).toEqual([{ id: "f", members }]);
  });

  test("reaches the nets of components", () => {
    const migrated = migrateLegacyNameKeys({
      components: [
        {
          id: "c",
          name: "Line",
          parameters: [{ id: "p", name: "Speed", variableName: "speed" }],
          types: [{ id: "t", elements: [{ elementId: "e", name: "x" }] }],
          fusions: [{ id: "f", name: "Belt", members: [] }],
        },
      ],
    });

    expect(migrated.components).toEqual([
      {
        id: "c",
        name: "Line",
        parameters: [{ id: "p", name: "speed", title: "Speed" }],
        types: [{ id: "t", elements: [{ id: "e", name: "x" }] }],
        fusions: [{ id: "f", members: [] }],
      },
    ]);
  });

  test("leaves anything that is not a document as it is", () => {
    expect(migrateLegacyNameKeys(null)).toBeNull();
    expect(migrateLegacyNameKeys("text")).toBe("text");
  });
});
