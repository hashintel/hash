import { describe, expect, it } from "vitest";

import { buildNetVisualizerContext } from "@hashintel/petrinaut-core";

import { visualizerContextKey } from "./visualizer-context-key";

type Net = Parameters<typeof buildNetVisualizerContext>[0];

const typeOf = (id: string, attributes: string[]): Net["types"][number] => ({
  id,
  name: id,
  iconSlug: "circle",
  displayColor: "#000000",
  elements: attributes.map((name) => ({ id: name, name, type: "real" })),
});

const placeOf = (
  name: string,
  colorId: string | null,
): Net["places"][number] => ({
  id: name,
  name,
  colorId,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const keyOf = (net: Partial<Net>): string =>
  visualizerContextKey(
    buildNetVisualizerContext({
      places: [placeOf("Queue", "job"), placeOf("Done", null)],
      types: [typeOf("job", ["size"]), typeOf("tool", ["wear"])],
      parameters: [],
      ...net,
    }),
  );

describe("visualizerContextKey", () => {
  it("is the same for the same net read twice", () => {
    expect(keyOf({})).toBe(keyOf({}));
  });

  it("differs with a place's name, its type, an attribute and a parameter", () => {
    const keys = [
      keyOf({}),
      keyOf({ places: [placeOf("Line", "job"), placeOf("Done", null)] }),
      keyOf({ places: [placeOf("Queue", "tool"), placeOf("Done", null)] }),
      keyOf({ places: [placeOf("Queue", "job"), placeOf("Done", "job")] }),
      keyOf({ places: [placeOf("Queue", null), placeOf("Done", null)] }),
      keyOf({ types: [typeOf("job", ["size", "due"])] }),
      keyOf({
        parameters: [
          { id: "rate", name: "rate", type: "real", defaultValue: "1" },
        ],
      }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("writes the attributes of a type once, however many places share it", () => {
    const attributes = Array.from({ length: 1000 }, (_, i) => `attribute${i}`);
    const keyLength = (count: number) =>
      keyOf({
        types: [typeOf("job", attributes)],
        places: Array.from({ length: count }, (_, i) =>
          placeOf(`Place${i}`, "job"),
        ),
      }).length;
    expect(keyLength(200) - keyLength(1)).toBeLessThan(200 * 20);
  });

  it("tells a place's context from another place's", () => {
    const placeKey = (name: string) =>
      visualizerContextKey({
        surface: "visualizer",
        parameters: [],
        elements: [{ name, type: "real" }],
      });
    expect(placeKey("size")).not.toBe(placeKey("wear"));
    expect(placeKey("size")).toBe(placeKey("size"));
  });
});
