import { describe, expect, it } from "vitest";

import { implementationItems } from "./implementation-items";

import type { Component, ResolvedLibraries } from "@hashintel/petrinaut-core";

const component = (
  id: string,
  overrides: Partial<Component> = {},
): Component => ({
  id,
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const stage = component("Stage", { interface: true });
const fast = component("Fast", { implements: ["Stage"] });
const slow = component("Slow", { implements: ["Stage"] });
const unrelated = component("Unrelated");
const sdcpn = { components: [stage, fast, slow, unrelated] };

const libraries: ResolvedLibraries = new Map([
  [
    "logistics",
    {
      id: "logistics",
      name: "Logistics",
      components: [component("Quick")],
    },
  ],
]);

const texts = (items: ReturnType<typeof implementationItems>) =>
  items.map(({ text }) => text);

describe("implementationItems", () => {
  it("lists the document's implementations, then a library's under its name", () => {
    const items = implementationItems(
      sdcpn,
      { id: "Stage" },
      undefined,
      libraries,
    );

    expect(texts(items)).toEqual(["Fast", "Slow", "Quick, from Logistics"]);
    expect(items.map(({ reference }) => reference)).toEqual([
      { id: "Fast" },
      { id: "Slow" },
      { from: "logistics", id: "Quick" },
    ]);
    expect(new Set(items.map(({ value }) => value)).size).toBe(3);
  });

  it("leaves out what `accepts` turns down", () => {
    expect(
      texts(
        implementationItems(
          sdcpn,
          { id: "Stage" },
          undefined,
          libraries,
          ({ id }) => id !== "Slow",
        ),
      ),
    ).toEqual(["Fast", "Quick, from Logistics"]);
  });

  it("keeps the chosen component listed when it is no implementation or is turned down", () => {
    expect(
      texts(implementationItems(sdcpn, { id: "Stage" }, { id: "Unrelated" })),
    ).toEqual(["Fast", "Slow", "Unrelated"]);
    expect(
      texts(
        implementationItems(
          sdcpn,
          { id: "Stage" },
          { id: "Slow" },
          undefined,
          ({ id }) => id !== "Slow",
        ),
      ),
    ).toEqual(["Fast", "Slow"]);
  });

  it("names a chosen component that does not resolve, and its import by id", () => {
    expect(
      texts(
        implementationItems(
          sdcpn,
          { id: "Stage" },
          { from: "missing", id: "Gone" },
          libraries,
        ),
      ).at(-1),
    ).toBe("Unknown component, from missing");
  });
});
